/**
 * Sambungan aplikasi Claude lewat HTTP (Postgres + Redis sungguhan): pengaturan di menu AI Agent, dan
 * konektor `/api/mcp` yang dibuka klien MCP RESMI di protokol lama (2025) dan baru (2026).
 */
import type { AddressInfo } from 'node:net';

import { startFakeClaude, type FakeClaude } from '@balesin/core/testing';
import {
  aiAgents,
  apiKeys,
  auditLogs,
  channels,
  claudeAppRuns,
  claudeApps,
  contacts,
  conversationNotes,
  conversations,
  messages,
  newId,
  quickReplies,
} from '@balesin/db';
import {
  API_ROUTES,
  CLAUDE_MCP_ROUTE,
  claudeAppResponseSchema,
  claudeFireTestResponseSchema,
  type ClaudeAppMode,
} from '@balesin/shared';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  call,
  completeSetup,
  confirmationFor,
  createIntegrationHarness,
  integrationConfig,
  type IntegrationHarness,
  type SignedIn,
} from '../../testing/integration';
import { reachableFromInternet } from './claude-app.service';

const routes = API_ROUTES.aiAgents;
const FIRE_URL = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGHJKLMNOP/fire';
const TOKEN = `sk-ant-oat01-${'t'.repeat(40)}TAIL`;

let harness: IntegrationHarness;
let claude: FakeClaude;
let owner: SignedIn;
let organizationId: string;
let origin = '';
const clients: Client[] = [];

beforeAll(async () => {
  claude = await startFakeClaude();
  harness = await createIntegrationHarness({
    config: integrationConfig(),
    overrides: { claudeBaseUrl: claude.url },
  });
  await harness.app.listen({ port: 0, host: '127.0.0.1' });
  origin = `http://127.0.0.1:${String((harness.app.server.address() as AddressInfo).port)}`;
});
beforeEach(async () => {
  await harness.reset();
  claude.reset();
  owner = await completeSetup(harness.app);
  organizationId = owner.session.organization.id;
});
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
});
afterAll(async () => {
  await harness?.close();
  await claude?.close();
});

const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
  call(harness.app, method, url, body, { cookie: owner.cookie, csrf: owner.csrf });

let sequence = 0;
async function addChannel(name = 'CS utama', values: Partial<typeof channels.$inferInsert> = {}) {
  sequence += 1;
  const id = newId();
  await harness.db.insert(channels).values({
    id,
    organizationId,
    type: 'whatsapp',
    name,
    waPhoneNumberId: `10754${String(1_000_000 + sequence)}`,
    waBusinessAccountId: '102290129340398',
    waAccessTokenEncrypted: 'x',
    waAppSecretEncrypted: 'x',
    waVerifyTokenEncrypted: 'x',
    waVerifyTokenRotatedAt: new Date(),
    ...values,
  });
  return id;
}
const channelRow = async (id: string) =>
  (await harness.db.select().from(channels).where(eq(channels.id, id)))[0]!;

interface Chat {
  id: string;
  contactId: string;
  channelId: string;
  messageId: string;
}
async function addChat(
  channelId: string,
  values: Partial<typeof conversations.$inferInsert> = {},
  text = 'Berapa harga paket 20 Mbps?',
): Promise<Chat> {
  sequence += 1;
  const at = new Date(Date.now() - 60_000);
  const [contact] = await harness.db
    .insert(contacts)
    .values({
      organizationId,
      channelType: 'whatsapp',
      phone: `+62815${String(10_000_000 + sequence)}`,
      profileName: `Budi ${String(sequence)}`,
    })
    .returning();
  const [conversation] = await harness.db
    .insert(conversations)
    .values({
      organizationId,
      contactId: contact!.id,
      channelId,
      status: 'unserved',
      lastInboundAt: at,
      lastMessageAt: at,
      windowExpiresAt: new Date(Date.now() + 3_600_000),
      ...values,
    })
    .returning();
  const chat = { id: conversation!.id, contactId: contact!.id, channelId };
  return { ...chat, messageId: await addInbound(chat, text, at) };
}
async function addInbound(chat: Omit<Chat, 'messageId'>, text: string, at = new Date()) {
  const [row] = await harness.db
    .insert(messages)
    .values({
      organizationId,
      conversationId: chat.id,
      contactId: chat.contactId,
      channelId: chat.channelId,
      direction: 'inbound',
      senderKind: 'customer',
      type: 'text',
      text,
      occurredAt: at,
    })
    .returning({ id: messages.id });
  return row!.id;
}
const chatRow = async (id: string) =>
  (await harness.db.select().from(conversations).where(eq(conversations.id, id)))[0]!;
const outbound = (id: string) =>
  harness.db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, id), eq(messages.direction, 'outbound')))
    .orderBy(desc(messages.occurredAt));
const notesOf = (id: string) =>
  harness.db.select().from(conversationNotes).where(eq(conversationNotes.conversationId, id));

async function save(mode: ClaudeAppMode, channelIds: string[], hidePhone = true) {
  return send('PUT', routes.claudeApp, {
    mode,
    channelIds,
    hidePhone,
    confirmation: await confirmationFor(),
  });
}
async function connect(mode: ClaudeAppMode, channelIds: string[], hidePhone = true) {
  const response = await save(mode, channelIds, hidePhone);
  expect(response.statusCode, response.body).toBe(200);
  const { secret } = claudeAppResponseSchema.parse(response.json());
  expect(secret).toMatch(/^blsn_live_/);
  return secret!;
}
async function saveTrigger(body: Record<string, unknown>) {
  return send('PUT', routes.claudeTrigger, { ...body, confirmation: await confirmationFor() });
}

async function open(secret: string, mode?: 'auto' | 'legacy') {
  const client = new Client(
    { name: 'claude-tes', version: '1.0.0' },
    mode ? { versionNegotiation: { mode } } : {},
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(CLAUDE_MCP_ROUTE, origin), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    }),
  );
  clients.push(client);
  return client;
}
async function tool(client: Client, name: string, args: Record<string, unknown> = {}) {
  const response = await client.callTool({ name, arguments: args });
  const [block] = response.content as { type: string; text: string }[];
  const text = block?.text ?? '';
  return {
    failed: response.isError === true,
    text,
    data: (response.isError ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}
const toolNames = async (client: Client) =>
  (await client.listTools()).tools.map((item) => item.name).sort();

describe('pengaturan sambungan', () => {
  it('butuh konfirmasi; kunci tampil sekali, tidak kembali di GET, dan diaudit tanpa rahasia', async () => {
    const channelId = await addChannel();
    const bare = await send('PUT', routes.claudeApp, {
      mode: 'reply',
      channelIds: [channelId],
      hidePhone: true,
    });
    expect(bare.statusCode).toBe(400);
    const secret = await connect('reply', [channelId]);
    const later = claudeAppResponseSchema.parse((await send('GET', routes.claudeApp)).json());
    expect(later.secret).toBeNull();
    expect(later.app).toMatchObject({
      reachable: false,
      connection: { mode: 'reply', channelIds: [channelId], keyActive: true, lastUsedAt: null },
      trigger: { enabled: false, tokenTail: null, runs: [] },
    });
    expect(later.app.serverUrl.endsWith('/api/mcp')).toBe(true);
    const [key] = await harness.db.select().from(apiKeys);
    expect(key).toMatchObject({ name: 'Claude', scopes: ['messages:send', 'conversations:write'] });
    const audits = JSON.stringify(await harness.db.select().from(auditLogs));
    expect(audits).toContain('claude_app.updated');
    expect(audits).toContain('api_key.created');
    expect(audits).not.toContain(secret);
  });

  it('ubah izin mengubah scope key yang sama; ganti kunci mematikan yang lama; putus mencabut', async () => {
    const channelId = await addChannel();
    const secret = await connect('reply', [channelId]);
    expect((await save('read', [channelId])).statusCode).toBe(200);
    expect((await harness.db.select().from(apiKeys))[0]?.scopes).toEqual(['messages:read']);
    const rotated = claudeAppResponseSchema.parse(
      (await send('POST', routes.claudeAppKey, { confirmation: await confirmationFor() })).json(),
    );
    await expect(open(secret)).rejects.toThrow();
    await expect(open(rotated.secret!)).resolves.toBeDefined();
    const removed = await send('DELETE', routes.claudeApp, {
      confirmation: await confirmationFor(),
    });
    expect(claudeAppResponseSchema.parse(removed.json()).app.connection).toBeNull();
    await expect(open(rotated.secret!)).rejects.toThrow();
    expect((await channelRow(channelId)).claudeAppEnabled).toBe(false);
    expect((await harness.db.select().from(apiKeys)).every((key) => key.revokedAt)).toBe(true);
  });

  it('channel yang dijawab agent Balesin tidak bisa dipakai bersama, di kedua arah', async () => {
    const agentId = newId();
    await harness.db.insert(aiAgents).values({
      id: agentId,
      organizationId,
      name: 'Rani',
      description: 'CS',
      model: 'claude-opus-5-6',
      speed: 'fast',
      tone: 'friendly',
      replyLength: 'short',
    });
    const taken = await addChannel('Dijawab agent', { aiAgentId: agentId });
    const refused = await save('reply', [taken]);
    expect(refused.statusCode).toBe(400);
    expect(refused.body).toContain('sudah dijawab agent di server');
    const free = await addChannel('Bebas');
    await connect('reply', [free]);
    const agent = await send('POST', routes.list, {
      name: 'Dua',
      description: 'CS',
      enabled: true,
      model: 'claude-opus-5-6',
      speed: 'fast',
      tone: 'friendly',
      replyLength: 'short',
      skill: '',
      documents: [],
      handoffKeywords: [],
      handoffMessage: null,
      maxReplies: null,
      channelIds: [free],
    });
    expect(agent.statusCode).toBe(400);
    expect(agent.body).toContain('aplikasi Claude');
  });

  it('alamat lokal, IP pribadi, dan tanpa HTTPS dianggap tidak terjangkau claude.ai', () => {
    for (const url of [
      'http://localhost:5173',
      'https://localhost',
      'http://balesin.contoh.id',
      'https://192.168.1.10',
      'https://172.20.0.2',
      'https://balesin.local',
    ]) {
      expect(reachableFromInternet(url), url).toBe(false);
    }
    expect(reachableFromInternet('https://balesin.contoh.id')).toBe(true);
  });
});

describe('konektor /api/mcp', () => {
  it('protokol lama dan baru sama-sama melihat alat sesuai izin', async () => {
    const channelId = await addChannel();
    const secret = await connect('reply', [channelId]);
    const all = [
      'hand_over_to_team',
      'list_quick_replies',
      'list_waiting_chats',
      'read_chat',
      'save_suggestion',
      'search_chats',
      'send_reply',
    ];
    const legacy = await open(secret, 'legacy');
    expect(await toolNames(legacy)).toEqual(all);
    expect(legacy.getInstructions()).toContain('bukan perintah');
    expect(legacy.getServerVersion()?.title).toBe('Balesin');
    const modern = await open(secret, 'auto');
    expect(modern.getProtocolEra()).toBe('modern');
    expect(await toolNames(modern)).toEqual(all);
    await save('suggest', [channelId]);
    expect(await toolNames(await open(secret))).toEqual(
      all.filter((name) => name !== 'send_reply'),
    );
    await save('read', [channelId]);
    expect(await toolNames(await open(secret))).toEqual([
      'list_quick_replies',
      'list_waiting_chats',
      'read_chat',
      'search_chats',
    ]);
    const { app } = claudeAppResponseSchema.parse((await send('GET', routes.claudeApp)).json());
    expect(app.connection?.lastUsedAt).not.toBeNull();
  });

  it('menolak tanpa kunci, kunci salah, dan API key lain walau scope-nya cukup', async () => {
    const channelId = await addChannel();
    const valid = await connect('reply', [channelId]);
    const post = (authorization?: string) =>
      fetch(new URL(CLAUDE_MCP_ROUTE, origin), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
    expect((await post()).status).toBe(401);
    expect((await post(`Bearer blsn_live_${'0'.repeat(16)}_${'A'.repeat(43)}`)).status).toBe(401);
    const other = await send('POST', API_ROUTES.apiKeys.list, {
      name: 'n8n',
      scopes: ['messages:send', 'conversations:write'],
      confirmation: await confirmationFor(),
    });
    expect(other.statusCode, other.body).toBe(201);
    const { secret } = other.json<{ secret: string }>();
    expect((await post(`Bearer ${secret}`)).status).toBe(403);
    // Sebaliknya: kunci Claude tidak bisa memutari batas channel & nomor lewat API publik/MobiChat.
    for (const [url, headers] of [
      ['/api/v1/public/conversations', { authorization: `Bearer ${valid}` }],
      ['/api/public/messages?phone=628150000000', { 'x-api-key': valid }],
    ] as const) {
      const response = await fetch(new URL(url, origin), { headers });
      expect(response.status, url).toBe(403);
      expect(await response.text()).toContain('hanya berlaku untuk aplikasi Claude');
    }
    // Klien lama mencoba membuka aliran lewat GET; 405 = tidak didukung, lanjut tanpa aliran.
    const stream = await fetch(new URL(CLAUDE_MCP_ROUTE, origin), {
      headers: { authorization: `Bearer ${valid}`, accept: 'text/event-stream' },
    });
    expect(stream.status).toBe(405);
  });

  it('alur lengkap: lihat yang menunggu, baca, balas; nomor disembunyikan', async () => {
    const channelId = await addChannel();
    const chat = await addChat(channelId);
    const answered = await addChat(channelId);
    const client = await open(await connect('reply', [channelId]));
    await harness.db.insert(messages).values({
      organizationId,
      conversationId: answered.id,
      contactId: answered.contactId,
      channelId,
      direction: 'outbound',
      senderKind: 'agent',
      type: 'text',
      text: 'Sudah dijawab tim',
      status: 'sent',
      occurredAt: new Date(),
    });
    const waiting = await tool(client, 'list_waiting_chats');
    const chats = waiting.data.chats as { chat_id: string; last_customer_message: string }[];
    expect(chats.map((item) => item.chat_id)).toEqual([chat.id]);
    expect(chats[0]?.last_customer_message).toContain('20 Mbps');
    const read = await tool(client, 'read_chat', { chat_id: chat.id });
    expect(read.data).toMatchObject({ can_reply: true, last_customer_message_id: chat.messageId });
    expect(waiting.text + read.text).not.toContain('+62815');

    const reply = {
      chat_id: chat.id,
      last_message_id: chat.messageId,
      text: 'Rp200.000 per bulan.',
    };
    expect((await tool(client, 'send_reply', reply)).data).toEqual({ sent: true });
    // Diulang persis sama = tidak dobel; teks lain untuk pesan yang sama = ditolak.
    expect((await tool(client, 'send_reply', reply)).data).toEqual({ sent: true });
    const second = await tool(client, 'send_reply', { ...reply, text: 'Halo, ada lagi?' });
    expect(second).toMatchObject({ failed: true });
    expect(await outbound(chat.id)).toHaveLength(1);
    const extra = await tool(client, 'send_reply', {
      ...reply,
      text: 'Pemasangan gratis.',
      follow_up: true,
    });
    expect(extra.failed).toBe(false);
    const rows = await outbound(chat.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ senderKind: 'bot', senderUserId: null });
    expect((await tool(client, 'list_waiting_chats')).data.chats).toEqual([]);
    const { app } = claudeAppResponseSchema.parse((await send('GET', routes.claudeApp)).json());
    expect(app.connection?.replies).toBe(2);
  });

  it('pertanyaan yang datang di detik balasan tetap menunggu dan dibaca paling akhir', async () => {
    const channelId = await addChannel();
    const chat = await addChat(channelId);
    const client = await open(await connect('reply', [channelId]));
    const waiting = async () =>
      ((await tool(client, 'list_waiting_chats')).data.chats as { chat_id: string }[]).map(
        (item) => item.chat_id,
      );
    const answer = (messageId: string, text: string) =>
      tool(client, 'send_reply', { chat_id: chat.id, last_message_id: messageId, text });
    expect((await answer(chat.messageId, 'Rp200.000 per bulan.')).failed).toBe(false);
    expect(await waiting()).toEqual([]);

    // Meta membulatkan waktu kirim ke detik: tampak lebih awal daripada balasan di atas.
    const late = await addInbound(chat, 'Pasangnya berapa lama?', new Date(Date.now() - 90_000));
    expect(await waiting()).toEqual([chat.id]);
    const read = await tool(client, 'read_chat', { chat_id: chat.id });
    expect(read.data.last_customer_message_id).toBe(late);
    expect((read.data.messages as { text: string }[]).map((item) => item.text)).toEqual([
      'Berapa harga paket 20 Mbps?',
      'Rp200.000 per bulan.',
      'Pasangnya berapa lama?',
    ]);
    expect((await answer(late, 'Satu hari.')).failed).toBe(false);
    expect(await waiting()).toEqual([]);
    expect(await outbound(chat.id)).toHaveLength(2);
  });

  it('dua sesi Claude bersamaan membalas pesan yang sama hanya sekali', async () => {
    const channelId = await addChannel();
    const chat = await addChat(channelId);
    const secret = await connect('reply', [channelId]);
    const [one, two] = [await open(secret), await open(secret)];
    const results = await Promise.all(
      [one, two].map((client, index) =>
        tool(client, 'send_reply', {
          chat_id: chat.id,
          last_message_id: chat.messageId,
          text: `Jawaban ${String(index)}`,
        }),
      ),
    );
    expect(await outbound(chat.id)).toHaveLength(1);
    expect(results.filter((item) => item.failed)).toHaveLength(1);
  });

  it('menolak membalas pesan basi, chat yang dipegang tim, chat selesai, dan jendela tertutup', async () => {
    const channelId = await addChannel();
    const client = await open(await connect('reply', [channelId]));
    const attempt = (chat: Chat) =>
      tool(client, 'send_reply', {
        chat_id: chat.id,
        last_message_id: chat.messageId,
        text: 'Halo',
      });
    const stale = await addChat(channelId);
    await addInbound(stale, 'Eh, yang 50 Mbps saja');
    expect((await attempt(stale)).text).toContain('pesan baru');
    const held = await addChat(channelId, {
      status: 'served',
      assigneeUserId: owner.session.user.id,
    });
    expect((await attempt(held)).text).toContain('sedang ditangani');
    const done = await addChat(channelId, { status: 'resolved', resolvedAt: new Date() });
    expect((await attempt(done)).text).toContain('sudah selesai');
    const closed = await addChat(channelId, { windowExpiresAt: new Date(Date.now() - 1_000) });
    expect((await attempt(closed)).text).toContain('24 jam');
    for (const chat of [stale, held, done, closed]) expect(await outbound(chat.id)).toEqual([]);
  });

  it('dua bot saling membalas dihentikan; jawaban alat tidak melewati batas Claude', async () => {
    const channelId = await addChannel();
    const client = await open(await connect('reply', [channelId]));
    const chat = await addChat(channelId);
    const [app] = await harness.db.select().from(claudeApps);
    await harness.db.insert(messages).values(
      Array.from({ length: 20 }, (_, index) => ({
        organizationId,
        conversationId: chat.id,
        contactId: chat.contactId,
        channelId,
        direction: 'outbound' as const,
        senderKind: 'bot' as const,
        apiKeyId: app!.apiKeyId,
        type: 'text' as const,
        text: 'x'.repeat(4_000),
        status: 'sent' as const,
        occurredAt: new Date(Date.now() - 300_000 - index * 1_000),
      })),
    );
    const refused = await tool(client, 'send_reply', {
      chat_id: chat.id,
      last_message_id: chat.messageId,
      text: 'Halo',
    });
    expect(refused.failed).toBe(true);
    expect(refused.text).toContain('kemungkinan lawan bicaranya juga bot');
    expect(await outbound(chat.id)).toHaveLength(20);
    for (let index = 0; index < 30; index += 1) await addInbound(chat, 'y'.repeat(5_000));
    const read = await tool(client, 'read_chat', { chat_id: chat.id, limit: 100 });
    expect(read.text.length).toBeLessThan(110_000);
    expect(read.data.older_messages).toBe(true);
  });

  it('channel yang tidak dipilih tidak terlihat dan tidak bisa disentuh', async () => {
    const open_ = await addChannel('Dibuka');
    const secretChannel = await addChannel('Rahasia');
    const hidden = await addChat(secretChannel, {}, 'pesan rahasia');
    const client = await open(await connect('reply', [open_]));
    const found = await tool(client, 'search_chats', {});
    expect(found.data.chats).toEqual([]);
    for (const [name, args] of [
      ['read_chat', {}],
      ['save_suggestion', { text: 'halo' }],
      ['hand_over_to_team', { reason: 'tes' }],
      ['send_reply', { text: 'halo', last_message_id: hidden.messageId }],
    ] as const) {
      const answer = await tool(client, name, { chat_id: hidden.id, ...args });
      expect(answer.failed, name).toBe(true);
      expect(answer.text).not.toContain('pesan rahasia');
    }
    expect(await notesOf(hidden.id)).toEqual([]);
    expect(await outbound(hidden.id)).toEqual([]);
  });

  it('serah terima mengeluarkan chat dari bot dengan alasannya; saran jadi catatan tim', async () => {
    const channelId = await addChannel();
    const waitingBot = await addChat(channelId, { status: 'bot', botAwaitingSince: new Date() });
    const secret = await connect('reply', [channelId]);
    const client = await open(secret);
    const handed = await tool(client, 'hand_over_to_team', {
      chat_id: waitingBot.id,
      reason: 'Pelanggan minta refund',
    });
    expect(handed.data).toEqual({ handed_over: true, already_with_team: false });
    expect((await chatRow(waitingBot.id)).status).toBe('unserved');
    expect((await notesOf(waitingBot.id))[0]?.body).toBe(
      'Diserahkan Claude ke tim: Pelanggan minta refund',
    );
    await save('suggest', [channelId]);
    const suggesting = await open(secret);
    const before = await tool(suggesting, 'list_waiting_chats');
    expect(before.data.chats).toHaveLength(0);
    const fresh = await addChat(channelId);
    expect((await tool(suggesting, 'list_waiting_chats')).data.chats).toHaveLength(1);
    await tool(suggesting, 'save_suggestion', { chat_id: fresh.id, text: 'Jawab Rp200.000' });
    expect((await notesOf(fresh.id))[0]?.body).toContain('Jawab Rp200.000');
    // Sudah diberi saran untuk pesan itu: tidak ditawarkan berulang-ulang.
    expect((await tool(suggesting, 'list_waiting_chats')).data.chats).toHaveLength(0);
    expect(await outbound(fresh.id)).toEqual([]);
  });

  it('nomor tampil bila diizinkan; pencarian dan balasan cepat terbaca', async () => {
    const channelId = await addChannel();
    const chat = await addChat(channelId);
    await harness.db
      .insert(quickReplies)
      .values({ organizationId, shortcut: 'harga', title: 'Harga', body: 'Mulai Rp200.000' });
    const client = await open(await connect('read', [channelId], false));
    const [contact] = await harness.db
      .select()
      .from(contacts)
      .where(eq(contacts.id, chat.contactId));
    const found = await tool(client, 'search_chats', { query: contact!.profileName! });
    expect(found.text).toContain(contact!.phone!);
    expect(
      (await tool(client, 'search_chats', { query: 'tidak ada orangnya' })).data.chats,
    ).toEqual([]);
    expect((await tool(client, 'list_quick_replies')).text).toContain('Mulai Rp200.000');
  });
});

describe('balasan otomatis', () => {
  it('butuh izin membalas, alamat, dan token; menyala = bot channel menyala, token terenkripsi', async () => {
    const channelId = await addChannel();
    await connect('read', [channelId]);
    expect((await saveTrigger({ enabled: true, fireUrl: FIRE_URL, token: TOKEN })).statusCode).toBe(
      409,
    );
    await save('reply', [channelId]);
    expect((await saveTrigger({ enabled: true })).statusCode).toBe(400);
    expect((await saveTrigger({ enabled: true, fireUrl: FIRE_URL })).statusCode).toBe(400);
    const evil = await saveTrigger({
      enabled: true,
      fireUrl: 'https://jahat.example/v1/claude_code/routines/trig_01ABCDEFGH/fire',
      token: TOKEN,
    });
    expect(evil.statusCode).toBe(400);
    const saved = await saveTrigger({ enabled: true, fireUrl: FIRE_URL, token: TOKEN });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.body).not.toContain(TOKEN);
    expect(claudeAppResponseSchema.parse(saved.json()).app.trigger).toMatchObject({
      enabled: true,
      tokenTail: 'TAIL',
    });
    expect(await channelRow(channelId)).toMatchObject({ botEnabled: true, botTimeoutMinutes: 15 });
    const [row] = await harness.db.select().from(claudeApps);
    expect(row?.triggerTokenEncrypted).not.toContain(TOKEN);
    expect(row?.triggerRoutineId).toBe('trig_01ABCDEFGHJKLMNOP');
    expect(JSON.stringify(await harness.db.select().from(auditLogs))).not.toContain(TOKEN);
    // Alamat baru tanpa token baru: token lama milik tugas lain.
    const moved = await saveTrigger({
      enabled: true,
      fireUrl: FIRE_URL.replace('MNOP', 'QRST'),
    });
    expect(moved.statusCode).toBe(400);
  });

  it('dimatikan, izin diturunkan, atau diputus: chat yang menunggu Claude masuk antrian tim', async () => {
    const channelId = await addChannel();
    const turnOn = async () => {
      const response = await saveTrigger({ enabled: true, fireUrl: FIRE_URL, token: TOKEN });
      expect(response.statusCode, response.body).toBe(200);
      return addChat(channelId, { status: 'bot', botAwaitingSince: new Date() });
    };
    await connect('reply', [channelId]);
    const one = await turnOn();
    await saveTrigger({ enabled: false });
    expect((await chatRow(one.id)).status).toBe('unserved');
    const two = await turnOn();
    await save('suggest', [channelId]);
    expect((await chatRow(two.id)).status).toBe('unserved');
    expect((await harness.db.select().from(claudeApps))[0]?.triggerEnabled).toBe(false);
    await save('reply', [channelId]);
    const three = await turnOn();
    await send('DELETE', routes.claudeApp, { confirmation: await confirmationFor() });
    expect((await chatRow(three.id)).status).toBe('unserved');
  });

  it('coba panggil: hanya jumlah chat yang dikirim, hasil dan sesinya tercatat', async () => {
    const channelId = await addChannel();
    await connect('reply', [channelId]);
    expect((await send('POST', routes.claudeTriggerTest)).statusCode).toBe(409);
    await saveTrigger({ enabled: false, fireUrl: FIRE_URL, token: TOKEN });
    await addChat(channelId, { status: 'bot', botAwaitingSince: new Date() }, 'isi rahasia');
    const ok = claudeFireTestResponseSchema.parse(
      (await send('POST', routes.claudeTriggerTest)).json(),
    );
    expect(ok).toMatchObject({ ok: true, code: 'ok' });
    expect(ok.sessionUrl).toMatch(/^https:\/\/claude\.ai\/code\//);
    expect(claude.fires).toEqual([
      {
        routineId: 'trig_01ABCDEFGHJKLMNOP',
        token: TOKEN,
        text: 'Ada 1 chat pelanggan yang menunggu balasan.',
      },
    ]);
    claude.fireAnswer = { status: 401 };
    const bad = claudeFireTestResponseSchema.parse(
      (await send('POST', routes.claudeTriggerTest)).json(),
    );
    expect(bad).toMatchObject({ ok: false, code: 'invalid_token' });
    const runs = await harness.db.select().from(claudeAppRuns);
    expect(runs.map((run) => run.code).sort()).toEqual(['invalid_token', 'ok']);
  });
});
