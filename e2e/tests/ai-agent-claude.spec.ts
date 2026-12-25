import { textMessageNotification } from '../../apps/api/src/testing/fake-meta-webhooks';
import { FAKE_META } from '../stack/fake-meta-data';
import { expect, isHp, openApp, test } from './fixtures';
import { conversationIdOf, createChannel, deliver, randomCustomer } from './inbox-bantu';
import { confirmAsSecondOwner, createSecondOwner, signInSecondOwner } from './owner-kedua';
import { e2eSql } from './pengguna';

/**
 * Aplikasi Claude (langganan Pro/Max/Ultra) melawan stack sungguhan: buat sambungan → pasang tugas
 * otomatis → pelanggan menulis → Claude dipanggil → Claude (diperankan tes ini) MEMBUKA chat lewat
 * konektor `/api/mcp` dan membalas → yang tidak ia ketahui diserahkan ke tim.
 */
test.describe.configure({ mode: 'serial', timeout: 180_000 });

test.beforeEach(({ page }) => {
  test.skip(isHp(page), 'ai-agent-claude: sekali (desktop)');
});

const REPLY = 'Paket 20 Mbps Rp200.000 per bulan, gratis pemasangan.';
const FIRE_URL = 'https://api.anthropic.com/v1/claude_code/routines/trig_01E2ETIRUAN/fire';
const TOKEN = `sk-ant-oat01-${'e2e-tiruan-'.repeat(4)}`;

/** Satu panggilan alat, persis bentuk yang dikirim Claude ke konektor. */
async function callTool(url: string, secret: string, name: string, args: object = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  // Protokol 2025: jawabannya satu peristiwa SSE (`data: {…}`); galat auth tetap JSON biasa.
  const raw = await response.text();
  const body = JSON.parse(/^data: (.+)$/m.exec(raw)?.[1] ?? raw) as {
    result?: { isError?: boolean; content: { text: string }[] };
  };
  const text = body.result?.content[0]?.text ?? '';
  return {
    status: response.status,
    failed: body.result?.isError === true,
    data: (response.ok && !body.result?.isError ? JSON.parse(text) : {}) as Record<string, unknown>,
  };
}

test('langganan Claude: sambungkan, dipanggil saat ada chat, buka chat, balas, serahkan', async ({
  browser,
}) => {
  const setup = await createChannel('Aplikasi Claude', FAKE_META.numbers.inboxClaudeApp.id);
  const owner = await createSecondOwner('ai-agent-claude');
  const watched = await signInSecondOwner(browser, owner);
  const { page } = watched;

  // Langkah 1: izin dan channel.
  await openApp(page, '/ai-agent/claude');
  await page.getByRole('checkbox', { name: new RegExp(setup.channelName) }).check();
  await page.getByRole('button', { name: 'Buat sambungan' }).click();
  await confirmAsSecondOwner(page, owner, 'Izinkan Claude membuka chat?', 'Buat sambungan');

  // Langkah 2: alamat dan kunci untuk ditempel di Claude. Alamat E2E lokal → tab Claude Code.
  const install = page.getByRole('region', { name: '2. Pasang di Claude' });
  await expect(install.getByText('Menunggu Claude')).toBeVisible();
  await expect(install.getByRole('radio', { name: 'Claude Code' })).toBeChecked();
  await install.getByRole('radio', { name: 'claude.ai' }).click();
  const url = await install.getByRole('group', { name: 'Alamat konektor' }).innerText();
  const secret = await install.getByRole('group', { name: 'Kunci sambungan' }).innerText();
  expect(secret).toMatch(/^blsn_live_/);
  expect((await callTool(url, secret, 'list_waiting_chats')).data.chats).toEqual([]);
  await expect(install.getByText('Terhubung')).toBeVisible({ timeout: 15_000 });

  // Langkah 3: balasan otomatis.
  const auto = page.getByRole('region', { name: '3. Balasan otomatis' });
  await auto.getByLabel('Fire URL').fill(FIRE_URL);
  await auto.getByLabel('Token tugas', { exact: true }).fill(TOKEN);
  await auto.getByRole('button', { name: 'Simpan', exact: true }).click();
  await confirmAsSecondOwner(page, owner, 'Simpan balasan otomatis?', 'Simpan');
  await expect(auto.getByText('Menyala')).toBeVisible();
  await expect(page.getByText(TOKEN)).toHaveCount(0);

  const customer = randomCustomer('Budi Claude');
  const send = (body: string) =>
    deliver(
      setup,
      textMessageNotification({
        phoneNumberId: setup.phoneNumberId,
        wabaId: FAKE_META.wabaId,
        customer,
        body,
      }),
    );
  await send('Halo, paket 20 Mbps berapa?');
  await expect.poll(() => conversationIdOf(customer.waId).catch(() => '')).not.toBe('');
  const id = await conversationIdOf(customer.waId);

  // Claude dipanggil sendiri; riwayatnya tampil di halaman.
  await expect
    .poll(
      async () =>
        (
          await e2eSql<{ code: string | null }>(
            `select r.code from claude_app_runs r join conversations c
               on c.organization_id = r.organization_id where c.id = $1`,
            [id],
          )
        ).map((row) => row.code),
      { timeout: 40_000 },
    )
    .toEqual(['ok']);

  const waiting = await callTool(url, secret, 'list_waiting_chats');
  expect(JSON.stringify(waiting.data)).toContain(id);
  const read = await callTool(url, secret, 'read_chat', { chat_id: id });
  expect(JSON.stringify(read.data)).toContain('paket 20 Mbps berapa');
  expect(JSON.stringify(read.data)).not.toContain(customer.waId);
  const reply = await callTool(url, secret, 'send_reply', {
    chat_id: id,
    last_message_id: read.data.last_customer_message_id,
    text: REPLY,
  });
  expect(reply.failed).toBe(false);

  await openApp(page, `/inbox?chat=${id}`);
  const chat = page.getByRole('region', { name: 'Ruang chat' });
  await expect(chat.getByText(REPLY)).toBeVisible({ timeout: 30_000 });

  // Yang tidak diketahui Claude masuk antrian tim, dengan alasannya sebagai catatan.
  await callTool(url, secret, 'hand_over_to_team', { chat_id: id, reason: 'Minta diskon khusus' });
  await page.getByRole('tab', { name: 'Catatan' }).click();
  await expect(page.getByText('Diserahkan Claude ke tim: Minta diskon khusus')).toBeVisible({
    timeout: 15_000,
  });
  const [row] = await e2eSql<{ status: string }>('select status from conversations where id = $1', [
    id,
  ]);
  expect(row?.status).toBe('unserved');

  // Riwayat panggilan tampil; memutus sambungan langsung mematikan kuncinya.
  await openApp(page, '/ai-agent/claude');
  await expect(page.getByRole('link', { name: /^Buka sesi Claude/ })).toHaveCount(1);
  await expect(page.getByText(secret)).toHaveCount(0);
  await page.getByRole('button', { name: 'Putuskan' }).click();
  await confirmAsSecondOwner(page, owner, 'Putuskan aplikasi Claude?', 'Putuskan');
  await expect(page.getByText('Aplikasi Claude diputus.')).toBeVisible();
  expect((await callTool(url, secret, 'list_waiting_chats')).status).toBe(401);
  watched.expectClean();
  await watched.close();
});
