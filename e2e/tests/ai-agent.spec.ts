import { textMessageNotification } from '../../apps/api/src/testing/fake-meta-webhooks';
import { FAKE_CLAUDE } from '../stack/fake-claude-data';
import { FAKE_META } from '../stack/fake-meta-data';
import { expect, isHp, openApp, test } from './fixtures';
import { conversationIdOf, createChannel, deliver, randomCustomer } from './inbox-bantu';
import { confirmAsSecondOwner, createSecondOwner, signInSecondOwner } from './owner-kedua';
import { e2eSql } from './pengguna';

/**
 * AI Agent melawan stack sungguhan (Claude = server tiruan): hubungkan Claude → unggah SKILL.md →
 * uji coba → pasang di channel → pelanggan dibalas otomatis → yang tidak tertulis diserahkan ke tim.
 */
test.describe.configure({ mode: 'serial', timeout: 180_000 });

test.beforeEach(({ page }) => {
  test.skip(isHp(page), 'ai-agent: sekali (desktop)');
});

test('hubungkan Claude, buat agent dari SKILL.md, balas pelanggan, lalu serahkan ke tim', async ({
  browser,
}) => {
  const setup = await createChannel('AI Agent', FAKE_META.numbers.inboxAiAgent.id);
  const owner = await createSecondOwner('ai-agent');
  const watched = await signInSecondOwner(browser, owner);
  const { page } = watched;

  await openApp(page, '/ai-agent');
  await page.getByRole('button', { name: 'Pakai API key' }).click();
  await page.getByLabel('API key Claude').fill(FAKE_CLAUDE.apiKey);
  await page.getByRole('button', { name: 'Hubungkan', exact: true }).click();
  await confirmAsSecondOwner(page, owner, 'Simpan koneksi Claude?', 'Hubungkan');
  await expect(page.getByText('Koneksi Claude tersimpan.')).toBeVisible();
  await expect(page.getByText(FAKE_CLAUDE.apiKey)).toHaveCount(0);

  await page.getByRole('link', { name: 'Buat agent' }).first().click();
  await expect(page).toHaveURL(/\/ai-agent\/baru$/);
  await page.getByLabel('Nama agent').fill('Sinta');
  await page
    .getByLabel('Tugas', { exact: true })
    .fill('CS internet rumah, bantu soal paket dan tagihan.');
  await page.locator('input[type="file"]').setInputFiles({
    name: 'SKILL.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# CS internet\n\nPaket 20 Mbps Rp200.000 per bulan, termasuk modem.\n'),
  });
  await expect(page.getByLabel('Isi skill')).toHaveValue(/Rp200\.000/);

  await page.getByLabel('Pesan pelanggan').fill('Paket 20 Mbps berapa?');
  await page.getByRole('button', { name: 'Kirim pesan uji' }).click();
  await expect(
    page.getByRole('log', { name: 'Percakapan uji coba' }).getByText(FAKE_CLAUDE.reply),
  ).toBeVisible();

  await page.getByRole('checkbox', { name: new RegExp(setup.channelName) }).check();
  await page.getByRole('main').getByRole('button', { name: 'Buat agent' }).click();
  await expect(page.getByText('Agent dibuat.')).toBeVisible();

  const customer = randomCustomer('Rina Agent');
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

  await openApp(page, `/inbox?chat=${id}`);
  const chat = page.getByRole('region', { name: 'Ruang chat' });
  await expect(chat.getByText(FAKE_CLAUDE.reply)).toBeVisible({ timeout: 30_000 });

  await send(`Hari Minggu ${FAKE_CLAUDE.unknownQuestion}?`);
  await expect(chat.getByText(FAKE_CLAUDE.handoff)).toBeVisible({ timeout: 30_000 });
  const rows = await e2eSql<{ status: string; replies: string }>(
    `select c.status, count(m.id) filter (where m.ai_agent_id is not null) as replies
     from conversations c left join messages m on m.conversation_id = c.id
     where c.id = $1 group by c.status`,
    [id],
  );
  expect(rows[0]?.status).toBe('unserved');
  expect(Number(rows[0]?.replies)).toBe(2);
  watched.expectClean();
  await watched.close();
});
