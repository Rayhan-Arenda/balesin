/**
 * Panggilan otomatis aplikasi Claude (`queues/claude-app.ts`) terhadap Postgres sungguhan + server
 * Claude tiruan: kapan dipanggil, laju, dan apa yang terjadi saat Claude menolak.
 */
import { randomBytes } from 'node:crypto';

import { createSecretBox, sealClaudeTriggerToken, Secret } from '@balesin/core';
import { createLogCapture, startFakeClaude, type FakeClaude } from '@balesin/core/testing';
import {
  apiKeys,
  channels,
  claudeAppRuns,
  claudeApps,
  closeDb,
  contacts,
  conversationEvents,
  conversations,
  createDb,
  hasActiveBotReceiver,
  newId,
  type Database,
} from '@balesin/db';
import { insertOrganization } from '@balesin/db/testing';
import { desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { fireDueClaudeApps, type ClaudeAppJobDeps } from './claude-app';

const TOKEN = `sk-ant-oat01-${'k'.repeat(40)}`;
const START = new Date('2026-12-25T03:00:00Z');
const box = createSecretBox(new Secret(randomBytes(32)));
const logs = createLogCapture();

let db: Database;
let claude: FakeClaude;
let now = START;
let notified: string[] = [];
let sequence = 0;

beforeAll(async () => {
  db = createDb(inject('testDatabaseUrl'), { applicationName: 'balesin-test-worker-claude-app' });
  claude = await startFakeClaude();
}, 30_000);
beforeEach(async () => {
  claude.reset();
  notified = [];
  now = START;
  // Setiap tes memeriksa SEMUA organisasi: sambungan tes sebelumnya tidak boleh ikut memanggil.
  await db.update(claudeApps).set({ triggerEnabled: false });
});
afterAll(async () => {
  await claude?.close();
  if (db) await closeDb(db);
}, 30_000);

const deps = (): ClaudeAppJobDeps => ({
  db,
  logger: logs.logger,
  secretBox: box,
  claudeBaseUrl: claude.url,
  now: () => now,
  notifications: {
    enqueue: (jobs) => {
      for (const job of jobs) notified.push(job.kind);
      return Promise.resolve();
    },
  },
});
const later = (seconds: number) => {
  now = new Date(now.getTime() + seconds * 1_000);
};

async function world(values: Partial<typeof claudeApps.$inferInsert> = {}) {
  const { id: organizationId } = await insertOrganization(db, { timezone: 'Asia/Jakarta' });
  const apiKeyId = newId();
  await db.insert(apiKeys).values({
    id: apiKeyId,
    organizationId,
    name: 'Claude',
    lookupKey: randomBytes(8).toString('hex'),
    secretHash: randomBytes(32).toString('hex'),
    scopes: ['messages:send', 'conversations:write'],
  });
  await db.insert(claudeApps).values({
    organizationId,
    apiKeyId,
    mode: 'reply',
    triggerEnabled: true,
    triggerRoutineId: 'trig_01ABCDEFGH',
    triggerTokenEncrypted: sealClaudeTriggerToken(box, organizationId, TOKEN),
    triggerTokenTail: 'kkkk',
    ...values,
  });
  return { organizationId, apiKeyId, channelId: await addChannel(organizationId, true) };
}
type World = Awaited<ReturnType<typeof world>>;

async function addChannel(organizationId: string, claudeAppEnabled: boolean) {
  sequence += 1;
  const id = newId();
  await db.insert(channels).values({
    id,
    organizationId,
    type: 'whatsapp',
    name: `CS ${String(sequence)}`,
    waPhoneNumberId: `8${String(Date.now())}${String(sequence)}`,
    waBusinessAccountId: '102290129340398',
    waAccessTokenEncrypted: 'x',
    waAppSecretEncrypted: 'x',
    waVerifyTokenEncrypted: 'x',
    waVerifyTokenRotatedAt: new Date(),
    botEnabled: true,
    botTimeoutMinutes: 15,
    claudeAppEnabled,
  });
  return id;
}

async function addChat(w: World, secondsAgo = 10, channelId = w.channelId) {
  sequence += 1;
  const at = new Date(now.getTime() - secondsAgo * 1_000);
  const [contact] = await db
    .insert(contacts)
    .values({
      organizationId: w.organizationId,
      channelType: 'whatsapp',
      phone: `+62816${String(10_000_000 + sequence)}`,
      profileName: 'Budi',
    })
    .returning();
  const [row] = await db
    .insert(conversations)
    .values({
      organizationId: w.organizationId,
      contactId: contact!.id,
      channelId,
      status: 'bot',
      botAwaitingSince: at,
      lastInboundAt: at,
      lastMessageAt: at,
    })
    .returning();
  return row!.id;
}
const appOf = async (w: World) =>
  (await db.select().from(claudeApps).where(eq(claudeApps.organizationId, w.organizationId)))[0]!;
const runsOf = (w: World) =>
  db
    .select()
    .from(claudeAppRuns)
    .where(eq(claudeAppRuns.organizationId, w.organizationId))
    .orderBy(desc(claudeAppRuns.createdAt));
const chatOf = async (id: string) =>
  (await db.select().from(conversations).where(eq(conversations.id, id)))[0]!;

describe('kapan Claude dipanggil', () => {
  it('sekali untuk semua chat yang menunggu, tanpa isi chat; diulang bila ada chat baru', async () => {
    const w = await world();
    expect(await fireDueClaudeApps(deps())).toBe(0);
    await addChat(w);
    await addChat(w);
    // Channel yang tidak dibuka untuk Claude tidak dihitung.
    await addChat(w, 10, await addChannel(w.organizationId, false));
    expect(await fireDueClaudeApps(deps())).toBe(1);
    expect(claude.fires).toEqual([
      {
        routineId: 'trig_01ABCDEFGH',
        token: TOKEN,
        text: 'Ada 2 chat pelanggan yang menunggu balasan.',
      },
    ]);
    expect((await runsOf(w))[0]).toMatchObject({ kind: 'auto', waiting: 2, code: 'ok' });
    // Masih dikerjakan sesi yang tadi.
    later(30);
    expect(await fireDueClaudeApps(deps())).toBe(0);
    await addChat(w);
    expect(await fireDueClaudeApps(deps())).toBe(1);
    // Belum juga dibalas setelah beberapa menit: dipanggil lagi.
    later(241);
    expect(await fireDueClaudeApps(deps())).toBe(1);
    expect(JSON.stringify(logs.lines)).not.toContain(TOKEN);
  });

  it('menunggu pelanggan selesai mengetik dan tidak memanggil terlalu rapat', async () => {
    const w = await world();
    await addChat(w, 2);
    expect(await fireDueClaudeApps(deps())).toBe(0);
    later(5);
    expect(await fireDueClaudeApps(deps())).toBe(1);
    later(8);
    await addChat(w, 7);
    expect(await fireDueClaudeApps(deps())).toBe(0);
    later(8);
    expect(await fireDueClaudeApps(deps())).toBe(1);
  });

  it('paling banyak 29 panggilan per jam', async () => {
    const w = await world();
    await db.insert(claudeAppRuns).values(
      Array.from({ length: 29 }, (_, index) => ({
        organizationId: w.organizationId,
        kind: 'auto' as const,
        code: 'ok' as const,
        createdAt: new Date(now.getTime() - (index + 10) * 60_000),
      })),
    );
    await addChat(w);
    expect(await fireDueClaudeApps(deps())).toBe(0);
    later(25 * 60);
    expect(await fireDueClaudeApps(deps())).toBe(1);
  });

  it('dua worker bersamaan memanggil sekali; key dicabut = tidak memanggil', async () => {
    const w = await world();
    await addChat(w);
    const fired = await Promise.all([fireDueClaudeApps(deps()), fireDueClaudeApps(deps())]);
    expect(fired[0] + fired[1]).toBe(1);
    const revoked = await world();
    await addChat(revoked);
    const ready = { organizationId: revoked.organizationId, channelId: revoked.channelId };
    const receiver = () => hasActiveBotReceiver(db, { ...ready, channelType: 'whatsapp', at: now });
    expect(await receiver()).toBe(true);
    await db.update(apiKeys).set({ revokedAt: now }).where(eq(apiKeys.id, revoked.apiKeyId));
    expect(await receiver()).toBe(false);
    expect(await fireDueClaudeApps(deps())).toBe(0);
  });
});

describe('Claude menolak', () => {
  it('token salah / tugas dijeda: panggilan otomatis mati dan chat langsung ke tim', async () => {
    for (const [status, code] of [
      [401, 'invalid_token'],
      [400, 'paused'],
    ] as const) {
      claude.fireAnswer = { status };
      notified = [];
      const w = await world();
      const chat = await addChat(w);
      expect(await fireDueClaudeApps(deps())).toBe(0);
      expect(await appOf(w)).toMatchObject({ triggerEnabled: false, triggerCode: code });
      expect(await chatOf(chat)).toMatchObject({ status: 'unserved', botAwaitingSince: null });
      expect(notified).toEqual(['queued']);
      const events = await db
        .select()
        .from(conversationEvents)
        .where(eq(conversationEvents.conversationId, chat));
      expect(events.map((event) => event.kind)).toEqual(['handoff']);
    }
  });

  it('batas Claude tercapai: menunggu sesuai Retry-After, chat tetap menunggu', async () => {
    claude.fireAnswer = { status: 429, retryAfter: 600 };
    const w = await world();
    const chat = await addChat(w);
    await fireDueClaudeApps(deps());
    expect(await appOf(w)).toMatchObject({ triggerEnabled: true, triggerCode: 'rate_limited' });
    expect((await chatOf(chat)).status).toBe('bot');
    claude.fireAnswer = { status: 200 };
    later(300);
    expect(await fireDueClaudeApps(deps())).toBe(0);
    later(301);
    expect(await fireDueClaudeApps(deps())).toBe(1);
    expect(await appOf(w)).toMatchObject({ triggerCode: 'ok', triggerBlockedUntil: null });
  });
});
