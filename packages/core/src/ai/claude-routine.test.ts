import { randomBytes } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createSecretBox } from '../crypto';
import { Secret } from '../secret';
import {
  fireClaudeRoutine,
  openClaudeTriggerToken,
  sealClaudeTriggerToken,
} from './claude-routine';
import { startFakeClaude, type FakeClaude } from './testing/fake-claude';

const TOKEN = `sk-ant-oat01-${'r'.repeat(40)}`;
let claude: FakeClaude;
beforeAll(async () => {
  claude = await startFakeClaude();
});
beforeEach(() => claude.reset());
afterAll(() => claude.close());

const fire = (overrides: Partial<Parameters<typeof fireClaudeRoutine>[0]> = {}) =>
  fireClaudeRoutine({
    routineId: 'trig_01ABCDEFGH',
    token: new Secret(TOKEN),
    waiting: 3,
    baseUrl: claude.url,
    ...overrides,
  });

describe('memanggil tugas Claude', () => {
  it('mengirim jumlah chat saja dan mengembalikan tautan sesinya', async () => {
    expect(await fire()).toEqual({
      code: 'ok',
      sessionUrl: 'https://claude.ai/code/session_tiruan1',
      retryAfterSeconds: null,
    });
    expect(claude.fires).toEqual([
      {
        routineId: 'trig_01ABCDEFGH',
        token: TOKEN,
        text: 'Ada 3 chat pelanggan yang menunggu balasan.',
      },
    ]);
  });

  it('memetakan status ke kode tetap, tanpa mengulang sendiri', async () => {
    for (const [status, code] of [
      [400, 'paused'],
      [401, 'invalid_token'],
      [403, 'no_permission'],
      [404, 'not_found'],
      [418, 'unknown'],
      [500, 'unreachable'],
      [503, 'unreachable'],
    ] as const) {
      claude.fireAnswer = { status };
      expect((await fire()).code, String(status)).toBe(code);
    }
    expect(claude.fires).toHaveLength(7);
    claude.fireAnswer = { status: 429, retryAfter: 900 };
    expect(await fire()).toMatchObject({ code: 'rate_limited', retryAfterSeconds: 900 });
    claude.fireAnswer = { status: 429, retryAfter: 999_999 };
    expect((await fire()).retryAfterSeconds).toBe(3_600);
  });

  it('server mati dan ID tugas yang aneh tidak melempar galat', async () => {
    expect((await fire({ baseUrl: 'http://127.0.0.1:9' })).code).toBe('unreachable');
    expect((await fire({ routineId: 'trig_01ABCDEFGH/../../x' })).code).toBe('not_found');
    expect(claude.fires).toHaveLength(0);
  });

  it('token terenkripsi hanya terbuka untuk organisasinya', () => {
    const box = createSecretBox(new Secret(randomBytes(32)));
    const sealed = sealClaudeTriggerToken(box, 'org-a', TOKEN);
    expect(sealed).not.toContain(TOKEN);
    expect(openClaudeTriggerToken(box, 'org-a', sealed).reveal()).toBe(TOKEN);
    expect(() => openClaudeTriggerToken(box, 'org-b', sealed)).toThrow();
  });
});
