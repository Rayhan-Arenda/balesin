import type { Page } from '@playwright/test';
import { json } from './mocks';
import type { Screen } from './screens';

/** Menu AI Agent (data tiruan, bentuk = skema bersama). */
const API = '**/api/v1/ai';
const id = (n: number) => `9a8b7c6d-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NOW = new Date().toISOString();

const SETTINGS = {
  connected: true,
  apiKeyTail: 'x7Qp',
  dailyReplyLimit: 500,
  repliesLast24h: 86,
  lastTestCode: 'ok',
  lastTestedAt: NOW,
  updatedAt: NOW,
};
const CHANNELS = [
  { id: id(11), name: 'CS utama', type: 'whatsapp', agentId: id(1), botEnabled: true },
  { id: id(12), name: 'Telegram CS', type: 'telegram', agentId: id(2), botEnabled: true },
  { id: id(13), name: 'Penagihan', type: 'whatsapp', agentId: null, botEnabled: false },
];
const summary = (n: number, name: string, extra: object) => ({
  id: id(n),
  name,
  description: 'CS internet rumah',
  enabled: true,
  model: 'claude-opus-5-6',
  channels: [],
  stats: { replies: 0, handoffs: 0, failures: 0 },
  updatedAt: NOW,
  updatedByName: 'Rina Kartika',
  ...extra,
});
const LIST = {
  agents: [
    summary(1, 'Rani', {
      channels: [CHANNELS[0]],
      stats: { replies: 412, handoffs: 57, failures: 1 },
    }),
    summary(2, 'Dimas (bantuan teknis)', {
      model: 'claude-sonnet-5-6',
      channels: [CHANNELS[1]],
      stats: { replies: 98, handoffs: 21, failures: 0 },
    }),
    summary(3, 'Agent promo', { enabled: false, model: 'claude-haiku-5-5' }),
  ],
  externalBots: [
    { id: id(21), name: 'Bot tagihan', host: 'n8n.majujaya.test', format: 'native', enabled: true },
  ],
  channels: CHANNELS,
};
const AGENT = {
  id: id(1),
  name: 'Rani',
  description: 'CS internet rumah. Bantu soal paket, pemasangan baru, gangguan, dan tagihan.',
  enabled: true,
  model: 'claude-opus-5-6',
  speed: 'fast',
  tone: 'friendly',
  replyLength: 'short',
  skill:
    '# Layanan pelanggan\n\n## Paket\n- 20 Mbps: Rp200.000 per bulan\n- 50 Mbps: Rp300.000 per bulan\n\n## Gangguan\n1. Minta pelanggan mencabut adaptor modem selama 1 menit.\n2. Bila lampu LOS masih merah, serahkan ke tim.',
  documents: [
    { title: 'area-layanan.md', content: 'x'.repeat(4210) },
    { title: 'syarat-pemasangan.txt', content: 'x'.repeat(1875) },
  ],
  handoffKeywords: ['cs', 'admin', 'operator', 'manusia'],
  handoffMessage: null,
  maxReplies: 20,
  channelIds: [id(11)],
  updatedAt: NOW,
};

async function mock(page: Page, options: { settings?: object; list?: object } = {}) {
  await page.route(`${API}/settings`, (route) =>
    json(route, { settings: { ...SETTINGS, ...options.settings } }),
  );
  await page.route(`${API}/agents`, (route) => json(route, { ...LIST, ...options.list }));
  await page.route(`${API}/agents/${id(1)}`, (route) => json(route, { agent: AGENT }));
  let turn = 0;
  await page.route(`${API}/agents/test`, (route) => {
    turn += 1;
    return json(
      route,
      turn === 1
        ? {
            action: 'reply',
            text: 'Maaf ya internetnya mati. Boleh cabut adaptor modem 1 menit, lalu colok lagi? Lampu LOS-nya merah tidak?',
            reason: null,
            durationMs: 1620,
          }
        : {
            action: 'handoff',
            text: 'Baik, tim teknis akan melanjutkan pengecekannya ya.',
            reason: 'needs_action',
            durationMs: 1480,
          },
    );
  });
}

const ask = async (page: Page, text: string, answer: string) => {
  await page.getByLabel('Pesan pelanggan').fill(text);
  await page.getByRole('button', { name: 'Kirim pesan uji' }).click();
  await page.getByText(answer).waitFor();
};

export const aiAgentScreens: Screen[] = [
  {
    name: 'ai-agent',
    path: '/ai-agent',
    waitFor: 'text=Bot tagihan',
    before: (page) => mock(page),
    tall: true,
  },
  {
    name: 'ai-agent-kosong',
    path: '/ai-agent',
    waitFor: 'text=Belum ada agent',
    before: (page) =>
      mock(page, {
        settings: {
          connected: false,
          apiKeyTail: null,
          repliesLast24h: 0,
          lastTestCode: null,
          lastTestedAt: null,
          updatedAt: null,
        },
        list: { agents: [], externalBots: [] },
      }),
    tall: true,
  },
  {
    name: 'ai-agent-n8n',
    path: '/ai-agent',
    waitFor: 'text=Bot tagihan',
    before: (page) => mock(page),
    prepare: async (page) => {
      await page.getByRole('button', { name: 'Hubungkan n8n' }).click();
    },
  },
  {
    name: 'ai-agent-editor',
    path: `/ai-agent/${id(1)}`,
    waitFor: 'text=area-layanan.md',
    before: (page) => mock(page),
    prepare: async (page) => {
      await ask(page, 'internet saya mati dari pagi', 'Boleh cabut adaptor');
      await ask(page, 'masih merah', 'tim teknis akan');
    },
    tall: true,
  },
];
