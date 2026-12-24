/** Data server Claude TIRUAN untuk E2E (`fake-claude-server.ts`). Kuncinya karangan, khusus tes. */
export const FAKE_CLAUDE = {
  apiKey: 'sk-ant-e2e-kunci-tiruan-bukan-sungguhan-0123456789',
  /** Format sah, tetapi tidak dikenal server tiruan → 401. */
  wrongKey: 'sk-ant-e2e-kunci-salah-tidak-dikenal-0000000000',
  reply: 'Paket 20 Mbps Rp200.000 per bulan, sudah termasuk modem.',
  unknownQuestion: 'kapan kantor tutup',
  handoff: 'Saya teruskan ke tim kami, ya.',
} as const;

/** Baris yang dicetak server tiruan setelah siap: `FAKE_CLAUDE_URL=http://127.0.0.1:<port>`. */
export const FAKE_CLAUDE_READY_PREFIX = 'FAKE_CLAUDE_URL=';
