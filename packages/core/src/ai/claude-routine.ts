import { claudeRoutineIdFromUrl, type ClaudeFireCode } from '@balesin/shared';
import { z } from 'zod';

import type { SecretBox } from '../crypto';
import { Secret } from '../secret';

/**
 * Memanggil tugas milik pengguna di claude.ai (pemicu API resmi "routines /fire"): tugas itu berjalan
 * di akun Claude pengguna, membuka Balesin lewat konektor MCP, lalu membalas dengan skill-nya.
 *
 * - Token hanya bisa memicu SATU tugas (bukan login claude.ai) dan disimpan terenkripsi.
 * - Host tetap api.anthropic.com; alamat disusun dari ID tugas, tidak pernah dari isian pengguna.
 * - Tidak diulang otomatis: setiap panggilan yang diterima membuat sesi baru.
 * - Yang dikirim hanya jumlah chat. Isi chat, nama, dan nomor pelanggan tidak pernah ikut.
 */
export const CLAUDE_TRIGGER_TOKEN_PURPOSE = 'claude_app.trigger_token';

const contextOf = (organizationId: string) => ({
  organizationId,
  purpose: CLAUDE_TRIGGER_TOKEN_PURPOSE,
  subjectId: organizationId,
});

export function sealClaudeTriggerToken(
  box: SecretBox,
  organizationId: string,
  plaintext: string,
): string {
  return box.encrypt(plaintext, contextOf(organizationId));
}

export function openClaudeTriggerToken(
  box: SecretBox,
  organizationId: string,
  sealed: string,
): Secret<string> {
  return new Secret(box.decrypt(sealed, contextOf(organizationId)));
}

export interface ClaudeFireResult {
  code: ClaudeFireCode;
  /** Tautan sesi di claude.ai (hanya pemilik akun yang bisa membukanya). */
  sessionUrl: string | null;
  /** Dari `Retry-After` saat batas panggilan tercapai. */
  retryAfterSeconds: number | null;
}

const API_URL = 'https://api.anthropic.com';
const responseSchema = z.object({ claude_code_session_url: z.string() });
const SESSION_URL = /^https:\/\/claude\.ai\/code\/[A-Za-z0-9_/-]{1,200}$/;

function codeOf(status: number): ClaudeFireCode {
  if (status === 401) return 'invalid_token';
  if (status === 403) return 'no_permission';
  if (status === 404) return 'not_found';
  // Isi permintaan selalu sah, jadi 400 berarti tugasnya dijeda.
  if (status === 400) return 'paused';
  if (status === 429) return 'rate_limited';
  return status >= 500 ? 'unreachable' : 'unknown';
}

export async function fireClaudeRoutine(input: {
  routineId: string;
  token: Secret<string>;
  waiting: number;
  /** HANYA tes: server tiruan di loopback. */
  baseUrl?: string | undefined;
  timeoutMs?: number;
}): Promise<ClaudeFireResult> {
  const failed = (code: ClaudeFireCode): ClaudeFireResult => ({
    code,
    sessionUrl: null,
    retryAfterSeconds: null,
  });
  const path = `/v1/claude_code/routines/${input.routineId}/fire`;
  if (claudeRoutineIdFromUrl(`${API_URL}${path}`) !== input.routineId) return failed('not_found');
  let response: Response;
  try {
    response = await fetch(`${input.baseUrl ?? API_URL}${path}`, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(input.timeoutMs ?? 20_000),
      headers: {
        authorization: `Bearer ${input.token.reveal()}`,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        text: `Ada ${String(input.waiting)} chat pelanggan yang menunggu balasan.`,
      }),
    });
  } catch {
    // Galat fetch bisa memuat alamat/header; hanya kodenya yang diteruskan.
    return failed('unreachable');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    const wait = Number(response.headers.get('retry-after'));
    return {
      code: codeOf(response.status),
      sessionUrl: null,
      retryAfterSeconds: Number.isFinite(wait) && wait > 0 ? Math.min(wait, 3_600) : null,
    };
  }
  const parsed = responseSchema.safeParse(await response.json().catch(() => null));
  const url = parsed.success ? parsed.data.claude_code_session_url : '';
  return { code: 'ok', sessionUrl: SESSION_URL.test(url) ? url : null, retryAfterSeconds: null };
}
