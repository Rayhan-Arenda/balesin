import {
  AppError,
  fireClaudeRoutine,
  openClaudeTriggerToken,
  sealClaudeTriggerToken,
  secretTail,
  type InboxEventPublisher,
  type SecretBox,
} from '@balesin/core';
import {
  apiKeys,
  channels,
  claudeAppRuns,
  claudeApps,
  conversations,
  messages,
  type ClaudeAppRow,
  type Database,
  type DbExecutor,
} from '@balesin/db';
import {
  API_KEYS_PER_ORGANIZATION_MAX,
  BOT_TIMEOUT_DEFAULT_MINUTES,
  CLAUDE_APP_KEY_NAME,
  CLAUDE_APP_SCOPES,
  CLAUDE_FIRE_LIMITS,
  CLAUDE_FIRE_MESSAGES,
  CLAUDE_MCP_ROUTE,
  claudeRoutineIdFromUrl,
  type ClaudeApp,
  type ClaudeAppInput,
  type ClaudeAppMode,
  type ClaudeAppResponse,
  type ClaudeFireTestResponse,
  type IdentityConfirmation,
  type UpdateClaudeTriggerRequest,
} from '@balesin/shared';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from 'drizzle-orm';

import type { NotificationEnqueuer } from '../../queues/notification-queue';
import type { ClientInfo } from '../../http/client-info';
import { displayPrefix, generateApiKey } from '../api-keys/api-key-token';
import { AUDIT_ACTIONS, recordAudit } from '../audit/audit';
import { assertActorStillAuthorized } from '../auth/actor-check';
import type { AuthContext } from '../auth/session.service';
import { announceReleased, releaseBotConversations } from '../bot/release-bot';
import { requireIdentityConfirmation } from '../two-factor/require-confirmation';
import type { TwoFactorContext, TwoFactorService } from '../two-factor/two-factor.service';

/**
 * Sambungan aplikasi Claude (docs/KONTRAK-API-AI-AGENT.md "Aplikasi Claude"): Claude milik pengguna
 * (Pro/Max/Ultra/Team) membuka chat di Balesin lewat `/api/mcp`. Semua `integrations.manage` +
 * `api_keys.manage`; semua perubahan = konfirmasi identitas dan diaudit (tanpa kunci/token).
 *
 * - Satu API key khusus per organisasi, izinnya mengikuti `mode`; kunci utuh hanya tampil sekali.
 * - Panggilan otomatis menyala = channel yang dipilih dijawab Claude lebih dulu (status `bot`).
 *   Dimatikan/diputus = chat yang sedang menunggu Claude langsung masuk antrian tim.
 */

/** Batas tertinggi yang diizinkan sistem; pengaman pengiriman organisasi tetap berlaku. */
const DAILY_SEND_LIMIT = 100_000;
const RUNS_SHOWN = 8;
const STATS_DAYS = 7;
const NOT_CONNECTED = 'Aplikasi Claude belum disambungkan.';

export interface ClaudeAppContext extends TwoFactorContext {
  client: ClientInfo;
}

export interface ClaudeAppServiceDeps {
  db: Database;
  secretBox: SecretBox | null;
  /** `null` = master key tidak ada → kunci tidak bisa dibuat. */
  apiKeyPepper: Buffer | null;
  twoFactor: Pick<TwoFactorService, 'confirmIdentity'>;
  appUrl: string;
  publisher?: InboxEventPublisher | undefined;
  notifications?: NotificationEnqueuer | undefined;
  /** HANYA tes: server Claude tiruan di loopback. */
  claudeBaseUrl?: string | undefined;
  now?: () => Date;
}

const unavailable = () =>
  new AppError('SERVICE_UNAVAILABLE', {
    message:
      'Rahasia tidak bisa disimpan/dibuka di server. Hubungi admin untuk memeriksa BALESIN_MASTER_KEY.',
  });

function invalid(field: string, message: string): AppError {
  return new AppError('VALIDATION_ERROR', {
    message,
    details: [{ location: 'body', field, message }],
  });
}

/** claude.ai memanggil dari internet: butuh HTTPS dan nama host publik. */
export function reachableFromInternet(appUrl: string): boolean {
  const { protocol, hostname } = new URL(appUrl);
  return (
    protocol === 'https:' &&
    hostname.includes('.') &&
    !/\.(local|localhost|internal|lan|test)$/i.test(hostname) &&
    !/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(hostname)
  );
}

const serving = (row: Pick<ClaudeAppRow, 'mode' | 'triggerEnabled'> | undefined) =>
  row?.mode === 'reply' && row.triggerEnabled;

export function createClaudeAppService(deps: ClaudeAppServiceDeps) {
  const { db, secretBox, twoFactor } = deps;
  const now = deps.now ?? (() => new Date());

  async function view(organizationId: string): Promise<ClaudeApp> {
    const [found] = await db
      .select({ app: claudeApps, key: apiKeys })
      .from(claudeApps)
      .innerJoin(
        apiKeys,
        and(
          eq(apiKeys.organizationId, claudeApps.organizationId),
          eq(apiKeys.id, claudeApps.apiKeyId),
        ),
      )
      .where(eq(claudeApps.organizationId, organizationId));
    const base = {
      serverUrl: new URL(CLAUDE_MCP_ROUTE, deps.appUrl).toString(),
      reachable: reachableFromInternet(deps.appUrl),
    };
    if (!found) {
      return {
        ...base,
        connection: null,
        trigger: { enabled: false, tokenTail: null, lastCode: null, runs: [] },
      };
    }
    const { app, key } = found;
    const channelRows = await db
      .select({ id: channels.id })
      .from(channels)
      .where(
        and(
          eq(channels.organizationId, organizationId),
          eq(channels.claudeAppEnabled, true),
          isNull(channels.deletedAt),
        ),
      )
      .orderBy(asc(channels.name));
    const [replies] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.apiKeyId, app.apiKeyId),
          eq(messages.direction, 'outbound'),
          gt(messages.occurredAt, new Date(now().getTime() - STATS_DAYS * 86_400_000)),
        ),
      );
    const runs = await db
      .select()
      .from(claudeAppRuns)
      .where(eq(claudeAppRuns.organizationId, organizationId))
      .orderBy(desc(claudeAppRuns.createdAt))
      .limit(RUNS_SHOWN);
    return {
      ...base,
      connection: {
        mode: app.mode,
        channelIds: channelRows.map((row) => row.id),
        hidePhone: app.hidePhone,
        keyPrefix: displayPrefix(key.lookupKey),
        keyActive: key.revokedAt === null && (key.expiresAt === null || key.expiresAt > now()),
        lastUsedAt: key.lastUsedAt?.toISOString() ?? null,
        replies: replies?.count ?? 0,
      },
      trigger: {
        enabled: app.triggerEnabled,
        tokenTail: app.triggerTokenTail,
        lastCode: app.triggerCode,
        runs: runs.map((run) => ({
          id: run.id,
          kind: run.kind,
          waiting: run.waiting,
          code: run.code,
          sessionUrl: run.sessionUrl,
          createdAt: run.createdAt.toISOString(),
        })),
      },
    };
  }

  async function confirm(
    auth: AuthContext,
    confirmation: IdentityConfirmation | undefined,
    context: ClaudeAppContext,
    message: string,
  ) {
    await requireIdentityConfirmation(
      twoFactor,
      auth,
      confirmation,
      'claude_app.update',
      context,
      message,
    );
  }

  async function lockApp(tx: DbExecutor, auth: AuthContext): Promise<ClaudeAppRow | undefined> {
    await assertActorStillAuthorized(tx, auth, 'integrations.manage');
    await assertActorStillAuthorized(tx, auth, 'api_keys.manage');
    const [row] = await tx
      .select()
      .from(claudeApps)
      .where(eq(claudeApps.organizationId, auth.organizationId))
      .for('update');
    return row;
  }

  async function createKey(
    tx: DbExecutor,
    auth: AuthContext,
    mode: ClaudeAppMode,
    client: ClientInfo,
  ): Promise<{ id: string; secret: string }> {
    if (!deps.apiKeyPepper) throw unavailable();
    const org = auth.organizationId;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`api-keys:${org}`}, 0))`);
    const [count] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(apiKeys)
      .where(and(eq(apiKeys.organizationId, org), isNull(apiKeys.revokedAt)));
    if ((count?.total ?? 0) >= API_KEYS_PER_ORGANIZATION_MAX) {
      throw new AppError('CONFLICT', {
        message: `Sudah ada ${String(API_KEYS_PER_ORGANIZATION_MAX)} API key aktif (batas). Cabut yang tidak dipakai dulu.`,
      });
    }
    const generated = generateApiKey(deps.apiKeyPepper);
    const [row] = await tx
      .insert(apiKeys)
      .values({
        organizationId: org,
        name: CLAUDE_APP_KEY_NAME,
        lookupKey: generated.lookupKey,
        secretHash: generated.secretHash,
        scopes: [...CLAUDE_APP_SCOPES[mode]],
        dailySendLimit: DAILY_SEND_LIMIT,
        createdByUserId: auth.user.id,
      })
      .returning({ id: apiKeys.id });
    if (!row) throw new Error('API key Claude tidak tersimpan');
    await recordAudit(tx, {
      organizationId: org,
      actorUserId: auth.user.id,
      action: AUDIT_ACTIONS.apiKeyCreated,
      targetType: 'api_key',
      targetId: row.id,
      metadata: {
        change: 'created',
        name: CLAUDE_APP_KEY_NAME,
        displayPrefix: displayPrefix(generated.lookupKey),
        scopes: CLAUDE_APP_SCOPES[mode].join(','),
        dailySendLimit: DAILY_SEND_LIMIT,
      },
      client,
    });
    return { id: row.id, secret: generated.token };
  }

  async function revokeKey(tx: DbExecutor, auth: AuthContext, id: string, client: ClientInfo) {
    const [row] = await tx
      .update(apiKeys)
      .set({ revokedAt: now(), revokedByUserId: auth.user.id })
      .where(
        and(
          eq(apiKeys.organizationId, auth.organizationId),
          eq(apiKeys.id, id),
          isNull(apiKeys.revokedAt),
        ),
      )
      .returning({ name: apiKeys.name, lookupKey: apiKeys.lookupKey });
    if (!row) return;
    await recordAudit(tx, {
      organizationId: auth.organizationId,
      actorUserId: auth.user.id,
      action: AUDIT_ACTIONS.apiKeyRevoked,
      targetType: 'api_key',
      targetId: id,
      metadata: {
        change: 'revoked',
        name: row.name,
        displayPrefix: displayPrefix(row.lookupKey),
      },
      client,
    });
  }

  /** Dijawab otomatis = bot channel menyala dengan batas waktu (review bot R1). */
  async function turnOnBots(tx: DbExecutor, organizationId: string, ids: readonly string[]) {
    if (ids.length === 0) return;
    await tx
      .update(channels)
      .set({
        botEnabled: true,
        botTimeoutMinutes: sql`coalesce(${channels.botTimeoutMinutes}, ${BOT_TIMEOUT_DEFAULT_MINUTES})`,
        botSettingsUpdatedAt: now(),
      })
      .where(and(eq(channels.organizationId, organizationId), inArray(channels.id, [...ids])));
  }

  async function claudeChannels(tx: DbExecutor, organizationId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: channels.id })
      .from(channels)
      .where(and(eq(channels.organizationId, organizationId), eq(channels.claudeAppEnabled, true)));
    return rows.map((row) => row.id);
  }

  /** Samakan channel yang boleh dibuka Claude. Mengembalikan yang dilepas dan yang baru. */
  async function syncChannels(tx: DbExecutor, organizationId: string, wanted: readonly string[]) {
    const locked = await tx
      .select({
        id: channels.id,
        name: channels.name,
        agentId: channels.aiAgentId,
        enabled: channels.claudeAppEnabled,
      })
      .from(channels)
      .where(and(eq(channels.organizationId, organizationId), isNull(channels.deletedAt)))
      .orderBy(asc(channels.id))
      .for('update');
    const byId = new Map(locked.map((row) => [row.id, row]));
    for (const id of wanted) {
      const channel = byId.get(id);
      if (!channel) throw invalid('channelIds', 'Channel tidak ditemukan.');
      if (channel.agentId !== null) {
        throw invalid(
          'channelIds',
          `Channel ${channel.name} sudah dijawab agent di server. Lepas dulu dari agent itu.`,
        );
      }
    }
    const removed = locked.filter((row) => row.enabled && !wanted.includes(row.id));
    const added = locked.filter((row) => !row.enabled && wanted.includes(row.id));
    for (const [rows, value] of [
      [removed, false],
      [added, true],
    ] as const) {
      if (rows.length === 0) continue;
      await tx
        .update(channels)
        .set({ claudeAppEnabled: value })
        .where(
          and(
            eq(channels.organizationId, organizationId),
            inArray(
              channels.id,
              rows.map((row) => row.id),
            ),
          ),
        );
    }
    return { removed: removed.map((row) => row.id), added: added.map((row) => row.id) };
  }

  const release = (tx: DbExecutor, auth: AuthContext, channelIds: readonly string[]) =>
    releaseBotConversations(tx, {
      organizationId: auth.organizationId,
      channelIds,
      actorUserId: auth.user.id,
    });
  const announce = (auth: AuthContext, conversationIds: readonly string[]) =>
    announceReleased(deps, {
      organizationId: auth.organizationId,
      conversationIds,
      actorUserId: auth.user.id,
    });
  const audit = (
    tx: DbExecutor,
    auth: AuthContext,
    context: ClaudeAppContext,
    action: (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS],
    metadata: Record<string, string | number | boolean | null>,
  ) =>
    recordAudit(tx, {
      organizationId: auth.organizationId,
      actorUserId: auth.user.id,
      action,
      targetType: 'organization',
      targetId: auth.organizationId,
      metadata,
      client: context.client,
    });

  return {
    view,

    /** Buat atau ubah sambungan. Kunci utuh hanya ada di jawaban saat baru dibuat. */
    async save(
      auth: AuthContext,
      input: ClaudeAppInput,
      confirmation: IdentityConfirmation | undefined,
      context: ClaudeAppContext,
    ): Promise<ClaudeAppResponse> {
      await confirm(
        auth,
        confirmation,
        context,
        'Masukkan password (dan kode verifikasi) untuk mengatur aplikasi Claude.',
      );
      const org = auth.organizationId;
      const { secret, released } = await db.transaction(async (tx) => {
        const before = await lockApp(tx, auth);
        const { removed, added } = await syncChannels(tx, org, input.channelIds);
        const values = {
          mode: input.mode,
          hidePhone: input.hidePhone,
          updatedByUserId: auth.user.id,
        };
        let created: { id: string; secret: string } | null = null;
        let moved: string[] = [];
        if (before) {
          const stillServing = input.mode === 'reply' && before.triggerEnabled;
          await tx
            .update(claudeApps)
            .set({ ...values, triggerEnabled: stillServing })
            .where(eq(claudeApps.organizationId, org));
          if (before.mode !== input.mode) {
            await tx
              .update(apiKeys)
              .set({ scopes: [...CLAUDE_APP_SCOPES[input.mode]] })
              .where(and(eq(apiKeys.organizationId, org), eq(apiKeys.id, before.apiKeyId)));
          }
          if (serving(before)) {
            moved = await release(
              tx,
              auth,
              stillServing ? removed : [...removed, ...input.channelIds],
            );
          }
          if (stillServing) await turnOnBots(tx, org, added);
        } else {
          created = await createKey(tx, auth, input.mode, context.client);
          await tx
            .insert(claudeApps)
            .values({ organizationId: org, apiKeyId: created.id, ...values });
        }
        await audit(tx, auth, context, AUDIT_ACTIONS.claudeAppUpdated, {
          change: before ? 'updated' : 'created',
          mode: input.mode,
          previousMode: before?.mode ?? null,
          channels: input.channelIds.length,
          hidePhone: input.hidePhone,
        });
        return { secret: created?.secret ?? null, released: moved };
      });
      await announce(auth, released);
      return { app: await view(org), secret };
    },

    /** Ganti kunci: yang lama langsung berhenti berlaku. */
    async rotateKey(
      auth: AuthContext,
      confirmation: IdentityConfirmation | undefined,
      context: ClaudeAppContext,
    ): Promise<ClaudeAppResponse> {
      await confirm(
        auth,
        confirmation,
        context,
        'Masukkan password (dan kode verifikasi) untuk mengganti kunci Claude.',
      );
      const org = auth.organizationId;
      const secret = await db.transaction(async (tx) => {
        const row = await lockApp(tx, auth);
        if (!row) throw new AppError('CONFLICT', { message: NOT_CONNECTED });
        await revokeKey(tx, auth, row.apiKeyId, context.client);
        const key = await createKey(tx, auth, row.mode, context.client);
        await tx
          .update(claudeApps)
          .set({ apiKeyId: key.id, updatedByUserId: auth.user.id })
          .where(eq(claudeApps.organizationId, org));
        await audit(tx, auth, context, AUDIT_ACTIONS.claudeAppUpdated, {
          change: 'key_rotated',
          mode: row.mode,
        });
        return key.secret;
      });
      return { app: await view(org), secret };
    },

    async remove(
      auth: AuthContext,
      confirmation: IdentityConfirmation | undefined,
      context: ClaudeAppContext,
    ): Promise<ClaudeAppResponse> {
      await confirm(
        auth,
        confirmation,
        context,
        'Masukkan password (dan kode verifikasi) untuk memutus aplikasi Claude.',
      );
      const org = auth.organizationId;
      const released = await db.transaction(async (tx) => {
        const row = await lockApp(tx, auth);
        if (!row) return [];
        const { removed } = await syncChannels(tx, org, []);
        await tx.delete(claudeApps).where(eq(claudeApps.organizationId, org));
        await tx.delete(claudeAppRuns).where(eq(claudeAppRuns.organizationId, org));
        await revokeKey(tx, auth, row.apiKeyId, context.client);
        await audit(tx, auth, context, AUDIT_ACTIONS.claudeAppDeleted, { mode: row.mode });
        return serving(row) ? release(tx, auth, removed) : [];
      });
      await announce(auth, released);
      return { app: await view(org), secret: null };
    },

    /** Panggilan otomatis ke tugas milik pengguna di claude.ai. */
    async saveTrigger(
      auth: AuthContext,
      input: UpdateClaudeTriggerRequest,
      context: ClaudeAppContext,
    ): Promise<ClaudeAppResponse> {
      await confirm(
        auth,
        input.confirmation,
        context,
        'Masukkan password (dan kode verifikasi) untuk mengatur balasan otomatis.',
      );
      const box = secretBox;
      if (!box) throw unavailable();
      const org = auth.organizationId;
      const released = await db.transaction(async (tx) => {
        const row = await lockApp(tx, auth);
        if (!row) throw new AppError('CONFLICT', { message: NOT_CONNECTED });
        if (input.enabled && row.mode !== 'reply') {
          throw new AppError('CONFLICT', {
            message: 'Balasan otomatis butuh izin "Balas pelanggan". Ubah izinnya dulu.',
          });
        }
        const routineId = input.fireUrl
          ? claudeRoutineIdFromUrl(input.fireUrl)
          : row.triggerRoutineId;
        // Token hanya berlaku untuk tugasnya sendiri: ganti alamat = wajib token baru.
        const sealed = input.token
          ? sealClaudeTriggerToken(box, org, input.token)
          : routineId === row.triggerRoutineId
            ? row.triggerTokenEncrypted
            : null;
        if (input.enabled && !routineId) throw invalid('fireUrl', 'Isi Fire URL dari Claude.');
        if ((input.enabled || input.fireUrl) && !sealed) {
          throw invalid('token', 'Isi token dari Claude.');
        }
        await tx
          .update(claudeApps)
          .set({
            triggerEnabled: input.enabled,
            triggerRoutineId: routineId,
            triggerTokenEncrypted: sealed,
            ...(input.token ? { triggerTokenTail: secretTail(input.token) } : {}),
            triggerCode: null,
            triggerBlockedUntil: null,
            updatedByUserId: auth.user.id,
          })
          .where(eq(claudeApps.organizationId, org));
        await audit(tx, auth, context, AUDIT_ACTIONS.claudeTriggerUpdated, {
          enabled: input.enabled,
          previousEnabled: row.triggerEnabled,
          tokenChanged: input.token !== undefined,
        });
        const ids = await claudeChannels(tx, org);
        if (input.enabled) {
          await turnOnBots(tx, org, ids);
          return [];
        }
        return serving(row) ? release(tx, auth, ids) : [];
      });
      await announce(auth, released);
      return { app: await view(org), secret: null };
    },

    /** Panggil tugasnya sekali sekarang. */
    async testTrigger(auth: AuthContext): Promise<ClaudeFireTestResponse> {
      const org = auth.organizationId;
      if (!secretBox) throw unavailable();
      const at = now();
      const claimed = await db.transaction(async (tx) => {
        const row = await lockApp(tx, auth);
        if (!row?.triggerRoutineId || !row.triggerTokenEncrypted) {
          throw new AppError('CONFLICT', { message: 'Isi Fire URL dan token dulu, lalu simpan.' });
        }
        const [recent] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(claudeAppRuns)
          .where(
            and(
              eq(claudeAppRuns.organizationId, org),
              gt(claudeAppRuns.createdAt, new Date(at.getTime() - 3_600_000)),
            ),
          );
        if ((recent?.count ?? 0) >= CLAUDE_FIRE_LIMITS.perHour) {
          throw new AppError('RATE_LIMITED', { message: CLAUDE_FIRE_MESSAGES.rate_limited });
        }
        const [chats] = await tx
          .select({ waiting: sql<number>`count(*)::int` })
          .from(conversations)
          .innerJoin(
            channels,
            and(
              eq(channels.organizationId, conversations.organizationId),
              eq(channels.id, conversations.channelId),
            ),
          )
          .where(
            and(
              eq(conversations.organizationId, org),
              eq(conversations.status, 'bot'),
              isNotNull(conversations.botAwaitingSince),
              eq(channels.claudeAppEnabled, true),
            ),
          );
        const waiting = chats?.waiting ?? 0;
        const [run] = await tx
          .insert(claudeAppRuns)
          .values({ organizationId: org, kind: 'test', waiting, createdAt: at })
          .returning({ id: claudeAppRuns.id });
        if (!run) throw new Error('INSERT panggilan Claude tidak mengembalikan baris');
        return {
          runId: run.id,
          waiting,
          routineId: row.triggerRoutineId,
          sealed: row.triggerTokenEncrypted,
        };
      });
      let token: ReturnType<typeof openClaudeTriggerToken>;
      try {
        token = openClaudeTriggerToken(secretBox, org, claimed.sealed);
      } catch {
        throw unavailable();
      }
      const result = await fireClaudeRoutine({
        routineId: claimed.routineId,
        token,
        waiting: claimed.waiting,
        baseUrl: deps.claudeBaseUrl,
      });
      await db
        .update(claudeAppRuns)
        .set({ code: result.code, sessionUrl: result.sessionUrl })
        .where(eq(claudeAppRuns.id, claimed.runId));
      await db
        .update(claudeApps)
        .set({ triggerCode: result.code })
        .where(eq(claudeApps.organizationId, org));
      return {
        ok: result.code === 'ok',
        code: result.code,
        message: CLAUDE_FIRE_MESSAGES[result.code],
        sessionUrl: result.sessionUrl,
      };
    },
  };
}

export type ClaudeAppService = ReturnType<typeof createClaudeAppService>;
