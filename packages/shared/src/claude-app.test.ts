import { describe, expect, it } from 'vitest';

import { apiKeyHasScope } from './api-keys';
import {
  CLAUDE_APP_SCOPES,
  CLAUDE_FIRE_CODES,
  claudeAppInputSchema,
  claudeRoutineIdFromUrl,
  claudeTriggerInputSchema,
  isPermanentFireFailure,
} from './claude-app';

const url = 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABCDEFGH/fire';

describe('sambungan aplikasi Claude', () => {
  it('Fire URL: hanya alamat resmi Anthropic', () => {
    expect(claudeRoutineIdFromUrl(` ${url} `)).toBe('trig_01ABCDEFGH');
    for (const bad of [
      url.replace('api.anthropic.com', 'api.anthropic.com.jahat.example'),
      url.replace('https', 'http'),
      url.replace('api.', 'x@api.'),
      `${url}?a=1`,
      url.replace('trig_01ABCDEFGH', 'trig_01ABCDEFGH/../../x'),
      'http://127.0.0.1/v1/claude_code/routines/trig_01ABCDEFGH/fire',
    ]) {
      expect(claudeRoutineIdFromUrl(bad), bad).toBeNull();
    }
  });

  it('token tugas berbeda dari API key', () => {
    const parse = (token: string) => claudeTriggerInputSchema.safeParse({ enabled: true, token });
    expect(parse(`sk-ant-oat01-${'a'.repeat(30)}`).success).toBe(true);
    expect(parse(`sk-ant-api03-${'a'.repeat(30)}`).success).toBe(false);
  });

  it('izin baca dan saran tidak bisa mengirim pesan', () => {
    expect(apiKeyHasScope(CLAUDE_APP_SCOPES.read, 'messages:send')).toBe(false);
    expect(apiKeyHasScope(CLAUDE_APP_SCOPES.read, 'conversations:write')).toBe(false);
    expect(apiKeyHasScope(CLAUDE_APP_SCOPES.suggest, 'messages:send')).toBe(false);
    for (const scopes of Object.values(CLAUDE_APP_SCOPES)) {
      expect(apiKeyHasScope(scopes, 'messages:read')).toBe(true);
      expect(apiKeyHasScope(scopes, 'messages:initiate')).toBe(false);
      expect(apiKeyHasScope(scopes, 'contacts:write')).toBe(false);
    }
  });

  it('wajib memilih channel; kegagalan sementara tidak mematikan panggilan otomatis', () => {
    const input = { mode: 'read', channelIds: [], hidePhone: true };
    expect(claudeAppInputSchema.safeParse(input).success).toBe(false);
    expect(CLAUDE_FIRE_CODES.filter((code) => !isPermanentFireFailure(code))).toEqual([
      'ok',
      'rate_limited',
      'unreachable',
    ]);
  });
});
