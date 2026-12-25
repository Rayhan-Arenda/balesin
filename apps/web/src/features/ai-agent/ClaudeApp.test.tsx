import {
  API_ROUTES,
  CLAUDE_FIRE_MESSAGES,
  type AiAgentListResponse,
  type ClaudeApp,
} from '@balesin/shared';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { t } from '../../i18n/id';
import { apiError, json, type FakeHandler } from '../../test/fake-api';
import { confirmIdentity } from '../../test/identity';
import { renderApp } from '../../test/render-app';
import { expectSecretNowhere, secretSpies } from '../../test/secret-nowhere';
import { connectorSlug } from './claude-app-status';

const c = t.aiAgent.claudeApp;
const routes = API_ROUTES.aiAgents;
const FREE = '7c1c2a90-2222-4c4c-9a9a-000000000001';
const OTHER = '7c1c2a90-2222-4c4c-9a9a-000000000002';
const AGENT = '7c1c2a90-1111-4c4c-9a9a-000000000001';
const SECRET = `blsn_live_3f9a1c7e00000000_${'R'.repeat(43)}`;
const FIRE_URL = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGH/fire';
const TOKEN = `sk-ant-oat01-${'t'.repeat(40)}`;

const channel = (id: string, name: string, agentId: string | null = null) => ({
  id,
  name,
  type: 'whatsapp' as const,
  agentId,
  claudeApp: false,
  botEnabled: false,
});
const list: AiAgentListResponse = {
  agents: [
    {
      id: AGENT,
      name: 'Rani',
      description: 'CS',
      enabled: true,
      model: 'claude-opus-5-6',
      channels: [],
      stats: { replies: 0, handoffs: 0, failures: 0 },
      updatedAt: '2026-12-25T01:00:00.000Z',
      updatedByName: null,
    },
  ],
  externalBots: [],
  channels: [channel(FREE, 'CS utama'), channel(OTHER, 'Penagihan', AGENT)],
};
const empty: ClaudeApp = {
  serverUrl: 'https://balesin.contoh.test/api/mcp',
  reachable: true,
  connection: null,
  trigger: { enabled: false, tokenTail: null, lastCode: null, runs: [] },
};
const connected: ClaudeApp = {
  ...empty,
  connection: {
    mode: 'reply',
    channelIds: [FREE],
    hidePhone: true,
    keyPrefix: 'blsn_live_3f9a1c7e00000000',
    keyActive: true,
    lastUsedAt: '2026-12-25T01:00:00.000Z',
    replies: 3,
  },
};

function open(app: ClaudeApp, extra: Record<string, FakeHandler> = {}) {
  return renderApp('/ai-agent/claude', {
    routes: {
      [`GET ${routes.claudeApp}`]: () => json({ app, secret: null }),
      [`GET ${routes.list}`]: () => json(list),
      ...extra,
    },
  });
}
const card = (title: string) => screen.findByRole('region', { name: title });

describe('langkah 1 dan 2: izin, kunci, pasang di Claude', () => {
  it('membuat sambungan: kunci tampil di langkah 2 dan hilang saat halaman ditinggalkan', async () => {
    const spies = secretSpies();
    const bodies: unknown[] = [];
    const view = await open(empty, {
      [`PUT ${routes.claudeApp}`]: ({ body }) => {
        bodies.push(body);
        return json({
          app: { ...connected, connection: { ...connected.connection!, lastUsedAt: null } },
          secret: SECRET,
        });
      },
    });
    const access = await card(c.access.title);
    // Satu-satunya channel bebas sudah terpilih; yang dijawab agent tidak bisa dipilih.
    expect(within(access).getByRole('checkbox', { name: /CS utama/ })).toBeChecked();
    expect(
      within(access).getByRole('checkbox', { name: `Penagihan${c.access.taken('Rani')}` }),
    ).toBeDisabled();
    expect(screen.getByText(c.install.locked)).toBeInTheDocument();
    fireEvent.click(within(access).getByRole('button', { name: c.access.create }));
    await confirmIdentity(c.access.confirmTitle, c.access.create);

    const install = await card(c.install.title);
    expect(await within(install).findByRole('group', { name: c.install.key })).toHaveTextContent(
      SECRET,
    );
    expect(within(install).getByRole('group', { name: c.install.url })).toHaveTextContent(
      empty.serverUrl,
    );
    expect(within(install).getByText(c.status.waiting)).toBeInTheDocument();
    expect(within(install).getByRole('heading', { name: c.install.title })).toHaveFocus();
    fireEvent.click(within(install).getByRole('radio', { name: c.install.code }));
    expect(within(install).getByRole('group', { name: c.install.command })).toHaveTextContent(
      `--header "Authorization: Bearer ${SECRET}"`,
    );
    expect(bodies).toMatchObject([{ mode: 'reply', channelIds: [FREE], hidePhone: true }]);

    fireEvent.click(screen.getByRole('link', { name: t.common.backTo(t.nav.aiAgent) }));
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: c.install.title })).not.toBeInTheDocument(),
    );
    expectSecretNowhere(view, SECRET, spies);
  });

  it('tanpa channel → ditolak di layar, tidak ada permintaan', async () => {
    await open(empty);
    const access = await card(c.access.title);
    fireEvent.click(within(access).getByRole('checkbox', { name: /CS utama/ }));
    fireEvent.click(within(access).getByRole('button', { name: c.access.create }));
    expect(within(access).getByRole('alert')).toHaveTextContent('Pilih minimal satu channel.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('alamat lokal: diarahkan ke Claude Code dan diberi tahu alasannya', async () => {
    await open({
      ...connected,
      reachable: false,
      connection: { ...connected.connection!, lastUsedAt: null },
    });
    const install = await card(c.install.title);
    expect(within(install).getByText(c.install.local)).toBeInTheDocument();
    expect(within(install).getByRole('radio', { name: c.install.code })).toBeChecked();
    expect(within(install).getByRole('group', { name: c.install.command })).toHaveTextContent(
      c.install.commandPlaceholder,
    );
  });

  it('kunci dicabut → kelihatan, dan bisa diganti', async () => {
    await open(
      { ...connected, connection: { ...connected.connection!, keyActive: false } },
      { [`POST ${routes.claudeAppKey}`]: () => json({ app: connected, secret: SECRET }) },
    );
    const install = await card(c.install.title);
    expect(within(install).getByText(c.install.revoked)).toBeInTheDocument();
    fireEvent.click(within(install).getByRole('button', { name: c.install.rotate }));
    await confirmIdentity(c.install.rotateTitle, c.install.rotate);
    expect(await within(install).findByText(c.install.rotated)).toBeInTheDocument();
    expect(within(install).getByRole('group', { name: c.install.key })).toHaveTextContent(SECRET);
  });

  it('putuskan → kembali ke langkah 1', async () => {
    await open(connected, {
      [`DELETE ${routes.claudeApp}`]: () => json({ app: empty, secret: null }),
    });
    fireEvent.click(await screen.findByRole('button', { name: c.access.remove }));
    await confirmIdentity(c.access.removeTitle, c.access.remove);
    expect(await screen.findByText(c.access.removed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: c.access.create })).toBeInTheDocument();
  });

  it('nama sambungan mengikuti merek dan aman untuk terminal', () => {
    expect(connectorSlug('Balesin')).toBe('balesin');
    expect(connectorSlug('Kotak Masuk "Maju"; rm')).toBe('kotak-masuk-maju-rm');
    expect(connectorSlug('你好')).toBe('inbox');
  });
});

describe('langkah 3: balasan otomatis', () => {
  it('Fire URL dan token wajib; token tidak tertinggal di mana pun', async () => {
    const spies = secretSpies();
    const bodies: unknown[] = [];
    const view = await open(connected, {
      [`PUT ${routes.claudeTrigger}`]: ({ body }) => {
        bodies.push(body);
        return json({
          app: { ...connected, trigger: { ...empty.trigger, enabled: true, tokenTail: 'tttt' } },
          secret: null,
        });
      },
    });
    const auto = await card(c.auto.title);
    expect(within(auto).getByRole('group', { name: c.auto.prompt })).toHaveTextContent(
      'hand_over_to_team',
    );
    fireEvent.click(within(auto).getByRole('button', { name: c.auto.save }));
    expect(await within(auto).findByText(c.auto.fireUrlRequired)).toBeInTheDocument();
    expect(within(auto).getByText(c.auto.tokenRequired)).toBeInTheDocument();
    fireEvent.change(within(auto).getByLabelText(c.auto.fireUrl), { target: { value: FIRE_URL } });
    fireEvent.change(within(auto).getByLabelText(c.auto.token), { target: { value: TOKEN } });
    fireEvent.click(within(auto).getByRole('button', { name: c.auto.save }));
    await confirmIdentity(c.auto.confirmTitle, c.auto.save);
    expect(await within(auto).findByText(c.auto.saved)).toBeInTheDocument();
    expect(within(auto).getByText(c.auto.on)).toBeInTheDocument();
    expect(bodies).toMatchObject([{ enabled: true, fireUrl: FIRE_URL, token: TOKEN }]);
    expectSecretNowhere(view, TOKEN, spies);
  });

  it('coba panggil, riwayat, dan mematikan', async () => {
    const bodies: unknown[] = [];
    const running: ClaudeApp = {
      ...connected,
      trigger: {
        enabled: true,
        tokenTail: 'tttt',
        lastCode: 'rate_limited',
        runs: [
          {
            id: '7c1c2a90-4444-4c4c-9a9a-000000000001',
            kind: 'auto',
            waiting: 4,
            code: 'ok',
            sessionUrl: 'https://claude.ai/code/session_1',
            createdAt: '2026-12-25T01:00:00.000Z',
          },
        ],
      },
    };
    await open(running, {
      [`POST ${routes.claudeTriggerTest}`]: () =>
        json({
          ok: false,
          code: 'invalid_token',
          message: CLAUDE_FIRE_MESSAGES.invalid_token,
          sessionUrl: null,
        }),
      [`PUT ${routes.claudeTrigger}`]: ({ body }) => {
        bodies.push(body);
        return json({
          app: { ...running, trigger: { ...running.trigger, enabled: false, lastCode: null } },
          secret: null,
        });
      },
    });
    const auto = await card(c.auto.title);
    expect(within(auto).getByText(CLAUDE_FIRE_MESSAGES.rate_limited)).toBeInTheDocument();
    expect(within(auto).getByText(c.auto.runWaiting(4))).toBeInTheDocument();
    expect(within(auto).getByRole('link', { name: /Buka sesi Claude/ })).toHaveAttribute(
      'href',
      'https://claude.ai/code/session_1',
    );
    fireEvent.click(within(auto).getByRole('button', { name: c.auto.test }));
    expect(await within(auto).findByText(CLAUDE_FIRE_MESSAGES.invalid_token)).toBeInTheDocument();
    fireEvent.click(within(auto).getByRole('button', { name: c.auto.turnOff }));
    await confirmIdentity(c.auto.offTitle, c.auto.turnOff);
    expect(await within(auto).findByRole('button', { name: c.auto.turnOn })).toBeInTheDocument();
    expect(bodies).toMatchObject([{ enabled: false }]);
  });

  it('izin selain membalas → dijelaskan, tanpa formulir', async () => {
    await open({ ...connected, connection: { ...connected.connection!, mode: 'suggest' } });
    const auto = await card(c.auto.title);
    expect(within(auto).getByText(c.auto.needReply)).toBeInTheDocument();
    expect(within(auto).queryByLabelText(c.auto.fireUrl)).not.toBeInTheDocument();
  });

  it('gagal dimuat → pesan dan tombol coba lagi', async () => {
    await open(empty, {
      [`GET ${routes.claudeApp}`]: () => apiError(500, 'INTERNAL_ERROR', 'Gangguan'),
    });
    expect(await screen.findByText(c.loadFailedTitle)).toBeInTheDocument();
  });
});
