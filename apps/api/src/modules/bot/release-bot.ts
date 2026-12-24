import type { InboxEventPublisher } from '@balesin/core';
import {
  conversationEvents,
  conversations,
  recordOutgoingEvent,
  type DbExecutor,
} from '@balesin/db';
import { and, eq, inArray } from 'drizzle-orm';

import type { NotificationEnqueuer } from '../../queues/notification-queue';

/**
 * Serahkan semua percakapan yang sedang dipegang bot di channel ini ke antrian tim (kejadian
 * `handoff` oleh pengguna + webhook). Panggil DI DALAM transaksi yang mematikan bot-nya; setelah
 * commit panggil `announceReleased`.
 */
export async function releaseBotConversations(
  tx: DbExecutor,
  input: { organizationId: string; channelIds: readonly string[]; actorUserId: string },
): Promise<string[]> {
  if (input.channelIds.length === 0) return [];
  const moved = await tx
    .update(conversations)
    .set({ status: 'unserved', assigneeUserId: null, botAwaitingSince: null })
    .where(
      and(
        eq(conversations.organizationId, input.organizationId),
        inArray(conversations.channelId, [...input.channelIds]),
        eq(conversations.status, 'bot'),
      ),
    )
    .returning({ id: conversations.id, contactId: conversations.contactId });
  for (const row of moved) {
    await tx.insert(conversationEvents).values({
      organizationId: input.organizationId,
      conversationId: row.id,
      kind: 'handoff',
      actorUserId: input.actorUserId,
    });
    await recordOutgoingEvent(tx, {
      organizationId: input.organizationId,
      type: 'conversation.handoff',
      conversationId: row.id,
      contactId: row.contactId,
      actorUserId: input.actorUserId,
    });
  }
  return moved.map((row) => row.id);
}

/** Setelah commit: perbarui layar inbox dan beri tahu tim "kembali ke antrian". */
export async function announceReleased(
  deps: {
    publisher?: InboxEventPublisher | undefined;
    notifications?: NotificationEnqueuer | undefined;
  },
  input: { organizationId: string; conversationIds: readonly string[]; actorUserId: string },
): Promise<void> {
  if (input.conversationIds.length === 0) return;
  await deps.publisher?.publish(
    input.conversationIds.map((conversationId) => ({
      type: 'conversation.updated' as const,
      organizationId: input.organizationId,
      conversationId,
    })),
  );
  for (const conversationId of input.conversationIds) {
    await deps.notifications?.enqueue({
      organizationId: input.organizationId,
      kind: 'queued',
      conversationId,
      actorUserId: input.actorUserId,
    });
  }
}
