import {
  AppError,
  claudeErrorCode,
  generateAgentReply,
  openAiApiKey,
  sealAiApiKey,
  secretTail,
  testClaudeConnection,
  type InboxEventPublisher,
  Secret,
  type SecretBox,
} from '@balesin/core';
import {
  PG_ERROR_CODES,
  aiAgentRuns,
  aiAgents,
  aiRepliesLast24h,
  aiSettings,
  channels,
  isPgError,
  organizations,
  users,
  webhookEndpoints,
  type AiAgentRow,
  type Database,
  type DbExecutor,
} from '@balesin/db';
import {
  AI_AGENT_LIMITS,
  AI_CONNECTION_MESSAGES,
  AI_MODELS,
  BOT_TIMEOUT_DEFAULT_MINUTES,
  matchesHandoffKeyword,
  type AiAgent,
  type AiAgentInput,
  type AiAgentListResponse,
  type AiConnectionTestResponse,
  type AiSettings,
  type IdentityConfirmation,
  type TestAiAgentRequest,
  type TestAiAgentResponse,
  type UpdateAiSettingsRequest,
} from '@balesin/shared';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import type { NotificationEnqueuer } from '../../queues/notification-queue';
import type { ClientInfo } from '../../http/client-info';
import { AUDIT_ACTIONS, recordAudit } from '../audit/audit';
import { assertActorStillAuthorized } from '../auth/actor-check';
import type { AuthContext } from '../auth/session.service';
import { announceReleased, releaseBotConversations } from '../bot/release-bot';
import { requireIdentityConfirmation } from '../two-factor/require-confirmation';
import type { TwoFactorContext, TwoFactorService } from '../two-factor/two-factor.service';

/**
 * Menu AI Agent (docs/KONTRAK-API-AI-AGENT.md): koneksi Claude, agent, pemasangan ke channel, uji
 * coba. Semua `integrations.manage`. Yang membalas pelanggan = worker (`queues/ai-agent.ts`).
 *
 * - Kunci API: terenkripsi, tidak pernah dikirim balik; simpan/hapus = konfirmasi identitas.
 * - Memasang agent ke channel menyalakan bot channel itu (dengan batas waktu); melepas/mematikan
 *   agent menyerahkan chat yang sedang ia pegang ke antrian tim di transaksi yang sama.
 * - Audit tanpa isi skill/berkas.
 */

export const AI_AGENT_NOT_FOUND = 'Agent tidak ditemukan.';
const NAME_TAKEN = 'Nama itu sudah dipakai agent lain.';
const STATS_DAYS = 7;

const noSecretBox = () =>
  new AppError('SERVICE_UNAVAILABLE', {
    message:
      'Rahasia tidak bisa disimpan/dibuka di server. Hubungi admin untuk memeriksa BALESIN_MASTER_KEY.',
  });

export interface AiAgentsContext extends TwoFactorContext {
  client: ClientInfo;
}

export interface AiAgentsServiceDeps {
  db: Database;
  secretBox: SecretBox | null;
  twoFactor: Pick<TwoFactorService, 'confirmIdentity'>;
  publisher?: InboxEventPublisher | undefined;
  notifications?: NotificationEnqueuer | undefined;
  /** HANYA tes: server Claude tiruan di loopback. */
  claudeBaseUrl?: string | undefined;
  now?: () => Date;
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

function agentView(row: AiAgentRow, channelIds: string[]): AiAgent {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    enabled: row.enabled,
    model: row.model,
    speed: row.speed,
    tone: row.tone,
    replyLength: row.replyLength,
    skill: row.skill,
    documents: row.documents,
    handoffKeywords: row.handoffKeywords,
    handoffMessage: row.handoffMessage,
    maxReplies: row.maxReplies,
    channelIds,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function createAiAgentsService(deps: AiAgentsServiceDeps) {
  const { db, secretBox, twoFactor } = deps;
  const now = deps.now ?? (() => new Date());

  async function settingsView(organizationId: string): Promise<AiSettings> {
    const [row] = await db
      .select()
      .from(aiSettings)
      .where(eq(aiSettings.organizationId, organizationId));
    return {
      connected: row !== undefined,
      apiKeyTail: row?.apiKeyTail ?? null,
      dailyReplyLimit: row?.dailyReplyLimit ?? null,
      repliesLast24h: await aiRepliesLast24h(db, organizationId, now()),
      lastTestCode: row?.lastTestCode ?? null,
      lastTestedAt: row?.lastTestedAt?.toISOString() ?? null,
      updatedAt: row?.updatedAt.toISOString() ?? null,
    };
  }

  /** Kunci tersimpan; belum terhubung = 409. */
  async function storedKey(organizationId: string): Promise<Secret<string>> {
    const [row] = await db
      .select({ sealed: aiSettings.apiKeyEncrypted })
      .from(aiSettings)
      .where(eq(aiSettings.organizationId, organizationId));
    if (!row) {
      throw new AppError('CONFLICT', {
        message: 'Claude belum terhubung. Isi API key dulu di AI Agent → Koneksi Claude.',
      });
    }
    if (!secretBox) throw noSecretBox();
    try {
      return openAiApiKey(secretBox, organizationId, row.sealed);
    } catch {
      throw noSecretBox();
    }
  }

  async function findAgent(
    executor: DbExecutor,
    organizationId: string,
    id: string,
    lock = false,
  ): Promise<AiAgentRow> {
    const query = executor
      .select()
      .from(aiAgents)
      .where(
        and(
          eq(aiAgents.organizationId, organizationId),
          eq(aiAgents.id, id),
          isNull(aiAgents.deletedAt),
        ),
      );
    const [row] = lock ? await query.for('update') : await query;
    if (!row) throw new AppError('NOT_FOUND', { message: AI_AGENT_NOT_FOUND });
    return row;
  }

  async function channelIdsOf(organizationId: string, agentId: string): Promise<string[]> {
    const rows = await db
      .select({ id: channels.id })
      .from(channels)
      .where(
        and(
          eq(channels.organizationId, organizationId),
          eq(channels.aiAgentId, agentId),
          isNull(channels.deletedAt),
        ),
      )
      .orderBy(asc(channels.name));
    return rows.map((row) => row.id);
  }

  /**
   * Samakan pemasangan channel dengan `channelIds`. Mengembalikan percakapan yang diserahkan ke tim
   * (channel yang dilepas, atau semua channel bila agent mati).
   */
  async function syncChannels(
    tx: DbExecutor,
    auth: AuthContext,
    agentId: string,
    input: { channelIds: readonly string[]; enabled: boolean },
  ): Promise<string[]> {
    const org = auth.organizationId;
    const wanted = [...new Set(input.channelIds)];
    const locked = await tx
      .select({
        id: channels.id,
        agentId: channels.aiAgentId,
        name: channels.name,
        claudeApp: channels.claudeAppEnabled,
      })
      .from(channels)
      .where(and(eq(channels.organizationId, org), isNull(channels.deletedAt)))
      .orderBy(asc(channels.id))
      .for('update');
    const byId = new Map(locked.map((row) => [row.id, row]));
    for (const id of wanted) {
      const channel = byId.get(id);
      const message = !channel
        ? 'Channel tidak ditemukan.'
        : channel.agentId !== null && channel.agentId !== agentId
          ? `Channel ${channel.name} sudah dijawab agent lain. Lepas dulu dari agent itu.`
          : channel.claudeApp
            ? `Channel ${channel.name} dibuka lewat aplikasi Claude. Lepas dulu dari sambungan itu.`
            : null;
      if (message) {
        throw new AppError('VALIDATION_ERROR', {
          message,
          details: [{ location: 'body', field: 'channelIds', message }],
        });
      }
    }
    const previous = locked.filter((row) => row.agentId === agentId).map((row) => row.id);
    const removed = previous.filter((id) => !wanted.includes(id));
    const added = wanted.filter((id) => !previous.includes(id));
    if (removed.length > 0) {
      await tx
        .update(channels)
        .set({ aiAgentId: null })
        .where(and(eq(channels.organizationId, org), inArray(channels.id, removed)));
    }
    if (added.length > 0) {
      await tx
        .update(channels)
        .set({
          aiAgentId: agentId,
          // Dipasang = bot channel menyala; bot aktif selalu punya batas waktu (review bot R1).
          botEnabled: true,
          botTimeoutMinutes: sql`coalesce(${channels.botTimeoutMinutes}, ${BOT_TIMEOUT_DEFAULT_MINUTES})`,
          botSettingsUpdatedAt: now(),
        })
        .where(and(eq(channels.organizationId, org), inArray(channels.id, added)));
    }
    return releaseBotConversations(tx, {
      organizationId: org,
      channelIds: input.enabled ? removed : previous,
      actorUserId: auth.user.id,
    });
  }

  const announce = (auth: AuthContext, conversationIds: readonly string[]) =>
    announceReleased(deps, {
      organizationId: auth.organizationId,
      conversationIds,
      actorUserId: auth.user.id,
    });

  function valuesOf(input: AiAgentInput) {
    const { channelIds: _channelIds, ...values } = input;
    return values;
  }

  async function guardName<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (
        isPgError(
          error,
          PG_ERROR_CODES.uniqueViolation,
          'ai_agents_organization_id_name_live_unique',
        )
      ) {
        throw new AppError('VALIDATION_ERROR', {
          message: NAME_TAKEN,
          details: [{ location: 'body', field: 'name', message: NAME_TAKEN }],
        });
      }
      throw error;
    }
  }

  const auditMetadata = (input: AiAgentInput) => ({
    name: input.name,
    model: input.model,
    enabled: input.enabled,
    channels: input.channelIds.length,
    skillLength: input.skill.length,
    documents: input.documents.length,
  });

  return {
    // ── Koneksi Claude ──────────────────────────────────────────────────────
    getSettings: settingsView,

    async updateSettings(
      auth: AuthContext,
      input: UpdateAiSettingsRequest,
      context: AiAgentsContext,
    ): Promise<AiSettings> {
      await requireIdentityConfirmation(
        twoFactor,
        auth,
        input.confirmation,
        'ai_settings.update',
        context,
        'Masukkan password (dan kode verifikasi) untuk mengatur koneksi Claude.',
      );
      if (!secretBox) throw noSecretBox();
      const org = auth.organizationId;
      // Diperiksa SEBELUM disimpan: kunci salah tidak menggantikan kunci yang sudah jalan.
      let testCode: AiSettings['lastTestCode'] = null;
      if (input.apiKey) {
        testCode = await testClaudeConnection(
          { apiKey: new Secret(input.apiKey), baseUrl: deps.claudeBaseUrl },
          AI_MODELS[0],
        );
        if (testCode === 'invalid_key' || testCode === 'no_permission') {
          const message = AI_CONNECTION_MESSAGES[testCode];
          throw new AppError('VALIDATION_ERROR', {
            message,
            details: [{ location: 'body', field: 'apiKey', message }],
          });
        }
      }
      await db.transaction(async (tx) => {
        await assertActorStillAuthorized(tx, auth, 'integrations.manage');
        const [current] = await tx
          .select({ id: aiSettings.organizationId })
          .from(aiSettings)
          .where(eq(aiSettings.organizationId, org))
          .for('update');
        const key = input.apiKey
          ? {
              apiKeyEncrypted: sealAiApiKey(secretBox, org, input.apiKey),
              apiKeyTail: secretTail(input.apiKey) ?? '',
              lastTestCode: testCode,
              lastTestedAt: now(),
            }
          : null;
        const values = { dailyReplyLimit: input.dailyReplyLimit, updatedByUserId: auth.user.id };
        if (current) {
          await tx
            .update(aiSettings)
            .set({ ...values, ...(key ?? {}) })
            .where(eq(aiSettings.organizationId, org));
        } else if (key) {
          await tx.insert(aiSettings).values({ organizationId: org, ...values, ...key });
        } else {
          const message = 'Isi API key Claude.';
          throw new AppError('VALIDATION_ERROR', {
            message,
            details: [{ location: 'body', field: 'apiKey', message }],
          });
        }
        await recordAudit(tx, {
          organizationId: org,
          actorUserId: auth.user.id,
          action: AUDIT_ACTIONS.aiSettingsUpdated,
          targetType: 'organization',
          targetId: org,
          metadata: { keyChanged: key !== null, dailyReplyLimit: input.dailyReplyLimit },
          client: context.client,
        });
      });
      return settingsView(org);
    },

    async deleteSettings(
      auth: AuthContext,
      confirmation: IdentityConfirmation | undefined,
      context: AiAgentsContext,
    ): Promise<AiSettings> {
      await requireIdentityConfirmation(
        twoFactor,
        auth,
        confirmation,
        'ai_settings.delete',
        context,
        'Masukkan password (dan kode verifikasi) untuk memutus Claude.',
      );
      const org = auth.organizationId;
      const released = await db.transaction(async (tx) => {
        await assertActorStillAuthorized(tx, auth, 'integrations.manage');
        const deleted = await tx
          .delete(aiSettings)
          .where(eq(aiSettings.organizationId, org))
          .returning({ id: aiSettings.organizationId });
        if (deleted.length === 0) return [];
        const served = await tx
          .select({ id: channels.id })
          .from(channels)
          .where(and(eq(channels.organizationId, org), sql`${channels.aiAgentId} is not null`));
        await recordAudit(tx, {
          organizationId: org,
          actorUserId: auth.user.id,
          action: AUDIT_ACTIONS.aiSettingsDeleted,
          targetType: 'organization',
          targetId: org,
          client: context.client,
        });
        return releaseBotConversations(tx, {
          organizationId: org,
          channelIds: served.map((row) => row.id),
          actorUserId: auth.user.id,
        });
      });
      await announce(auth, released);
      return settingsView(org);
    },

    async testSettings(auth: AuthContext): Promise<AiConnectionTestResponse> {
      const apiKey = await storedKey(auth.organizationId);
      const code = await testClaudeConnection(
        { apiKey, baseUrl: deps.claudeBaseUrl },
        AI_MODELS[0],
      );
      await db
        .update(aiSettings)
        .set({ lastTestCode: code, lastTestedAt: now() })
        .where(eq(aiSettings.organizationId, auth.organizationId));
      return { ok: code === 'ok', code, message: AI_CONNECTION_MESSAGES[code] };
    },

    // ── Agent ───────────────────────────────────────────────────────────────
    async list(organizationId: string): Promise<AiAgentListResponse> {
      const rows = await db
        .select({ row: aiAgents, updatedByName: users.name })
        .from(aiAgents)
        .leftJoin(
          users,
          and(
            eq(users.organizationId, aiAgents.organizationId),
            eq(users.id, aiAgents.updatedByUserId),
          ),
        )
        .where(and(eq(aiAgents.organizationId, organizationId), isNull(aiAgents.deletedAt)))
        .orderBy(asc(aiAgents.name));
      const channelRows = await db
        .select({
          id: channels.id,
          name: channels.name,
          type: channels.type,
          agentId: channels.aiAgentId,
          claudeApp: channels.claudeAppEnabled,
          botEnabled: channels.botEnabled,
        })
        .from(channels)
        .where(and(eq(channels.organizationId, organizationId), isNull(channels.deletedAt)))
        .orderBy(asc(channels.name));
      const count = (condition: ReturnType<typeof sql>) =>
        sql<number>`(count(*) filter (where ${condition}))::int`;
      const stats = await db
        .select({
          agentId: aiAgentRuns.agentId,
          replies: count(sql`${aiAgentRuns.outcome} = 'replied'`),
          handoffs: count(sql`${aiAgentRuns.outcome} = 'handoff'`),
          failures: count(sql`${aiAgentRuns.reason} in ('failed', 'agent_unavailable')`),
        })
        .from(aiAgentRuns)
        .where(
          and(
            eq(aiAgentRuns.organizationId, organizationId),
            gt(aiAgentRuns.createdAt, new Date(now().getTime() - STATS_DAYS * 24 * 60 * 60_000)),
          ),
        )
        .groupBy(aiAgentRuns.agentId);
      const statsOf = new Map(stats.map(({ agentId, ...rest }) => [agentId, rest]));
      const endpoints = await db
        .select({
          id: webhookEndpoints.id,
          url: webhookEndpoints.url,
          description: webhookEndpoints.description,
          format: webhookEndpoints.format,
          enabled: webhookEndpoints.enabled,
        })
        .from(webhookEndpoints)
        .where(
          and(
            eq(webhookEndpoints.organizationId, organizationId),
            sql`'message.received' = any(${webhookEndpoints.events})`,
          ),
        )
        .orderBy(asc(webhookEndpoints.createdAt));
      return {
        agents: rows.map(({ row, updatedByName }) => ({
          id: row.id,
          name: row.name,
          description: row.description,
          enabled: row.enabled,
          model: row.model,
          channels: channelRows
            .filter((channel) => channel.agentId === row.id)
            .map(({ id, name, type }) => ({ id, name, type })),
          stats: statsOf.get(row.id) ?? { replies: 0, handoffs: 0, failures: 0 },
          updatedAt: row.updatedAt.toISOString(),
          updatedByName,
        })),
        externalBots: endpoints.map((endpoint) => ({
          id: endpoint.id,
          name: endpoint.description?.trim() || hostOf(endpoint.url),
          host: hostOf(endpoint.url),
          format: endpoint.format === 'mobichat' ? ('mobichat' as const) : ('native' as const),
          enabled: endpoint.enabled,
        })),
        channels: channelRows,
      };
    },

    async get(organizationId: string, id: string): Promise<AiAgent> {
      const row = await findAgent(db, organizationId, id);
      return agentView(row, await channelIdsOf(organizationId, id));
    },

    async create(
      auth: AuthContext,
      input: AiAgentInput,
      context: AiAgentsContext,
    ): Promise<AiAgent> {
      const org = auth.organizationId;
      const id = await guardName(() =>
        db.transaction(async (tx) => {
          await assertActorStillAuthorized(tx, auth, 'integrations.manage');
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${`ai-agents:${org}`}, 0))`,
          );
          const [total] = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(aiAgents)
            .where(and(eq(aiAgents.organizationId, org), isNull(aiAgents.deletedAt)));
          if ((total?.count ?? 0) >= AI_AGENT_LIMITS.agentsPerOrganization) {
            throw new AppError('CONFLICT', {
              message: `Maksimal ${String(AI_AGENT_LIMITS.agentsPerOrganization)} agent. Hapus yang tidak dipakai dulu.`,
            });
          }
          const [created] = await tx
            .insert(aiAgents)
            .values({ organizationId: org, ...valuesOf(input), updatedByUserId: auth.user.id })
            .returning({ id: aiAgents.id });
          if (!created) throw new Error('INSERT agent tidak mengembalikan baris');
          await syncChannels(tx, auth, created.id, input);
          await recordAudit(tx, {
            organizationId: org,
            actorUserId: auth.user.id,
            action: AUDIT_ACTIONS.aiAgentCreated,
            targetType: 'ai_agent',
            targetId: created.id,
            metadata: auditMetadata(input),
            client: context.client,
          });
          return created.id;
        }),
      );
      return this.get(org, id);
    },

    async update(
      auth: AuthContext,
      id: string,
      input: AiAgentInput,
      context: AiAgentsContext,
    ): Promise<AiAgent> {
      const org = auth.organizationId;
      const released = await guardName(() =>
        db.transaction(async (tx) => {
          await assertActorStillAuthorized(tx, auth, 'integrations.manage');
          const before = await findAgent(tx, org, id, true);
          await tx
            .update(aiAgents)
            .set({ ...valuesOf(input), updatedByUserId: auth.user.id })
            .where(and(eq(aiAgents.organizationId, org), eq(aiAgents.id, id)));
          const moved = await syncChannels(tx, auth, id, input);
          await recordAudit(tx, {
            organizationId: org,
            actorUserId: auth.user.id,
            action: AUDIT_ACTIONS.aiAgentUpdated,
            targetType: 'ai_agent',
            targetId: id,
            metadata: {
              ...auditMetadata(input),
              previousEnabled: before.enabled,
              skillChanged: before.skill !== input.skill,
            },
            client: context.client,
          });
          return moved;
        }),
      );
      await announce(auth, released);
      return this.get(org, id);
    },

    async remove(auth: AuthContext, id: string, context: AiAgentsContext): Promise<void> {
      const org = auth.organizationId;
      const released = await db.transaction(async (tx) => {
        await assertActorStillAuthorized(tx, auth, 'integrations.manage');
        const before = await findAgent(tx, org, id, true);
        const moved = await syncChannels(tx, auth, id, { channelIds: [], enabled: false });
        await tx
          .update(aiAgents)
          .set({ deletedAt: now(), enabled: false, skill: '', documents: [] })
          .where(and(eq(aiAgents.organizationId, org), eq(aiAgents.id, id)));
        await recordAudit(tx, {
          organizationId: org,
          actorUserId: auth.user.id,
          action: AUDIT_ACTIONS.aiAgentDeleted,
          targetType: 'ai_agent',
          targetId: id,
          metadata: { name: before.name },
          client: context.client,
        });
        return moved;
      });
      await announce(auth, released);
    },

    /** Uji coba isi formulir: tidak menyimpan apa pun dan tidak mengirim ke pelanggan. */
    async test(auth: AuthContext, input: TestAiAgentRequest): Promise<TestAiAgentResponse> {
      const apiKey = await storedKey(auth.organizationId);
      const { agent } = input;
      const startedAt = Date.now();
      const last = input.messages.at(-1)?.text ?? '';
      if (matchesHandoffKeyword(last, agent.handoffKeywords)) {
        return { action: 'handoff', text: agent.handoffMessage, reason: 'keyword', durationMs: 0 };
      }
      const [organization] = await db
        .select({ timezone: organizations.timezone })
        .from(organizations)
        .where(eq(organizations.id, auth.organizationId));
      try {
        const decision = await generateAgentReply(
          { apiKey, baseUrl: deps.claudeBaseUrl },
          {
            ...agent,
            turns: input.messages.map((message) => ({
              role: message.role === 'customer' ? ('customer' as const) : ('team' as const),
              text: message.text,
            })),
            customerName: null,
            now: now(),
            timeZone: organization?.timezone ?? 'Asia/Jakarta',
            maxTextLength: 4_096,
          },
        );
        const durationMs = Date.now() - startedAt;
        return decision.action === 'reply'
          ? { action: 'reply', text: decision.text, reason: null, durationMs }
          : {
              action: 'handoff',
              text: agent.handoffMessage ?? decision.text,
              reason: decision.reason,
              durationMs,
            };
      } catch (error) {
        const { code } = claudeErrorCode(error);
        throw new AppError('SERVICE_UNAVAILABLE', { message: AI_CONNECTION_MESSAGES[code] });
      }
    },
  };
}

export type AiAgentsService = ReturnType<typeof createAiAgentsService>;
