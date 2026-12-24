import { describe, expect, it } from 'vitest';

import { currentTimeNote, describeMessage, toClaudeTurns } from './prompt';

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
