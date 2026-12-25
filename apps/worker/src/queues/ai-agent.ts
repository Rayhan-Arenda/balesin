import {
  AI_AGENT_JOBS,
  NOOP_INBOX_EVENT_PUBLISHER,
  QUEUE_NAMES,
  QUEUE_PREFIX,
  aiAgentReplyJobPayloadSchema,
  claudeErrorCode,
  describeMessage,
  generateAgentReply,
  openAiApiKey,
  unansweredLast,
  type AgentDecision,
  type AgentTurn,
  type AgentUsage,
  type AiAgentReplyJobPayload,
  type InboxEventPublisher,
  type Logger,
  type SecretBox,
} from '@balesin/core';
import {
  activeAiAgent,
  aiAgentRuns,
  aiAgents,
  aiRepliesLast24h,
  aiSettings,
  channels,
  contacts,
  conversationEvents,
  conversations,
  messages,
  organizations,
  recordOutgoingEvent,
  type AiAgentRow,
  type Database,
  type DbExecutor,
  type MessageRow,
} from '@balesin/db';
import {
  AI_AGENT_LIMITS,
  autoMessageName,
  channelHasCustomerWindow,
  emailSenderTrustedForBot,
  matchesHandoffKeyword,
  storedEmailSenderVerification,
  type AiHandoffReason,
  type ChannelType,
} from '@balesin/shared';
import { Queue, Worker, type Job } from 'bullmq';
import { and, desc, eq, isNotNull, notInArray, sql } from 'drizzle-orm';

import { fireDueClaudeApps } from './claude-app';
import type { NotificationProducer } from './notifications';
import type { QueueConnectionOptions } from './system';

/**
 * Agent Claude (docs/KONTRAK-API-AI-AGENT.md): membalas percakapan berstatus `bot` di channel yang
 * dipasangi agent (`channels.ai_agent_id`).
 *
 * 1. `tick` (tiap 2 dtk): percakapan yang pesan pelanggannya belum dibalas bot dan sudah tenang
 *    beberapa detik (pelanggan sering mengetik beberapa gelembung sekaligus) → satu job `reply` per
 *    pesan terakhir (`jobId` = ID pesan, jadi tidak pernah ganda).
 * 2. `reply`: aturan Balesin dulu (agent mati, email tak terverifikasi, kata kunci, batas, pesan tanpa
 *    teks), baru Claude. TIDAK ada transaksi selama memanggil Claude.
 * 3. Simpan di satu transaksi: percakapan dikunci dan diperiksa ULANG — sudah diambil agen manusia
 *    atau ada pesan baru → hasil dibuang. `ai_agent_runs.inbound_message_id` unik = jaring terakhir:
 *    satu pesan pelanggan paling banyak dibalas sekali.
 *
 * Apa pun yang gagal berakhir sebagai SERAH TERIMA ke antrian tim, tidak pernah diam. Log hanya ID,
 * kode, dan jumlah (tanpa isi pesan, nama, atau prompt).
 */

export interface AiAgentJobDeps {
  db: Database;
  logger: Logger;
  secretBox: SecretBox | null;
  publisher?: InboxEventPublisher;
  notifications?: Pick<NotificationProducer, 'enqueue'>;
  /** Antre pengiriman pesan ke channel (antrian `messages`). */
  enqueueSend: (job: { organizationId: string; messageId: string }) => Promise<void>;
  /** HANYA tes: server Claude tiruan di loopback. */
  claudeBaseUrl?: string | undefined;
  now?: () => Date;
}

export const AI_TICK_INTERVAL_MS = 2_000;
/** Pemeriksaan chat yang menunggu aplikasi Claude (panggilan otomatis). */
export const CLAUDE_APP_TICK_INTERVAL_MS = 5_000;
const QUIET_SECONDS = 4;
/** Pelanggan yang terus mengetik tetap dijawab setelah selama ini. */
const MAX_WAIT_SECONDS = 20;
const TICK_BATCH = 100;
const HISTORY_MESSAGES = 40;
/** Juga menampung `tick`: balasan yang lama tidak boleh menahan pemeriksaan berikutnya. */
const REPLY_CONCURRENCY = 8;
const NOT_CUSTOMER_TYPES = ['reaction', 'system'] as const;
const NO_USAGE: AgentUsage = { inputTokens: 0, cachedTokens: 0, outputTokens: 0 };

const TEXT_LIMITS: Partial<Record<ChannelType, number>> = {
  messenger: 2_000,
  instagram: 1_000,
  email: 20_000,
};
const DEFAULT_TEXT_LIMIT = 4_096;

export type AiReplyResult = 'replied' | 'handoff' | 'stale';

/** Pesan pelanggan yang terakhir DATANG (bukan yang bercap waktu paling akhir; lihat `unansweredLast`). */
async function latestInbound(
  db: DbExecutor,
  organizationId: string,
  conversationId: string,
): Promise<MessageRow | undefined> {
  const [row] = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.organizationId, organizationId),
        eq(messages.conversationId, conversationId),
        eq(messages.direction, 'inbound'),
        notInArray(messages.type, [...NOT_CUSTOMER_TYPES]),
      ),
    )
    .orderBy(desc(messages.number))
    .limit(1);
  return row;
}

/** Percakapan yang menunggu balasan agent. */
export async function dueConversations(db: Database, now: Date): Promise<AiAgentReplyJobPayload[]> {
  const at = now.toISOString();
  const rows = await db
    .select({ id: conversations.id, organizationId: conversations.organizationId })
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
        eq(conversations.status, 'bot'),
        isNotNull(conversations.botAwaitingSince),
        isNotNull(channels.aiAgentId),
        sql`(${conversations.lastInboundAt} <= ${at}::timestamptz - make_interval(secs => ${QUIET_SECONDS})
          or ${conversations.botAwaitingSince} <= ${at}::timestamptz - make_interval(secs => ${MAX_WAIT_SECONDS}))`,
      ),
    )
    .orderBy(conversations.botAwaitingSince)
    .limit(TICK_BATCH);
  const due: AiAgentReplyJobPayload[] = [];
  for (const row of rows) {
    const message = await latestInbound(db, row.organizationId, row.id);
    if (message) {
      due.push({
        organizationId: row.organizationId,
        conversationId: row.id,
        messageId: message.id,
      });
    }
  }
  return due;
}

function textOf(message: MessageRow): string {
  const interactive = message.extras.interactive as { title?: unknown } | undefined;
  return describeMessage({
    type: message.type,
    text: message.text,
    filename: message.media?.filename ?? null,
    interactiveTitle: typeof interactive?.title === 'string' ? interactive.title : null,
  });
}

/** Pesan yang isinya tidak bisa dibaca agent dan tidak disertai teks. */
function unreadable(message: MessageRow): boolean {
  return (
    ['image', 'video', 'audio', 'document', 'unsupported'].includes(message.type) &&
    (message.text ?? '').trim() === ''
  );
}

function trustedSender(message: MessageRow, requireVerified: boolean): boolean {
  const email = message.extras.email;
  if (!email) return true;
  return emailSenderTrustedForBot(storedEmailSenderVerification(email), requireVerified);
}

/** Simpan hasil + pindahkan status, bila percakapan masih menunggu pesan yang sama. */
async function commit(
  deps: AiAgentJobDeps,
  job: AiAgentReplyJobPayload,
  agent: AiAgentRow,
  decision: AgentDecision,
  durationMs: number,
): Promise<AiReplyResult> {
  const now = (deps.now ?? (() => new Date()))();
  const saved = await deps.db.transaction(async (tx) => {
    const [conversation] = await tx
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, job.organizationId),
          eq(conversations.id, job.conversationId),
        ),
      )
      .for('update');
    if (conversation?.status !== 'bot') return null;
    const latest = await latestInbound(tx, job.organizationId, job.conversationId);
    if (latest?.id !== job.messageId) return null;
    const [channel] = await tx
      .select({ type: channels.type })
      .from(channels)
      .where(
        and(
          eq(channels.organizationId, job.organizationId),
          eq(channels.id, conversation.channelId),
        ),
      );
    const [organization] = await tx
      .select({ pausedAt: organizations.sendingPausedAt })
      .from(organizations)
      .where(eq(organizations.id, job.organizationId));
    if (!channel) return null;
    const canSend =
      !organization?.pausedAt &&
      (!channelHasCustomerWindow(channel.type) ||
        (conversation.windowExpiresAt !== null &&
          conversation.windowExpiresAt.getTime() > now.getTime()));
    // Balasan yang tidak bisa terkirim = serah terima, supaya pelanggan tidak menunggu diam-diam.
    const outcome: AgentDecision =
      decision.action === 'reply' && !canSend
        ? { action: 'handoff', text: null, reason: 'agent_unavailable', usage: decision.usage }
        : decision;
    const result = {
      agentId: agent.id,
      outcome: outcome.action === 'reply' ? ('replied' as const) : ('handoff' as const),
      reason: outcome.action === 'handoff' ? outcome.reason : null,
      model: agent.model,
      ...outcome.usage,
      durationMs,
    };
    const [run] = await tx
      .insert(aiAgentRuns)
      .values({
        organizationId: job.organizationId,
        conversationId: conversation.id,
        inboundMessageId: job.messageId,
        ...result,
      })
      // Pernah diserahkan ke tim lalu dikembalikan ke bot: pesan yang sama boleh dijawab. Yang sudah
      // dibalas tidak pernah dibalas lagi.
      .onConflictDoUpdate({
        target: [aiAgentRuns.organizationId, aiAgentRuns.inboundMessageId],
        set: { ...result, replyMessageId: null, createdAt: sql`now()` },
        setWhere: eq(aiAgentRuns.outcome, 'handoff'),
      })
      .returning({ id: aiAgentRuns.id });
    if (!run && outcome.action === 'reply') return null;

    const text = outcome.action === 'reply' ? outcome.text : (agent.handoffMessage ?? outcome.text);
    let messageId: string | null = null;
    if (text !== null && canSend) {
      const [message] = await tx
        .insert(messages)
        .values({
          organizationId: job.organizationId,
          conversationId: conversation.id,
          contactId: conversation.contactId,
          channelId: conversation.channelId,
          direction: 'outbound',
          senderKind: 'bot',
          aiAgentId: agent.id,
          type: 'text',
          text,
          status: 'pending',
          statusUpdatedAt: now,
          sendAttempts: 1,
          occurredAt: now,
        })
        .returning({ id: messages.id });
      if (!message) throw new Error('INSERT balasan agent tidak mengembalikan baris');
      messageId = message.id;
      if (run) {
        await tx
          .update(aiAgentRuns)
          .set({ replyMessageId: messageId })
          .where(eq(aiAgentRuns.id, run.id));
      }
    }
    await tx
      .update(conversations)
      .set({
        botAwaitingSince: null,
        ...(messageId
          ? {
              lastMessageAt: sql`greatest(${conversations.lastMessageAt}, ${now.toISOString()}::timestamptz)`,
            }
          : {}),
        ...(outcome.action === 'handoff'
          ? { status: 'unserved' as const, assigneeUserId: null }
          : // Agent sudah membaca dan membalas; daftar inbox tidak menandainya belum dibaca.
            { unreadCount: 0 }),
      })
      .where(
        and(
          eq(conversations.organizationId, job.organizationId),
          eq(conversations.id, conversation.id),
        ),
      );
    if (outcome.action === 'handoff') {
      await tx.insert(conversationEvents).values({
        organizationId: job.organizationId,
        conversationId: conversation.id,
        kind: 'handoff',
        actorUserId: null,
        apiKeyId: null,
      });
      await recordOutgoingEvent(tx, {
        organizationId: job.organizationId,
        type: 'conversation.handoff',
        conversationId: conversation.id,
        contactId: conversation.contactId,
      });
    }
    return { messageId, outcome };
  });
  if (!saved) return 'stale';

  const base = { organizationId: job.organizationId, conversationId: job.conversationId };
  await (deps.publisher ?? NOOP_INBOX_EVENT_PUBLISHER).publish([
    ...(saved.messageId
      ? [{ type: 'message.created' as const, ...base, messageId: saved.messageId }]
      : []),
    { type: 'conversation.updated' as const, ...base },
  ]);
  if (saved.messageId) {
    await deps.enqueueSend({ organizationId: job.organizationId, messageId: saved.messageId });
  }
  if (saved.outcome.action === 'handoff') {
    await deps.notifications?.enqueue([{ ...base, kind: 'queued' }]);
  }
  deps.logger.info(
    {
      conversationId: job.conversationId,
      agentId: agent.id,
      outcome: saved.outcome.action,
      ...(saved.outcome.action === 'handoff' ? { reason: saved.outcome.reason } : {}),
      durationMs,
    },
    'Agent Claude selesai',
  );
  return saved.outcome.action === 'reply' ? 'replied' : 'handoff';
}

/** Jawab satu pesan. `finalAttempt` = galat sementara tidak diulang lagi, langsung ke tim. */
export async function replyWithAgent(
  deps: AiAgentJobDeps,
  job: AiAgentReplyJobPayload,
  finalAttempt: boolean,
): Promise<AiReplyResult> {
  const { db } = deps;
  const clock = deps.now ?? (() => new Date());
  const startedAt = Date.now();
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(
      and(
        eq(conversations.organizationId, job.organizationId),
        eq(conversations.id, job.conversationId),
      ),
    );
  if (conversation?.status !== 'bot' || !conversation.botAwaitingSince) return 'stale';
  const latest = await latestInbound(db, job.organizationId, job.conversationId);
  if (latest?.id !== job.messageId) return 'stale';
  const [channel] = await db
    .select()
    .from(channels)
    .where(
      and(eq(channels.organizationId, job.organizationId), eq(channels.id, conversation.channelId)),
    );
  if (!channel?.aiAgentId) return 'stale';
  const [assigned] = await db
    .select()
    .from(aiAgents)
    .where(
      and(eq(aiAgents.organizationId, job.organizationId), eq(aiAgents.id, channel.aiAgentId)),
    );
  if (!assigned) return 'stale';

  const handOff = (reason: AiHandoffReason, usage: AgentUsage = NO_USAGE) =>
    commit(
      deps,
      job,
      assigned,
      { action: 'handoff', text: null, reason, usage },
      Date.now() - startedAt,
    );

  const active = await activeAiAgent(db, {
    organizationId: job.organizationId,
    channelId: channel.id,
  });
  if (!active || !deps.secretBox || !channel.botEnabled || !channel.enabled) {
    return handOff('agent_unavailable');
  }
  const { agent, settings } = active;
  const [previous] = await db
    .select({ outcome: aiAgentRuns.outcome })
    .from(aiAgentRuns)
    .where(
      and(
        eq(aiAgentRuns.organizationId, job.organizationId),
        eq(aiAgentRuns.inboundMessageId, job.messageId),
      ),
    );
  // Sudah dibalas tetapi masih menunggu (mis. balasannya gagal terkirim lalu chat dikembalikan ke bot):
  // tanpa ini Claude dipanggil terus dan jawabannya selalu dibuang.
  if (previous?.outcome === 'replied') return handOff('failed');
  if (!trustedSender(latest, channel.botRequireVerifiedSender))
    return handOff('unsupported_message');
  if (matchesHandoffKeyword(textOf(latest), agent.handoffKeywords)) return handOff('keyword');
  if (unreadable(latest)) return handOff('unsupported_message');
  const loopSince = new Date(clock().getTime() - AI_AGENT_LIMITS.loopMinutes * 60_000);
  const [replies] = await db
    .select({
      count: sql<number>`count(*)::int`,
      recent: sql<number>`(count(*) filter (where ${aiAgentRuns.createdAt} > ${loopSince.toISOString()}::timestamptz))::int`,
    })
    .from(aiAgentRuns)
    .where(
      and(
        eq(aiAgentRuns.organizationId, job.organizationId),
        eq(aiAgentRuns.conversationId, conversation.id),
        eq(aiAgentRuns.outcome, 'replied'),
        // Tim mengembalikan chat ke bot = hitungan mulai lagi.
        sql`${aiAgentRuns.createdAt} > coalesce((
          select max(${conversationEvents.createdAt}) from ${conversationEvents}
          where ${conversationEvents.organizationId} = ${job.organizationId}
            and ${conversationEvents.conversationId} = ${conversation.id}
            and ${conversationEvents.kind} = 'bot_resumed'), '-infinity'::timestamptz)`,
      ),
    );
  if (agent.maxReplies !== null && (replies?.count ?? 0) >= agent.maxReplies) {
    return handOff('max_replies');
  }
  // Tanpa batas pun dua bot tidak boleh saling membalas selamanya (memakan saldo Claude).
  if ((replies?.recent ?? 0) >= AI_AGENT_LIMITS.loopReplies) return handOff('loop');
  if (
    settings.dailyReplyLimit !== null &&
    (await aiRepliesLast24h(db, job.organizationId, clock())) >= settings.dailyReplyLimit
  ) {
    return handOff('daily_limit');
  }

  let apiKey: ReturnType<typeof openAiApiKey>;
  try {
    apiKey = openAiApiKey(deps.secretBox, job.organizationId, settings.apiKeyEncrypted);
  } catch {
    deps.logger.error({ organizationId: job.organizationId }, 'API key Claude tidak bisa dibuka');
    return handOff('agent_unavailable');
  }

  const history = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.organizationId, job.organizationId),
        eq(messages.conversationId, conversation.id),
        notInArray(messages.type, [...NOT_CUSTOMER_TYPES]),
        // Yang gagal terkirim tidak pernah dibaca pelanggan; jangan dianggap sudah dijawab.
        sql`${messages.status} is distinct from 'failed'`,
      ),
    )
    .orderBy(desc(messages.occurredAt), desc(messages.id))
    .limit(HISTORY_MESSAGES);
  const turns = unansweredLast(history.reverse()).map((message): AgentTurn => ({
    role: message.direction === 'inbound' ? 'customer' : 'team',
    text: textOf(message),
  }));
  const [contact] = await db
    .select({ name: contacts.name, profileName: contacts.profileName })
    .from(contacts)
    .where(
      and(eq(contacts.organizationId, job.organizationId), eq(contacts.id, conversation.contactId)),
    );
  const [organization] = await db
    .select({ timezone: organizations.timezone })
    .from(organizations)
    .where(eq(organizations.id, job.organizationId));

  const decision = await generateAgentReply(
    { apiKey, baseUrl: deps.claudeBaseUrl },
    {
      name: agent.name,
      description: agent.description,
      tone: agent.tone,
      replyLength: agent.replyLength,
      skill: agent.skill,
      documents: agent.documents,
      model: agent.model,
      speed: agent.speed,
      turns,
      customerName: autoMessageName(contact?.name ?? contact?.profileName, '') || null,
      now: clock(),
      timeZone: organization?.timezone ?? 'Asia/Jakarta',
      maxTextLength: TEXT_LIMITS[channel.type] ?? DEFAULT_TEXT_LIMIT,
    },
  ).catch((error: unknown) => claudeErrorCode(error));
  if ('code' in decision) {
    // Hanya kodenya yang diteruskan: galat SDK bisa memuat isi permintaan.
    const { code, retryable } = decision;
    deps.logger.warn({ conversationId: conversation.id, agentId: agent.id, code }, 'Claude gagal');
    if (retryable && !finalAttempt) throw new Error(`Claude: ${code}`);
    // Kunci/saldo/model bermasalah: tampil di layar AI Agent, bukan hanya di log.
    if (!retryable) {
      await db
        .update(aiSettings)
        .set({ lastTestCode: code, lastTestedAt: clock() })
        .where(eq(aiSettings.organizationId, job.organizationId));
    }
    return handOff('failed');
  }
  if (settings.lastTestCode !== 'ok') {
    // Claude menjawab lagi: tanda "Bermasalah" di layar AI Agent hilang sendiri.
    await db
      .update(aiSettings)
      .set({ lastTestCode: 'ok', lastTestedAt: clock() })
      .where(eq(aiSettings.organizationId, job.organizationId));
  }
  return commit(deps, job, agent, decision, Date.now() - startedAt);
}

export function createAiAgentQueue(options: QueueConnectionOptions): Queue {
  return new Queue(QUEUE_NAMES.aiAgent, {
    connection: options.connection,
    prefix: options.prefix ?? QUEUE_PREFIX,
  });
}

export async function scheduleAiAgent(queue: Queue): Promise<void> {
  for (const [name, every] of [
    [AI_AGENT_JOBS.tick, AI_TICK_INTERVAL_MS],
    [AI_AGENT_JOBS.claudeApp, CLAUDE_APP_TICK_INTERVAL_MS],
  ] as const) {
    await queue.upsertJobScheduler(
      name,
      { every },
      {
        name,
        data: {},
        opts: { attempts: 1, removeOnComplete: { count: 20 }, removeOnFail: { count: 50 } },
      },
    );
  }
}

export function createAiAgentWorker(
  options: QueueConnectionOptions,
  deps: AiAgentJobDeps,
  queue: Queue,
): Worker {
  return new Worker(
    QUEUE_NAMES.aiAgent,
    async (job: Job) => {
      if (job.name === AI_AGENT_JOBS.tick) {
        const due = await dueConversations(deps.db, (deps.now ?? (() => new Date()))());
        for (const payload of due) {
          await queue.add(AI_AGENT_JOBS.reply, payload, {
            // Job yang masih antre/berjalan untuk pesan yang sama tidak digandakan.
            jobId: `ai-${payload.messageId}`,
            attempts: 2,
            backoff: { type: 'fixed', delay: 3_000 },
            removeOnComplete: true,
            removeOnFail: true,
          });
        }
        return { due: due.length };
      }
      if (job.name === AI_AGENT_JOBS.claudeApp) return { fired: await fireDueClaudeApps(deps) };
      const payload = aiAgentReplyJobPayloadSchema.parse(job.data);
      return replyWithAgent(deps, payload, job.attemptsMade + 1 >= (job.opts.attempts ?? 1));
    },
    {
      connection: options.connection,
      prefix: options.prefix ?? QUEUE_PREFIX,
      concurrency: REPLY_CONCURRENCY,
    },
  );
}
