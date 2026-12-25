import {
  API_ROUTES,
  apiPath,
  type AiAgent,
  type AiAgentListResponse,
  type AiSettings,
  type ClaudeApp,
} from '@balesin/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { t } from '../../i18n/id';
import { apiError, json, type FakeHandler } from '../../test/fake-api';
import { confirmIdentity } from '../../test/identity';
import { renderApp } from '../../test/render-app';
import { expectSecretNowhere, secretSpies } from '../../test/secret-nowhere';
import { emptyAgentForm, importSkillFiles } from './agent-form';

const c = t.aiAgent;
const routes = API_ROUTES.aiAgents;
const KEY = `sk-ant-api03-${'k'.repeat(40)}`;
const AGENT_ID = '7c1c2a90-1111-4c4c-9a9a-000000000001';
const CHANNEL_ID = '7c1c2a90-2222-4c4c-9a9a-000000000001';
const TAKEN_ID = '7c1c2a90-2222-4c4c-9a9a-000000000002';

const settings: AiSettings = {
  connected: true,
  apiKeyTail: 'WXYZ',
  dailyReplyLimit: null,
  repliesLast24h: 12,
  lastTestCode: 'ok',
  lastTestedAt: '2026-12-25T01:00:00.000Z',
  updatedAt: '2026-12-25T01:00:00.000Z',
};
const agent: AiAgent = {
  id: AGENT_ID,
  name: 'Rani',
  description: 'CS internet rumah',
  enabled: true,
  model: 'claude-opus-5-6',
  speed: 'fast',
  tone: 'friendly',
  replyLength: 'short',
  skill: 'Paket 20 Mbps.',
  documents: [{ title: 'gangguan.md', content: 'Nyalakan ulang.' }],
  handoffKeywords: ['cs'],
  handoffMessage: null,
  maxReplies: 20,
  channelIds: [CHANNEL_ID],
  updatedAt: '2026-12-25T01:00:00.000Z',
};
const list: AiAgentListResponse = {
  agents: [
    {
      id: AGENT_ID,
      name: 'Rani',
      description: agent.description,
      enabled: true,
      model: agent.model,
      channels: [{ id: CHANNEL_ID, name: 'CS utama', type: 'whatsapp' }],
      stats: { replies: 31, handoffs: 4, failures: 0 },
      updatedAt: agent.updatedAt,
      updatedByName: 'Rina',
    },
  ],
  externalBots: [
    {
      id: '7c1c2a90-3333-4c4c-9a9a-000000000001',
      name: 'Bot tagihan',
      host: 'n8n.contoh.test',
      format: 'native',
      enabled: true,
    },
  ],
  channels: [
    {
      id: CHANNEL_ID,
      name: 'CS utama',
      type: 'whatsapp',
      agentId: AGENT_ID,
      claudeApp: false,
      botEnabled: true,
    },
    {
      id: TAKEN_ID,
      name: 'Telegram CS',
      type: 'telegram',
      agentId: '7c1c2a90-1111-4c4c-9a9a-000000000009',
      claudeApp: false,
      botEnabled: true,
    },
    {
      id: '7c1c2a90-2222-4c4c-9a9a-000000000003',
      name: 'Penagihan',
      type: 'whatsapp',
      agentId: null,
      claudeApp: true,
      botEnabled: false,
    },
  ],
};
const claudeApp: ClaudeApp = {
  serverUrl: 'https://balesin.contoh.test/api/mcp',
  reachable: true,
  connection: null,
  trigger: { enabled: false, tokenTail: null, lastCode: null, runs: [] },
};
const agentUrl = apiPath(routes.agent, { agentId: AGENT_ID });

function handlers(extra: Record<string, FakeHandler> = {}): Record<string, FakeHandler> {
  return {
    [`GET ${routes.settings}`]: () => json({ settings }),
    [`GET ${routes.list}`]: () => json(list),
    [`GET ${routes.claudeApp}`]: () => json({ app: claudeApp, secret: null }),
    [`GET ${agentUrl}`]: () => json({ agent }),
    [`PUT ${agentUrl}`]: ({ body }) => json({ agent: { ...agent, ...(body as object) } }),
    ...extra,
  };
}

describe('daftar AI Agent', () => {
  it('menampilkan agent, bot n8n, dan panduan menghubungkan n8n', async () => {
    await renderApp('/ai-agent', { routes: handlers() });
    expect(await screen.findByRole('link', { name: /Rani/ })).toHaveTextContent(c.stats(31, 4));
    expect(screen.getByRole('link', { name: /Bot tagihan/ })).toHaveTextContent('n8n.contoh.test');
    fireEvent.click(screen.getByRole('button', { name: c.external.connect }));
    const dialog = screen.getByRole('dialog', { name: c.external.guideTitle });
    expect(within(dialog).getByRole('link', { name: c.external.openWebhooks })).toHaveAttribute(
      'href',
      '/pengaturan/webhook',
    );
  });

  it('menghubungkan Claude: kunci wajib, konfirmasi identitas, kunci tidak tertinggal di mana pun', async () => {
    const spies = secretSpies();
    const bodies: unknown[] = [];
    const view = await renderApp('/ai-agent', {
      routes: handlers({
        [`GET ${routes.settings}`]: () =>
          json({ settings: { ...settings, connected: false, apiKeyTail: null } }),
        [`GET ${routes.list}`]: () => json({ ...list, agents: [] }),
        [`PUT ${routes.settings}`]: ({ body }) => {
          bodies.push(body);
          return json({ settings });
        },
      }),
    });
    expect(await screen.findByRole('link', { name: c.claudeApp.connect })).toHaveAttribute(
      'href',
      '/ai-agent/claude',
    );
    fireEvent.click(screen.getByRole('button', { name: c.connection.start }));
    const connect = screen.getByRole('button', { name: c.connection.connect });
    fireEvent.click(connect);
    expect(await screen.findByText(c.connection.keyRequired)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(c.connection.keyLabel), { target: { value: KEY } });
    fireEvent.click(connect);
    await confirmIdentity(c.connection.confirmTitle, c.connection.connect);
    expect(await screen.findByText(c.connection.saved)).toBeInTheDocument();
    // Batas bawaan kosong = tanpa batas.
    expect(bodies).toMatchObject([{ apiKey: KEY, dailyReplyLimit: null }]);
    expectSecretNowhere(view, KEY, spies);
  });

  it('gagal dimuat → pesan dan tombol coba lagi', async () => {
    await renderApp('/ai-agent', {
      routes: handlers({
        [`GET ${routes.list}`]: () => apiError(500, 'INTERNAL_ERROR', 'Gangguan'),
      }),
    });
    expect(await screen.findByText(c.loadFailedTitle)).toBeInTheDocument();
  });
});

describe('editor agent', () => {
  it('mengubah lalu menyimpan; channel milik agent lain tidak bisa dipilih', async () => {
    const bodies: unknown[] = [];
    await renderApp(`/ai-agent/${AGENT_ID}`, {
      routes: handlers({
        [`PUT ${agentUrl}`]: ({ body }) => {
          bodies.push(body);
          return json({ agent: { ...agent, ...(body as object) } });
        },
      }),
    });
    const name = await screen.findByLabelText(c.editor.profile.name);
    expect(screen.getByRole('checkbox', { name: /CS utama/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Telegram CS/ })).toBeDisabled();
    expect(
      screen.getByRole('checkbox', { name: `Penagihan${c.editor.channels.takenByApp}` }),
    ).toBeDisabled();
    expect(screen.getByLabelText(new RegExp(c.editor.handoff.maxReplies))).toHaveValue('20');
    fireEvent.change(screen.getByLabelText(new RegExp(c.editor.handoff.maxReplies)), {
      target: { value: '' },
    });
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: c.editor.save }));
    expect(await screen.findByText('Isi nama agent.')).toBeInTheDocument();
    expect(bodies).toEqual([]);
    fireEvent.change(name, { target: { value: 'Rani Baru' } });
    fireEvent.change(screen.getByLabelText(c.editor.handoff.keywords), {
      target: { value: 'CS, admin' },
    });
    fireEvent.click(screen.getByRole('button', { name: c.editor.save }));
    expect(await screen.findByText(c.editor.saved)).toBeInTheDocument();
    expect(bodies).toMatchObject([
      {
        name: 'Rani Baru',
        handoffKeywords: ['cs', 'admin'],
        maxReplies: null,
        channelIds: [CHANNEL_ID],
      },
    ]);
  });

  it('uji coba: balasan lalu serah terima menutup percakapan uji', async () => {
    const answers = [
      { action: 'reply', text: 'Rp200.000.', reason: null, durationMs: 1400 },
      { action: 'handoff', text: null, reason: 'complaint', durationMs: 900 },
    ];
    const bodies: { messages: unknown[] }[] = [];
    await renderApp(`/ai-agent/${AGENT_ID}`, {
      routes: handlers({
        [`POST ${routes.test}`]: ({ body }) => {
          bodies.push(body as { messages: unknown[] });
          return json(answers[bodies.length - 1]);
        },
      }),
    });
    const ask = async (text: string) => {
      fireEvent.change(await screen.findByLabelText(c.test.inputLabel), {
        target: { value: text },
      });
      fireEvent.click(screen.getByRole('button', { name: c.test.send }));
    };
    await ask('Berapa harga?');
    expect(await screen.findByText('Rp200.000.')).toBeInTheDocument();
    expect(screen.getByText(c.test.duration(1400))).toBeInTheDocument();
    await ask('Saya kecewa');
    expect(await screen.findByText(c.test.ended)).toBeInTheDocument();
    expect(bodies[1]?.messages).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: c.test.restart }));
    expect(screen.getByText(c.test.empty)).toBeInTheDocument();
  });

  it('hapus dengan konfirmasi → kembali ke daftar dengan kabar', async () => {
    await renderApp(`/ai-agent/${AGENT_ID}`, {
      routes: handlers({ [`DELETE ${agentUrl}`]: () => json({ deleted: true }) }),
    });
    fireEvent.click(await screen.findByRole('button', { name: c.editor.remove }));
    const dialog = screen.getByRole('dialog', { name: c.editor.removeTitle('Rani') });
    fireEvent.click(within(dialog).getByRole('button', { name: c.editor.remove }));
    await waitFor(() => expect(screen.getByText(c.removed('Rani'))).toBeInTheDocument());
  });
});

describe('unggah skill', () => {
  it('SKILL.md mengisi skill, .md lain jadi pendukung (judul sama diganti), sisanya ditolak', async () => {
    const file = (name: string, content: string) => new File([content], name);
    const current = {
      ...emptyAgentForm(),
      documents: [{ title: 'harga.md', content: 'lama' }],
    };
    expect(
      await importSkillFiles(
        [
          file('SKILL.md', '# Cara kerja'),
          file('harga.md', 'baru'),
          file('foto.png', 'x'),
          file('kosong.txt', '  '),
        ],
        current,
      ),
    ).toEqual({
      skill: '# Cara kerja',
      documents: [{ title: 'harga.md', content: 'baru' }],
      rejected: ['foto.png', 'kosong.txt'],
      added: 2,
    });
  });
});
