import Anthropic from '@anthropic-ai/sdk';
import type { AiConnectionCode, AiHandoffReason, AiModel, AiSpeed } from '@balesin/shared';
import { z } from 'zod';

import type { SecretBox } from '../crypto';
import { Secret } from '../secret';
import {
  buildAgentSystemPrompt,
  currentTimeNote,
  toClaudeTurns,
  type AgentPromptConfig,
  type AgentTurn,
} from './prompt';

/**
 * Panggilan Claude untuk agent (dipakai worker untuk chat pelanggan dan api untuk uji coba).
 *
 * - Host tetap api.anthropic.com lewat SDK resmi; `baseURL` HANYA tes (server tiruan loopback).
 * - Keluaran terstruktur `{action, message, reason}`; apa pun yang tidak lolos skema, ditolak, atau
 *   terpotong → SERAH TERIMA, tidak pernah dikirim mentah ke pelanggan.
 * - Galat dipetakan ke kode tetap: pesan galat SDK tidak pernah diteruskan ke log/UI.
 */

export const AI_API_KEY_PURPOSE = 'ai_settings.api_key';

export function sealAiApiKey(box: SecretBox, organizationId: string, plaintext: string): string {
  return box.encrypt(plaintext, {
    organizationId,
    purpose: AI_API_KEY_PURPOSE,
    subjectId: organizationId,
  });
}

/** Melempar `SecretDecryptionError` bila kunci/konteks/data tidak cocok. */
export function openAiApiKey(
  box: SecretBox,
  organizationId: string,
  sealed: string,
): Secret<string> {
  return new Secret(
    box.decrypt(sealed, {
      organizationId,
      purpose: AI_API_KEY_PURPOSE,
      subjectId: organizationId,
    }),
  );
}

const CLAUDE_API_URL = 'https://api.anthropic.com';

export interface ClaudeOptions {
  apiKey: Secret<string>;
  /** HANYA tes: server Claude tiruan di loopback. */
  baseUrl?: string | undefined;
  timeoutMs?: number;
  maxRetries?: number;
}

function clientOf(options: ClaudeOptions): Anthropic {
  return new Anthropic({
    apiKey: options.apiKey.reveal(),
    // Jangan pernah memakai kredensial lain dari lingkungan server.
    authToken: null,
    // Selalu eksplisit: SDK memakai ANTHROPIC_BASE_URL dari lingkungan bila ini kosong.
    baseURL: options.baseUrl ?? CLAUDE_API_URL,
    timeout: options.timeoutMs ?? 60_000,
    maxRetries: options.maxRetries ?? 1,
    logLevel: 'off',
  });
}

/** Galat Claude → kode tetap. `retryable` = layak diulang antrean. */
export function claudeErrorCode(error: unknown): { code: AiConnectionCode; retryable: boolean } {
  if (error instanceof Anthropic.AuthenticationError)
    return { code: 'invalid_key', retryable: false };
  if (error instanceof Anthropic.PermissionDeniedError) {
    return { code: 'no_permission', retryable: false };
  }
  if (error instanceof Anthropic.NotFoundError) {
    return { code: 'model_unavailable', retryable: false };
  }
  if (error instanceof Anthropic.RateLimitError) return { code: 'rate_limited', retryable: true };
  if (error instanceof Anthropic.APIConnectionError)
    return { code: 'unreachable', retryable: true };
  if (error instanceof Anthropic.APIError) {
    if (error.status === 402) return { code: 'no_credit', retryable: false };
    const status = typeof error.status === 'number' ? error.status : 0;
    return { code: status >= 500 ? 'unreachable' : 'unknown', retryable: status >= 500 };
  }
  return { code: 'unknown', retryable: false };
}

/** Periksa kunci tanpa biaya: ambil data satu model. */
export async function testClaudeConnection(
  options: ClaudeOptions,
  model: AiModel,
): Promise<AiConnectionCode> {
  try {
    await clientOf({ timeoutMs: 15_000, ...options }).models.retrieve(model);
    return 'ok';
  } catch (error) {
    return claudeErrorCode(error).code;
  }
}

const MODEL_REASONS = [
  'customer_request',
  'not_in_knowledge',
  'needs_action',
  'complaint',
] as const satisfies readonly AiHandoffReason[];

const decisionSchema = z.object({
  action: z.enum(['reply', 'handoff']),
  message: z.string(),
  reason: z.enum(['none', ...MODEL_REASONS]),
});
const DECISION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['reply', 'handoff'] },
    message: { type: 'string', description: 'Teks untuk pelanggan.' },
    reason: { type: 'string', enum: ['none', ...MODEL_REASONS] },
  },
  required: ['action', 'message', 'reason'],
  additionalProperties: false,
};

const EFFORT: Readonly<Record<AiSpeed, 'low' | 'medium' | 'high'>> = {
  fast: 'low',
  balanced: 'medium',
  thorough: 'high',
};

export interface AgentReplyInput extends AgentPromptConfig {
  model: AiModel;
  speed: AiSpeed;
  turns: readonly AgentTurn[];
  customerName: string | null;
  now: Date;
  timeZone: string;
  /** Batas teks satu pesan di channel ini. */
  maxTextLength: number;
}

export interface AgentUsage {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
}

export type AgentDecision =
  | { action: 'reply'; text: string; usage: AgentUsage }
  | { action: 'handoff'; text: string | null; reason: AiHandoffReason; usage: AgentUsage };

/** Potong di batas kalimat/kata supaya pesan tidak putus di tengah kata. */
export function clampText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. ') + 1, cut.lastIndexOf(' '));
  return `${cut.slice(0, at > max / 2 ? at : cut.length).trimEnd()}…`;
}

/** Satu giliran agent. Melempar galat SDK (petakan dengan `claudeErrorCode`). */
export async function generateAgentReply(
  options: ClaudeOptions,
  input: AgentReplyInput,
): Promise<AgentDecision> {
  // Haiku tidak punya model pengganti di sisi server; penolakan di sana langsung ke tim.
  const withFallback = input.model !== 'claude-haiku-5-5';
  const response = await clientOf(options).beta.messages.create({
    model: input.model,
    max_tokens: 16_000,
    ...(withFallback
      ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
      : {}),
    output_config: {
      effort: EFFORT[input.speed],
      format: { type: 'json_schema', schema: DECISION_JSON_SCHEMA },
    },
    system: [
      {
        type: 'text',
        text: buildAgentSystemPrompt(input),
        cache_control: { type: 'ephemeral' },
      },
    ],
    messages: [
      ...toClaudeTurns(input.turns, input.customerName),
      { role: 'system', content: currentTimeNote(input.now, input.timeZone) },
    ],
  });
  const cached = response.usage.cache_read_input_tokens ?? 0;
  const usage: AgentUsage = {
    inputTokens:
      response.usage.input_tokens + cached + (response.usage.cache_creation_input_tokens ?? 0),
    cachedTokens: cached,
    outputTokens: response.usage.output_tokens,
  };
  if (response.stop_reason === 'refusal') {
    return { action: 'handoff', text: null, reason: 'refused', usage };
  }
  if (response.stop_reason !== 'end_turn') {
    return { action: 'handoff', text: null, reason: 'failed', usage };
  }
  const last = response.content.filter((block) => block.type === 'text').at(-1);
  let raw: unknown = null;
  try {
    raw = JSON.parse(last?.text ?? '');
  } catch {
    // Dibiarkan `null`: gagal skema di bawah → serah terima.
  }
  const parsed = decisionSchema.safeParse(raw);
  if (!parsed.success) return { action: 'handoff', text: null, reason: 'failed', usage };
  // Karakter NUL ditolak Postgres & channel.
  const text = clampText(parsed.data.message.replaceAll('\u0000', '').trim(), input.maxTextLength);
  if (parsed.data.action === 'handoff') {
    return {
      action: 'handoff',
      text: text === '' ? null : text,
      reason: parsed.data.reason === 'none' ? 'needs_action' : parsed.data.reason,
      usage,
    };
  }
  if (text === '') return { action: 'handoff', text: null, reason: 'failed', usage };
  return { action: 'reply', text, usage };
}
