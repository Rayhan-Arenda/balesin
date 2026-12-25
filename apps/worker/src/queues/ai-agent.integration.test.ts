/**
 * Agent Claude (`queues/ai-agent.ts`) terhadap Postgres sungguhan + server Claude tiruan: balasan,
 * serah terima, batas, balapan dengan agen manusia/pesan baru, dan galat Claude.
 */
import { randomBytes } from 'node:crypto';

import { createSecretBox, sealAiApiKey, Secret } from '@balesin/core';
import { createLogCapture, startFakeClaude, type FakeClaude } from '@balesin/core/testing';
import {
  aiAgentRuns,
  aiAgents,
  aiSettings,
  channels,
  closeDb,
  contacts,
  conversationEvents,
  conversations,
  createDb,
  hasActiveBotReceiver,
  messages,
  newId,
  organizations,
  type Database,
} from '@balesin/db';
import { insertOrganization } from '@balesin/db/testing';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { dueConversations, replyWithAgent, type AiAgentJobDeps } from './ai-agent';

const KEY = `sk-ant-api03-${'w'.repeat(40)}`;
const NOW = new Date('2026-12-25T03:00:00Z');
const box = createSecretBox(new Secret(randomBytes(32)));
const logs = createLogCapture();

let db: Database;
let claude: FakeClaude;
let sent: string[] = [];
let notified: string[] = [];
let sequence = 0;

beforeAll(async () => {
  db = createDb(inject('testDatabaseUrl'), { applicationName: 'balesin-test-worker-ai' });
  claude = await startFakeClaude();
}, 30_000);
beforeEach(() => {
  claude.reset();
  sent = [];
  notified = [];
});
afterAll(async () => {
  await claude?.close();
  if (db) await closeDb(db);
}, 30_000);

const deps = (): AiAgentJobDeps => ({
  db,
  logger: logs.logger,
  secretBox: box,
  claudeBaseUrl: claude.url,
  now: () => NOW,
  enqueueSend: (job) => {
    sent.push(job.messageId);
    return Promise.resolve();
  },
  notifications: {
    enqueue: (jobs) => {
      for (const job of jobs) notified.push(job.kind);
      return Promise.resolve();
    },
  },
});

interface World {
  organizationId: string;
  agentId: string;
  channelId: string;
  contactId: string;
  /** Percakapan. */
  id: string;
}

async function world(
  agent: Partial<typeof aiAgents.$inferInsert> = {},
  dailyReplyLimit: number | null = null,
): Promise<World & { messageId: string }> {
  const organization = await insertOrganization(db, { timezone: 'Asia/Jakarta' });
  const organizationId = organization.id;
  await db.insert(aiSettings).values({
    organizationId,
    apiKeyEncrypted: sealAiApiKey(box, organizationId, KEY),
    apiKeyTail: 'wwww',
    dailyReplyLimit,
  });
  const agentId = newId();
  await db.insert(aiAgents).values({
    id: agentId,
    organizationId,
    name: 'Rani',
    description: 'CS internet rumah',
    model: 'claude-opus-5-6',
    speed: 'fast',
    tone: 'friendly',
    replyLength: 'short',
    skill: 'Paket 20 Mbps Rp200.000.',
    handoffKeywords: ['cs'],
    ...agent,
  });
  const channelId = newId();
  sequence += 1;
  await db.insert(channels).values({
    id: channelId,
    organizationId,
    type: 'whatsapp',
    name: 'CS',
    waPhoneNumberId: `9${String(Date.now())}${String(sequence)}`,
    waBusinessAccountId: '102290129340398',
    waAccessTokenEncrypted: 'x',
    waAppSecretEncrypted: 'x',
    waVerifyTokenEncrypted: 'x',
    waVerifyTokenRotatedAt: new Date(),
    botEnabled: true,
    botTimeoutMinutes: 15,
    aiAgentId: agentId,
  });
  const [contact] = await db
    .insert(contacts)
    .values({
      organizationId,
      channelType: 'whatsapp',
      phone: `+62813${String(10_000_000 + sequence * 13)}`,
      profileName: 'Budi',
    })
    .returning();
  const [conversation] = await db
    .insert(conversations)
    .values({
      organizationId,
      contactId: contact!.id,
      channelId,
      status: 'bot',
      botAwaitingSince: new Date(NOW.getTime() - 10_000),
      lastInboundAt: new Date(NOW.getTime() - 10_000),
      lastMessageAt: new Date(NOW.getTime() - 10_000),
      windowExpiresAt: new Date(NOW.getTime() + 60 * 60_000),
      unreadCount: 1,
    })
    .returning();
  const w = { organizationId, agentId, channelId, contactId: contact!.id, id: conversation!.id };
  return { ...w, messageId: await inbound(w, 'Berapa harga paket?', 10) };
}

async function inbound(
  w: World,
  text: string | null,
  secondsAgo: number,
  type: 'text' | 'image' = 'text',
) {
  const [row] = await db
    .insert(messages)
    .values({
      organizationId: w.organizationId,
      conversationId: w.id,
      contactId: w.contactId,
      channelId: w.channelId,
      direction: 'inbound',
      senderKind: 'customer',
      type,
      text,
      occurredAt: new Date(NOW.getTime() - secondsAgo * 1_000),
    })
    .returning({ id: messages.id });
  return row!.id;
}

const job = (w: World & { messageId: string }) => ({
  organizationId: w.organizationId,
  conversationId: w.id,
  messageId: w.messageId,
});
const conversationOf = async (w: World) =>
  (await db.select().from(conversations).where(eq(conversations.id, w.id)))[0]!;
const lastOutbound = async (w: World) =>
  (
    await db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, w.id), eq(messages.direction, 'outbound')))
      .orderBy(desc(messages.createdAt))
  )[0];
const runsOf = (w: World) =>
  db.select().from(aiAgentRuns).where(eq(aiAgentRuns.conversationId, w.id));

async function expectHandoff(w: World & { messageId: string }, reason: string) {
  expect(await replyWithAgent(deps(), job(w), true)).toBe('handoff');
  expect(await conversationOf(w)).toMatchObject({ status: 'unserved', botAwaitingSince: null });
  expect((await runsOf(w)).at(-1)).toMatchObject({ outcome: 'handoff', reason });
  expect(notified).toEqual(['queued']);
}

describe('balasan', () => {
  it('membalas, mengantrekan kirim, dan tidak menjawab pesan yang sama dua kali', async () => {
    const w = await world();
    expect(await dueConversations(db, NOW)).toContainEqual(job(w));
    claude.answer = () => ({ action: 'reply', message: 'Rp200.000 per bulan.' });
    expect(await replyWithAgent(deps(), job(w), false)).toBe('replied');
    const message = (await lastOutbound(w))!;
    expect(message).toMatchObject({
      text: 'Rp200.000 per bulan.',
      senderKind: 'bot',
      status: 'pending',
      aiAgentId: w.agentId,
    });
    expect(sent).toEqual([message.id]);
    expect(await conversationOf(w)).toMatchObject({
      status: 'bot',
      botAwaitingSince: null,
      unreadCount: 0,
    });
    expect(await runsOf(w)).toMatchObject([
      { outcome: 'replied', replyMessageId: message.id, inputTokens: 100, cachedTokens: 80 },
    ]);
    expect(await dueConversations(db, NOW)).not.toContainEqual(job(w));
    expect(await replyWithAgent(deps(), job(w), false)).toBe('stale');
    expect(claude.requests).toHaveLength(1);
    // Nomor telepon tidak pernah ikut, log tanpa isi pesan & kunci.
    expect(JSON.stringify(claude.requests[0]!.body)).not.toContain('62813');
    expect(logs.text()).not.toContain('Rp200.000');
    expect(logs.text()).not.toContain(KEY);
  });

  it('pertanyaan yang datang sesudah balasan dijawab, walau cap waktunya lebih awal', async () => {
    const w = await world();
    claude.answer = ({ body }) => {
      const last = body.messages.filter((message) => message.role === 'user').at(-1)?.content ?? '';
      return { action: 'reply', message: `jawaban: ${last}` };
    };
    const answers: (string | null | undefined)[] = [];
    // 0 = detik yang sama dengan balasan; 30 = webhook terlambat, lebih awal dari pesan pertama.
    let messageId = w.messageId;
    for (const secondsAgo of [null, 0, 30]) {
      if (secondsAgo !== null) {
        messageId = await inbound(w, `tanya ${String(secondsAgo)}`, secondsAgo + 0.5);
        await db
          .update(conversations)
          .set({ botAwaitingSince: new Date(NOW.getTime() - 5_000) })
          .where(eq(conversations.id, w.id));
      }
      expect(await dueConversations(db, NOW)).toContainEqual(job({ ...w, messageId }));
      expect(await replyWithAgent(deps(), job({ ...w, messageId }), false)).toBe('replied');
      answers.push((await lastOutbound(w))?.text);
      expect(await dueConversations(db, NOW)).not.toContainEqual(job({ ...w, messageId }));
    }
    expect(answers).toEqual([
      'jawaban: Berapa harga paket?',
      'jawaban: tanya 0',
      'jawaban: tanya 30',
    ]);
    expect(claude.requests).toHaveLength(3);
  });

  it('dikembalikan ke bot setelah diserahkan: pesan yang sama dijawab sekali, tidak berputar', async () => {
    const w = await world();
    const resume = () =>
      db
        .update(conversations)
        .set({ status: 'bot', botAwaitingSince: new Date(NOW.getTime() - 5_000) })
        .where(eq(conversations.id, w.id));
    claude.answer = () => ({ status: 401, type: 'authentication_error' });
    await expectHandoff(w, 'failed');
    expect(await lastOutbound(w)).toBeUndefined();

    await resume();
    claude.answer = () => ({ action: 'reply', message: 'Rp200.000 per bulan.' });
    expect(await replyWithAgent(deps(), job(w), true)).toBe('replied');
    const reply = (await lastOutbound(w))!;
    expect(reply.text).toBe('Rp200.000 per bulan.');
    expect(await conversationOf(w)).toMatchObject({ status: 'bot', botAwaitingSince: null });
    expect(await runsOf(w)).toMatchObject([
      { outcome: 'replied', reason: null, replyMessageId: reply.id },
    ]);

    // Sudah dibalas lalu dikembalikan lagi: ke tim, tanpa memanggil Claude.
    const calls = claude.requests.length;
    await resume();
    expect(await replyWithAgent(deps(), job(w), true)).toBe('handoff');
    expect(await conversationOf(w)).toMatchObject({ status: 'unserved', botAwaitingSince: null });
    expect(claude.requests).toHaveLength(calls);
    expect(await runsOf(w)).toMatchObject([{ outcome: 'replied', replyMessageId: reply.id }]);
  });

  it('menunggu pelanggan selesai mengetik, tetapi tidak lebih dari 20 detik', async () => {
    const w = await world();
    const recent = new Date(NOW.getTime() - 1_000);
    const set = (botAwaitingSince: Date) =>
      db
        .update(conversations)
        .set({ lastInboundAt: recent, botAwaitingSince })
        .where(eq(conversations.id, w.id));
    await set(recent);
    expect(await dueConversations(db, NOW)).not.toContainEqual(job(w));
    await set(new Date(NOW.getTime() - 21_000));
    expect(await dueConversations(db, NOW)).toContainEqual(job(w));
  });

  it('agen mengambil chat / pesan baru datang saat Claude menjawab → balasan dibuang', async () => {
    for (const change of ['claimed', 'message'] as const) {
      const w = await world();
      const real = deps();
      // `now` dipanggil tepat sebelum menyimpan; ubah keadaan di sela itu lewat server tiruan.
      let changed: Promise<unknown> = Promise.resolve();
      claude.answer = () => {
        changed =
          change === 'claimed'
            ? db
                .update(conversations)
                .set({ status: 'unserved', botAwaitingSince: null })
                .where(eq(conversations.id, w.id))
                .execute()
            : inbound(w, 'Yang 50 Mbps?', 0);
        return { action: 'reply', message: 'Basi' };
      };
      const slow: AiAgentJobDeps = { ...real, db };
      const transaction = db.transaction.bind(db);
      slow.db = new Proxy(db, {
        get: (target, key) =>
          key === 'transaction'
            ? async (...args: Parameters<typeof transaction>) => {
                await changed;
                return transaction(...args);
              }
            : (Reflect.get(target, key) as unknown),
      });
      expect(await replyWithAgent(slow, job(w), false)).toBe('stale');
      expect(await lastOutbound(w)).toBeUndefined();
      expect(await runsOf(w)).toEqual([]);
    }
  });
});

describe('serah terima ke tim', () => {
  it('keputusan Claude: pesan penutup terkirim, chat masuk antrian', async () => {
    const w = await world();
    claude.answer = () => ({
      action: 'handoff',
      message: 'Tim lanjutkan.',
      reason: 'needs_action',
    });
    await expectHandoff(w, 'needs_action');
    expect((await lastOutbound(w))?.text).toBe('Tim lanjutkan.');
    const events = await db
      .select({ kind: conversationEvents.kind })
      .from(conversationEvents)
      .where(eq(conversationEvents.conversationId, w.id));
    expect(events).toEqual([{ kind: 'handoff' }]);
  });

  it('kata kunci & gambar tanpa teks: tanpa memanggil Claude, pesan agent dipakai', async () => {
    const w = await world({ handoffMessage: 'Sebentar ya.' });
    await expectHandoff({ ...w, messageId: await inbound(w, 'mau ke CS', 1) }, 'keyword');
    expect((await lastOutbound(w))?.text).toBe('Sebentar ya.');
    notified = [];
    const image = await world();
    await expectHandoff(
      { ...image, messageId: await inbound(image, null, 1, 'image') },
      'unsupported_message',
    );
    expect(claude.requests).toHaveLength(0);
  });

  it('batas balasan per chat (mulai lagi setelah dikembalikan ke bot) dan batas harian', async () => {
    const run = (w: World, inboundMessageId: string, createdAt: Date) =>
      db.insert(aiAgentRuns).values({
        organizationId: w.organizationId,
        agentId: w.agentId,
        conversationId: w.id,
        inboundMessageId,
        outcome: 'replied',
        model: 'claude-opus-5-6',
        createdAt,
      });
    const limited = await world({ maxReplies: 1 });
    await run(limited, newId(), new Date(NOW.getTime() - 60_000));
    const back = await world({ maxReplies: 1 });
    await run(back, newId(), new Date(NOW.getTime() - 60_000));
    await db.insert(conversationEvents).values({
      organizationId: back.organizationId,
      conversationId: back.id,
      kind: 'bot_resumed',
      createdAt: new Date(NOW.getTime() - 30_000),
    });
    await expectHandoff(limited, 'max_replies');
    notified = [];
    expect(await replyWithAgent(deps(), job(back), true)).toBe('replied');
    const daily = await world({}, 1);
    await run(daily, newId(), new Date(NOW.getTime() - 60_000));
    await expectHandoff(daily, 'daily_limit');
  });

  it('bawaan tanpa batas; hanya balasan beruntun (dua bot saling membalas) yang dihentikan', async () => {
    const runs = (w: World, count: number, secondsApart: number) =>
      db.insert(aiAgentRuns).values(
        Array.from({ length: count }, (_, index) => ({
          organizationId: w.organizationId,
          agentId: w.agentId,
          conversationId: w.id,
          inboundMessageId: newId(),
          outcome: 'replied' as const,
          model: 'claude-opus-5-6' as const,
          createdAt: new Date(NOW.getTime() - (index + 1) * secondsApart * 1_000),
        })),
      );
    // 600 balasan dalam sehari, jarang-jarang: tetap dijawab.
    const busy = await world();
    await runs(busy, 600, 120);
    expect(await replyWithAgent(deps(), job(busy), true)).toBe('replied');
    const loop = await world();
    await runs(loop, 20, 20);
    await expectHandoff(loop, 'loop');
  });

  it('jendela 24 jam tertutup / pengiriman dijeda → tim, tanpa pesan yang pasti gagal', async () => {
    const closed = await world();
    await db
      .update(conversations)
      .set({ windowExpiresAt: new Date(NOW.getTime() - 1) })
      .where(eq(conversations.id, closed.id));
    await expectHandoff(closed, 'agent_unavailable');
    expect(await lastOutbound(closed)).toBeUndefined();
    notified = [];
    const paused = await world();
    await db
      .update(organizations)
      .set({ sendingPausedAt: NOW })
      .where(eq(organizations.id, paused.organizationId));
    await expectHandoff(paused, 'agent_unavailable');
    expect(sent).toEqual([]);
  });

  it('Claude galat: sementara diulang dulu, percobaan terakhir ke tim; kunci ditolak tampil di menu', async () => {
    const w = await world();
    claude.answer = () => ({ status: 529 });
    await expect(replyWithAgent(deps(), job(w), false)).rejects.toThrow('Claude: unreachable');
    expect((await conversationOf(w)).status).toBe('bot');
    await expectHandoff(w, 'failed');
    notified = [];
    const rejected = await world();
    claude.answer = () => ({ status: 401 });
    await expectHandoff(rejected, 'failed');
    const [settings] = await db
      .select()
      .from(aiSettings)
      .where(eq(aiSettings.organizationId, rejected.organizationId));
    expect(settings?.lastTestCode).toBe('invalid_key');
    expect(logs.text()).not.toContain('galat tiruan rahasia');
  });

  it('riwayat memuat pesan pelanggan tanpa balasan yang gagal terkirim; status koneksi pulih sendiri', async () => {
    const w = await world();
    await db.insert(messages).values(
      (['sent', 'failed'] as const).map((status) => ({
        organizationId: w.organizationId,
        conversationId: w.id,
        contactId: w.contactId,
        channelId: w.channelId,
        direction: 'outbound' as const,
        senderKind: 'bot' as const,
        type: 'text' as const,
        text: `balasan ${status}`,
        status,
        occurredAt: new Date(NOW.getTime() - 60_000),
      })),
    );
    await db
      .update(aiSettings)
      .set({ lastTestCode: 'no_credit' })
      .where(eq(aiSettings.organizationId, w.organizationId));
    expect(await replyWithAgent(deps(), job(w), true)).toBe('replied');
    const prompt = JSON.stringify(claude.requests.at(-1)?.body.messages);
    expect(prompt).toContain('Berapa harga paket?');
    expect(prompt).toContain('balasan sent');
    expect(prompt).not.toContain('balasan failed');
    const [settings] = await db
      .select()
      .from(aiSettings)
      .where(eq(aiSettings.organizationId, w.organizationId));
    expect(settings?.lastTestCode).toBe('ok');
  });

  it('agent dimatikan → bukan penerima bot lagi dan chat ke tim', async () => {
    const w = await world();
    const receiver = () =>
      hasActiveBotReceiver(db, {
        organizationId: w.organizationId,
        channelId: w.channelId,
        channelType: 'whatsapp',
        at: NOW,
      });
    expect(await receiver()).toBe(true);
    await db.update(aiAgents).set({ enabled: false }).where(eq(aiAgents.id, w.agentId));
    expect(await receiver()).toBe(false);
    await expectHandoff(w, 'agent_unavailable');
    expect(claude.requests).toHaveLength(0);
  });
});
