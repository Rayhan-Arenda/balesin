import { and, eq, gt, isNull, or } from 'drizzle-orm';

import { activeAiAgent } from './ai-agents';
import type { DbExecutor } from './client';
import { apiKeys, channels, claudeApps } from './schema';

/**
 * Aplikasi Claude yang BENAR-BENAR menjawab channel ini otomatis: izin membalas, panggilan otomatis
 * menyala, API key-nya berlaku, dan channel dipilih. Sambungan tanpa panggilan otomatis tidak dihitung:
 * chat-nya tetap langsung ke antrian tim.
 */
export async function claudeAppServes(
  db: DbExecutor,
  input: { organizationId: string; channelId: string; at: Date },
): Promise<boolean> {
  const [row] = await db
    .select({ id: channels.id })
    .from(channels)
    .innerJoin(claudeApps, eq(claudeApps.organizationId, channels.organizationId))
    .innerJoin(
      apiKeys,
      and(
        eq(apiKeys.organizationId, claudeApps.organizationId),
        eq(apiKeys.id, claudeApps.apiKeyId),
      ),
    )
    .where(
      and(
        eq(channels.organizationId, input.organizationId),
        eq(channels.id, input.channelId),
        eq(channels.claudeAppEnabled, true),
        isNull(channels.deletedAt),
        eq(claudeApps.mode, 'reply'),
        eq(claudeApps.triggerEnabled, true),
        isNull(apiKeys.revokedAt),
        or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, input.at)),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Channel dijawab Claude (agent di Balesin ATAU aplikasi Claude): bot eksternal tidak ikut menjawab. */
export async function claudeServesChannel(
  db: DbExecutor,
  input: { organizationId: string; channelId: string; at: Date },
): Promise<boolean> {
  return (await activeAiAgent(db, input)) !== null || (await claudeAppServes(db, input));
}
