import {
  fireClaudeRoutine,
  openClaudeTriggerToken,
  type InboxEventPublisher,
  type Logger,
  type SecretBox,
} from '@balesin/core';
import {
  apiKeys,
  channels,
  claudeAppRuns,
  claudeApps,
  conversations,
  type Database,
  type DbExecutor,
} from '@balesin/db';
import { CLAUDE_FIRE_LIMITS, isPermanentFireFailure } from '@balesin/shared';
import { and, desc, eq, gt, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import { announceHandedOff, handOffBots, type BotConversationRef } from './maintenance';
import type { NotificationProducer } from './notifications';

/**
 * Panggilan otomatis aplikasi Claude (docs/KONTRAK-API-AI-AGENT.md): bila ada chat `bot` yang menunggu
 * di channel yang dibuka Claude, picu tugas milik pengguna di claude.ai. Satu panggilan mencakup semua
 * chat yang menunggu; tugasnya sendiri yang membuka Balesin lewat konektor dan membalas.
 *
 * - Laju: paling banyak 29 per jam (batas Claude 30), baris riwayat = penghitungnya. Klaim baris
 *   sambungan `FOR UPDATE SKIP LOCKED` + jeda minimum = tidak pernah memanggil ganda.
 * - Gagal permanen (token salah, tugas dijeda/dihapus): panggilan otomatis dimatikan dan chat yang
 *   menunggu langsung diserahkan ke tim. Gagal sementara: dicoba lagi; `bot_timeout_minutes` tetap
 *   menyerahkan chat ke tim bila terlalu lama.
 */
export interface ClaudeAppJobDeps {
  db: Database;
  logger: Logger;
  secretBox: SecretBox | null;
  publisher?: InboxEventPublisher;
  notifications?: Pick<NotificationProducer, 'enqueue'>;
  /** HANYA tes: server Claude tiruan di loopback. */
  claudeBaseUrl?: string | undefined;
  now?: () => Date;
}

/** Pelanggan sering mengetik beberapa gelembung sekaligus. */
const QUIET_SECONDS = 6;
const MAX_WAIT_SECONDS = 20;
/** Chat yang sudah pernah dipanggilkan tetapi belum dibalas dipanggilkan lagi setelah selama ini. */
const REPEAT_SECONDS = 240;
const RETRY_SECONDS = 60;
const RUN_RETENTION_DAYS = 30;

const ago = (now: Date, seconds: number) => new Date(now.getTime() - seconds * 1_000);

function waitingChats(organizationId: string) {
  return and(
    eq(conversations.organizationId, organizationId),
    eq(conversations.status, 'bot'),
    isNotNull(conversations.botAwaitingSince),
    eq(channels.claudeAppEnabled, true),
    isNull(channels.deletedAt),
  );
}
const channelJoin = and(
  eq(channels.organizationId, conversations.organizationId),
  eq(channels.id, conversations.channelId),
);

interface Claim {
  runId: string;
  routineId: string;
  sealedToken: string;
  waiting: number;
}

/** Putuskan apakah organisasi ini perlu memanggil Claude sekarang, dan catat panggilannya. */
async function claim(db: Database, organizationId: string, now: Date): Promise<Claim | null> {
  return db.transaction(async (tx) => {
    const [app] = await tx
      .select()
      .from(claudeApps)
      .where(
        and(eq(claudeApps.organizationId, organizationId), eq(claudeApps.triggerEnabled, true)),
      )
      .for('update', { skipLocked: true });
    if (!app?.triggerRoutineId || !app.triggerTokenEncrypted) return null;
    if (app.triggerBlockedUntil && app.triggerBlockedUntil > now) return null;

    const [recent] = await tx
      .select({
        count: sql<number>`count(*)::int`,
        last: sql<Date | null>`max(${claudeAppRuns.createdAt})`.mapWith(claudeAppRuns.createdAt),
      })
      .from(claudeAppRuns)
      .where(
        and(
          eq(claudeAppRuns.organizationId, organizationId),
          gt(claudeAppRuns.createdAt, ago(now, 3_600)),
        ),
      );
    const count = recent?.count ?? 0;
    if (count >= CLAUDE_FIRE_LIMITS.perHour) return null;
    const gap =
      count < CLAUDE_FIRE_LIMITS.burst
        ? CLAUDE_FIRE_LIMITS.burstGapSeconds
        : CLAUDE_FIRE_LIMITS.steadyGapSeconds;
    const last = recent?.last ?? null;
    if (last && last > ago(now, gap)) return null;

    const [chats] = await tx
      .select({
        waiting: sql<number>`count(*)::int`,
        // Ada pesan baru sejak panggilan terakhir, atau yang lama belum juga dibalas.
        due: sql<boolean>`coalesce(bool_or(
          (${conversations.lastInboundAt} <= ${ago(now, QUIET_SECONDS).toISOString()}::timestamptz
            or ${conversations.botAwaitingSince} <= ${ago(now, MAX_WAIT_SECONDS).toISOString()}::timestamptz)
          and (${last?.toISOString() ?? null}::timestamptz is null
            or greatest(${conversations.lastInboundAt}, ${conversations.botAwaitingSince}) > ${last?.toISOString() ?? null}::timestamptz
            or ${last?.toISOString() ?? null}::timestamptz <= ${ago(now, REPEAT_SECONDS).toISOString()}::timestamptz)
        ), false)`,
      })
      .from(conversations)
      .innerJoin(channels, channelJoin)
      .where(waitingChats(organizationId));
    if (!chats?.due) return null;

    const [run] = await tx
      .insert(claudeAppRuns)
      .values({ organizationId, kind: 'auto', waiting: chats.waiting, createdAt: now })
      .returning({ id: claudeAppRuns.id });
    if (!run) throw new Error('INSERT panggilan Claude tidak mengembalikan baris');
    await tx
      .delete(claudeAppRuns)
      .where(
        and(
          eq(claudeAppRuns.organizationId, organizationId),
          lt(claudeAppRuns.createdAt, ago(now, RUN_RETENTION_DAYS * 86_400)),
        ),
      );
    return {
      runId: run.id,
      routineId: app.triggerRoutineId,
      sealedToken: app.triggerTokenEncrypted,
      waiting: chats.waiting,
    };
  });
}

/** Panggilan otomatis tidak bisa dipakai lagi: matikan dan serahkan chat yang menunggu ke tim. */
async function giveUp(tx: DbExecutor, organizationId: string): Promise<BotConversationRef[]> {
  const rows = await tx
    .select({
      id: conversations.id,
      organizationId: conversations.organizationId,
      contactId: conversations.contactId,
    })
    .from(conversations)
    .innerJoin(channels, channelJoin)
    .where(waitingChats(organizationId))
    .for('update', { of: conversations });
  await handOffBots(tx, rows);
  return rows;
}

/** Periksa semua organisasi; mengembalikan jumlah panggilan yang diterima Claude. */
export async function fireDueClaudeApps(deps: ClaudeAppJobDeps): Promise<number> {
  const { db, secretBox } = deps;
  const clock = deps.now ?? (() => new Date());
  if (!secretBox) return 0;
  const apps = await db
    .select({ organizationId: claudeApps.organizationId })
    .from(claudeApps)
    .innerJoin(
      apiKeys,
      and(
        eq(apiKeys.organizationId, claudeApps.organizationId),
        eq(apiKeys.id, claudeApps.apiKeyId),
      ),
    )
    .where(
      and(
        eq(claudeApps.triggerEnabled, true),
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, clock())),
      ),
    )
    .orderBy(desc(claudeApps.updatedAt));
  let fired = 0;
  for (const { organizationId } of apps) {
    const now = clock();
    const claimed = await claim(db, organizationId, now);
    if (!claimed) continue;
    let token: ReturnType<typeof openClaudeTriggerToken>;
    try {
      token = openClaudeTriggerToken(secretBox, organizationId, claimed.sealedToken);
    } catch {
      deps.logger.error({ organizationId }, 'Token tugas Claude tidak bisa dibuka');
      continue;
    }
    const result = await fireClaudeRoutine({
      routineId: claimed.routineId,
      token,
      waiting: claimed.waiting,
      baseUrl: deps.claudeBaseUrl,
    });
    const permanent = isPermanentFireFailure(result.code);
    const wait = result.code === 'ok' ? null : (result.retryAfterSeconds ?? RETRY_SECONDS);
    const released = await db.transaction(async (tx) => {
      await tx
        .update(claudeAppRuns)
        .set({ code: result.code, sessionUrl: result.sessionUrl })
        .where(eq(claudeAppRuns.id, claimed.runId));
      const current = await tx
        .update(claudeApps)
        .set({
          triggerCode: result.code,
          triggerBlockedUntil: wait === null ? null : new Date(now.getTime() + wait * 1_000),
          ...(permanent ? { triggerEnabled: false } : {}),
        })
        .where(
          and(
            eq(claudeApps.organizationId, organizationId),
            // Token diganti selagi memanggil: hasil token lama tidak mematikan yang baru.
            eq(claudeApps.triggerTokenEncrypted, claimed.sealedToken),
          ),
        )
        .returning({ organizationId: claudeApps.organizationId });
      return permanent && current.length > 0 ? giveUp(tx, organizationId) : [];
    });
    await announceHandedOff(released, deps);
    deps.logger.info(
      { organizationId, code: result.code, waiting: claimed.waiting },
      'Tugas Claude dipanggil',
    );
    if (result.code === 'ok') fired += 1;
  }
  return fired;
}
