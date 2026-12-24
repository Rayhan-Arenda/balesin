import { and, eq, gt, isNull, sql } from 'drizzle-orm';

import type { DbExecutor } from './client';
import { aiAgentRuns, aiAgents, aiSettings, channels } from './schema';
import type { AiAgentRow, AiSettingsRow } from './schema';

/**
 * Agent Claude yang BENAR-BENAR bisa menjawab channel ini: terpasang di channel, aktif, belum
 * dihapus, dan Claude terhubung. `null` = channel dilayani bot eksternal (atau tidak ada bot).
 * Satu sumber untuk status awal percakapan, "Kembalikan ke bot", penyaluran webhook, dan worker.
 */
export async function activeAiAgent(
  db: DbExecutor,
  input: { organizationId: string; channelId: string },
): Promise<{ agent: AiAgentRow; settings: AiSettingsRow } | null> {
  const [row] = await db
    .select({ agent: aiAgents, settings: aiSettings })
    .from(channels)
    .innerJoin(
      aiAgents,
      and(
        eq(aiAgents.organizationId, channels.organizationId),
        eq(aiAgents.id, channels.aiAgentId),
      ),
    )
    .innerJoin(aiSettings, eq(aiSettings.organizationId, channels.organizationId))
    .where(
      and(
        eq(channels.organizationId, input.organizationId),
        eq(channels.id, input.channelId),
        isNull(channels.deletedAt),
        eq(aiAgents.enabled, true),
        isNull(aiAgents.deletedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

/** Balasan agent dalam 24 jam terakhir (dasar batas harian; serah terima tidak dihitung). */
export async function aiRepliesLast24h(
  db: DbExecutor,
  organizationId: string,
  now: Date,
): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(aiAgentRuns)
    .where(
      and(
        eq(aiAgentRuns.organizationId, organizationId),
        eq(aiAgentRuns.outcome, 'replied'),
        gt(aiAgentRuns.createdAt, new Date(now.getTime() - 24 * 60 * 60_000)),
      ),
    );
  return row?.count ?? 0;
}
