/**
 * Menu AI Agent lewat HTTP (Postgres + Redis sungguhan, server Claude tiruan): koneksi, agent,
 * pemasangan channel, uji coba, dan penyaluran webhook bot eksternal.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createSecretBox, Secret } from '@balesin/core';
import { createLogCapture, startFakeClaude, type FakeClaude } from '@balesin/core/testing';
import {
  aiAgents,
  aiSettings,
  auditLogs,
  channels,
  contacts,
  conversations,
  messages,
  newId,
  recordOutgoingEvent,
} from '@balesin/db';
import {
  API_ROUTES,
  aiAgentListResponseSchema,
  aiAgentResponseSchema,
  aiConnectionTestResponseSchema,
  aiSettingsResponseSchema,
  apiPath,
  testAiAgentResponseSchema,
  type AiAgentInput,
} from '@balesin/shared';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { processWebhooksOutTick } from '../../../../worker/src/queues/webhooks-out';
import {
  TEST_MASTER_KEY,
  call,
  completeSetup,
  confirmationFor,
  createIntegrationHarness,
  integrationConfig,
  type IntegrationHarness,
  type SignedIn,
} from '../../testing/integration';

const KEY = `sk-ant-api03-${'a'.repeat(36)}WXYZ`;
const routes = API_ROUTES.aiAgents;
const received: string[] = [];
const receiver = createServer((request, response) => {
  received.push(request.url ?? '');
  request.resume();
  response.writeHead(200).end('ok');
});

let harness: IntegrationHarness;
let claude: FakeClaude;
let owner: SignedIn;
let organizationId: string;
let origin = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${String((receiver.address() as AddressInfo).port)}`;
  claude = await startFakeClaude();
  harness = await createIntegrationHarness({
    config: integrationConfig(),
    overrides: { webhookAllowLoopback: true, claudeBaseUrl: claude.url },
  });
});
beforeEach(async () => {
  await harness.reset();
  claude.reset();
  received.length = 0;
  owner = await completeSetup(harness.app);
  organizationId = owner.session.organization.id;
});
afterAll(async () => {
  await harness?.close();
  await claude?.close();
  await new Promise((resolve) => receiver.close(resolve));
});

const send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown) =>
  call(harness.app, method, url, body, { cookie: owner.cookie, csrf: owner.csrf });

async function connect(apiKey: string | undefined = KEY, dailyReplyLimit = 100) {
  return send('PUT', routes.settings, {
    ...(apiKey ? { apiKey } : {}),
    dailyReplyLimit,
    confirmation: await confirmationFor(),
  });
}

function agentInput(overrides: Partial<AiAgentInput> = {}): AiAgentInput {
  return {
    name: 'Rani',
    description: 'CS internet rumah',
    enabled: true,
    model: 'claude-opus-5-6',
    speed: 'fast',
    tone: 'friendly',
    replyLength: 'short',
    skill: 'Paket 20 Mbps Rp200.000.',
    documents: [{ title: 'gangguan.md', content: 'Nyalakan ulang modem.' }],
    handoffKeywords: ['cs'],
    handoffMessage: null,
    maxReplies: 20,
    channelIds: [],
    ...overrides,
  };
}

async function createAgent(overrides: Partial<AiAgentInput> = {}) {
  const response = await send('POST', routes.list, agentInput(overrides));
  expect(response.statusCode, response.body).toBe(201);
  return aiAgentResponseSchema.parse(response.json()).agent;
}
const agentUrl = (agentId: string) => apiPath(routes.agent, { agentId });

let sequence = 0;
async function addChannel(name = 'CS utama') {
  sequence += 1;
  const id = newId();
  await harness.db.insert(channels).values({
    id,
    organizationId,
    type: 'whatsapp',
    name,
    waPhoneNumberId: `10654${String(1_000_000 + sequence)}`,
    waBusinessAccountId: '102290129340398',
    waAccessTokenEncrypted: 'x',
    waAppSecretEncrypted: 'x',
    waVerifyTokenEncrypted: 'x',
    waVerifyTokenRotatedAt: new Date(),
  });
  return id;
}
const channelRow = async (id: string) =>
  (await harness.db.select().from(channels).where(eq(channels.id, id)))[0]!;

async function botConversation(channelId: string) {
  sequence += 1;
  const [contact] = await harness.db
    .insert(contacts)
    .values({
      organizationId,
      channelType: 'whatsapp',
      phone: `+62814${String(10_000_000 + sequence)}`,
    })
    .returning();
  const [conversation] = await harness.db
    .insert(conversations)
    .values({
      organizationId,
      contactId: contact!.id,
      channelId,
      status: 'bot',
      botAwaitingSince: new Date(),
      lastInboundAt: new Date(),
      lastMessageAt: new Date(),
    })
    .returning();
  return conversation!;
}
const statusOf = async (id: string) =>
  (await harness.db.select().from(conversations).where(eq(conversations.id, id)))[0]?.status;

describe('koneksi Claude', () => {
  it('kunci diperiksa, disimpan terenkripsi, dan tidak pernah dikirim balik', async () => {
    claude.validKeys.add(KEY);
    const response = await connect();
    expect(response.statusCode, response.body).toBe(200);
    expect(aiSettingsResponseSchema.parse(response.json()).settings).toMatchObject({
      connected: true,
      apiKeyTail: 'WXYZ',
      lastTestCode: 'ok',
      repliesLast24h: 0,
    });
    expect(response.body).not.toContain(KEY);
    const [row] = await harness.db.select().from(aiSettings);
    expect(row?.apiKeyEncrypted).not.toContain(KEY);
    expect(JSON.stringify(await harness.db.select().from(auditLogs))).not.toContain(KEY);

    // Tanpa kunci baru = kunci lama tetap; kunci salah tidak menggantikan kunci yang jalan.
    expect((await connect('', 7)).statusCode).toBe(200);
    const wrong = await connect(`sk-ant-api03-${'z'.repeat(40)}`);
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ error: { details: [{ field: 'apiKey' }] } });
    const test = await send('POST', routes.settingsTest);
    expect(aiConnectionTestResponseSchema.parse(test.json())).toMatchObject({ ok: true });
  });

  it('wajib konfirmasi identitas; diputus = kunci hilang dan chat bot ke tim', async () => {
    const bare = await send('PUT', routes.settings, { apiKey: KEY, dailyReplyLimit: 5 });
    expect(bare.statusCode).toBeGreaterThanOrEqual(400);
    expect(await harness.db.select().from(aiSettings)).toEqual([]);
    await connect();
    const channelId = await addChannel();
    await createAgent({ channelIds: [channelId] });
    const conversation = await botConversation(channelId);
    const removed = await send('DELETE', routes.settings, {
      confirmation: await confirmationFor(),
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(await harness.db.select().from(aiSettings)).toEqual([]);
    expect(await statusOf(conversation.id)).toBe('unserved');
    expect((await send('POST', routes.settingsTest)).statusCode).toBe(409);
  });
});

describe('agent', () => {
  it('buat, pasang ke channel (bot menyala + batas waktu), daftar, ubah, hapus', async () => {
    const channelId = await addChannel();
    const agent = await createAgent({ channelIds: [channelId] });
    expect(await channelRow(channelId)).toMatchObject({
      aiAgentId: agent.id,
      botEnabled: true,
      botTimeoutMinutes: 15,
    });
    const list = aiAgentListResponseSchema.parse((await send('GET', routes.list)).json());
    expect(list.agents).toMatchObject([
      { id: agent.id, channels: [{ id: channelId }], stats: { replies: 0, handoffs: 0 } },
    ]);
    expect(list.channels).toMatchObject([{ id: channelId, agentId: agent.id, botEnabled: true }]);

    const conversation = await botConversation(channelId);
    const off = await send(
      'PUT',
      agentUrl(agent.id),
      agentInput({ enabled: false, channelIds: [channelId] }),
    );
    expect(off.statusCode, off.body).toBe(200);
    expect(await statusOf(conversation.id)).toBe('unserved');

    expect((await send('DELETE', agentUrl(agent.id))).statusCode).toBe(200);
    expect((await channelRow(channelId)).aiAgentId).toBeNull();
    expect((await send('GET', agentUrl(agent.id))).statusCode).toBe(404);
    const [row] = await harness.db.select().from(aiAgents).where(eq(aiAgents.id, agent.id));
    expect(row).toMatchObject({ skill: '', documents: [], enabled: false });
    const audit = JSON.stringify(await harness.db.select().from(auditLogs));
    expect(audit).toContain('ai_agent.deleted');
    expect(audit).not.toContain('Rp200.000');
  });

  it('menolak nama kembar, channel milik agent lain, channel asing, dan ID salah', async () => {
    const channelId = await addChannel();
    await createAgent({ channelIds: [channelId] });
    const same = await send('POST', routes.list, agentInput({ name: 'rani' }));
    expect(same.json()).toMatchObject({ error: { details: [{ field: 'name' }] } });
    for (const id of [channelId, newId()]) {
      const response = await send(
        'POST',
        routes.list,
        agentInput({ name: 'Dua', channelIds: [id] }),
      );
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { details: [{ field: 'channelIds' }] } });
    }
    expect((await send('GET', agentUrl('bukan-uuid'))).statusCode).toBe(404);
    expect((await send('PUT', agentUrl(newId()), agentInput())).statusCode).toBe(404);
  });
});

describe('uji coba', () => {
  const run = (text: string) =>
    send('POST', routes.test, {
      agent: agentInput(),
      messages: [{ role: 'customer', text }],
    });

  it('memakai isi formulir tanpa menyimpan apa pun', async () => {
    expect((await run('Halo')).statusCode).toBe(409);
    await connect();
    claude.answer = () => ({ action: 'reply', message: 'Rp200.000.' });
    const reply = await run('Berapa harga paket?');
    expect(testAiAgentResponseSchema.parse(reply.json())).toMatchObject({
      action: 'reply',
      text: 'Rp200.000.',
    });
    expect(claude.requests[0]?.body.system[0]?.text).toContain('Paket 20 Mbps');
    expect(testAiAgentResponseSchema.parse((await run('mau ke cs')).json())).toMatchObject({
      action: 'handoff',
      reason: 'keyword',
    });
    expect(claude.requests).toHaveLength(1);
    expect(await harness.db.select().from(aiAgents)).toEqual([]);
    expect(await harness.db.select().from(messages)).toEqual([]);
  });

  it('galat Claude → pesan yang bisa ditindaklanjuti, tanpa isi galat asli', async () => {
    await connect();
    claude.answer = () => ({ status: 402 });
    const response = await run('Halo');
    expect(response.statusCode).toBe(503);
    expect(response.body).toContain('Saldo Claude Console');
    expect(response.body).not.toContain('galat tiruan rahasia');
  });
});

it('channel yang dijawab Claude tidak dikirim ke bot eksternal (tanpa balasan ganda)', async () => {
  await connect();
  const add = async (path: string, extra: Record<string, unknown>) => {
    const response = await send('POST', API_ROUTES.outgoingWebhooks.list, {
      url: `${origin}/${path}`,
      events: ['message.received'],
      confirmation: await confirmationFor(),
      ...extra,
    });
    expect(response.statusCode, response.body).toBe(201);
  };
  await add('bot', { botOnly: true });
  await add('catatan', {});
  const deliver = async (channelId: string) => {
    received.length = 0;
    const conversation = await botConversation(channelId);
    const [message] = await harness.db
      .insert(messages)
      .values({
        organizationId,
        conversationId: conversation.id,
        contactId: conversation.contactId,
        channelId,
        direction: 'inbound',
        senderKind: 'customer',
        type: 'text',
        text: 'Halo',
        occurredAt: new Date(),
      })
      .returning();
    await recordOutgoingEvent(harness.db, {
      organizationId,
      type: 'message.received',
      conversationId: conversation.id,
      messageId: message!.id,
      contactId: conversation.contactId,
    });
    const options = {
      db: harness.db,
      logger: createLogCapture('silent').logger,
      secretBox: createSecretBox(new Secret(TEST_MASTER_KEY)),
      appUrl: integrationConfig().appUrl,
      allowLoopback: true,
      timeoutMs: 2_000,
    };
    await processWebhooksOutTick(options);
    await processWebhooksOutTick(options);
    return [...received].sort();
  };
  const served = await addChannel('Dijawab Claude');
  const other = await addChannel('Dijawab n8n');
  await createAgent({ channelIds: [served] });
  expect(await deliver(served)).toEqual(['/catatan']);
  expect(await deliver(other)).toEqual(['/bot', '/catatan']);
  const list = aiAgentListResponseSchema.parse((await send('GET', routes.list)).json());
  expect(list.externalBots).toHaveLength(2);
});
