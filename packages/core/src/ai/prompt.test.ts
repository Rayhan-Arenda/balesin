import { describe, expect, it } from 'vitest';

import { currentTimeNote, describeMessage, toClaudeTurns, unansweredLast } from './prompt';

describe('percakapan untuk Claude', () => {
  it('pelanggan = user, tim = assistant; pesan kosong dibuang; selalu diakhiri user', () => {
    expect(
      toClaudeTurns(
        [
          { role: 'customer', text: 'Halo' },
          { role: 'team', text: ' ' },
          { role: 'team', text: 'Halo juga' },
        ],
        'Budi "x"',
      ),
    ).toEqual([
      { role: 'user', content: '[Percakapan dengan pelanggan bernama "Budi \\"x\\""]' },
      { role: 'user', content: 'Halo' },
      { role: 'assistant', content: 'Halo juga' },
      { role: 'user', content: '[Pelanggan masih menunggu balasan]' },
    ]);
  });

  it('pesan yang datang sesudah balasan terakhir selalu di akhir, walau cap waktunya lebih awal', () => {
    const row = (
      direction: 'inbound' | 'outbound',
      number: number,
      status: string | null = null,
    ) => ({
      direction,
      number,
      status,
    });
    const order = (rows: ReturnType<typeof row>[]) =>
      unansweredLast(rows).map((item) => item.number);
    // Urut waktu kirim: pertanyaan kedua (3) bercap detik yang sama, sebelum balasan (2).
    expect(order([row('inbound', 1), row('inbound', 3), row('outbound', 2, 'sent')])).toEqual([
      1, 2, 3,
    ]);
    expect(order([row('inbound', 2), row('inbound', 1), row('outbound', 3, 'sent')])).toEqual([
      2, 1, 3,
    ]);
    // Balasan yang gagal terkirim tidak menjawab apa pun.
    expect(order([row('inbound', 1), row('outbound', 2, 'failed')])).toEqual([2, 1]);
    expect(order([])).toEqual([]);
  });

  it('pesan bukan teks diberi keterangan', () => {
    expect(describeMessage({ type: 'text', text: 'Halo' })).toBe('Halo');
    expect(describeMessage({ type: 'image', text: 'ini modemnya' })).toBe(
      '[mengirim gambar] ini modemnya',
    );
    expect(describeMessage({ type: 'document', text: null, filename: 'bukti.pdf' })).toBe(
      '[mengirim berkas "bukti.pdf"]',
    );
    expect(describeMessage({ type: 'interactive', text: null, interactiveTitle: 'Tagihan' })).toBe(
      'Tagihan',
    );
  });

  it('zona waktu tidak dikenal → Asia/Jakarta', () => {
    expect(currentTimeNote(new Date('2026-12-25T02:30:00Z'), 'Bukan/Zona')).toContain(
      '(Asia/Jakarta)',
    );
  });
});
