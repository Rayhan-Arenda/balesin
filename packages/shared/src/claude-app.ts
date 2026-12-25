import { z } from 'zod';

import type { ApiKeyScope } from './api-keys';
import { isoDateTimeSchema } from './fields';
import { identityConfirmationSchema } from './identity';

/**
 * Sambungan aplikasi Claude (docs/KONTRAK-API-AI-AGENT.md "Aplikasi Claude"): Claude milik pengguna
 * (langganan Pro/Max/Ultra/Team) MEMBUKA Balesin lewat konektor MCP, memakai skill di akun Claude-nya.
 * Balesin tidak pernah memegang login claude.ai — aturan Anthropic melarang aplikasi lain memakainya.
 *
 * - Satu sambungan per organisasi = satu API key Balesin khusus, hanya untuk `/api/mcp`.
 * - Panggilan otomatis (opsional): Balesin memicu tugas milik pengguna di claude.ai lewat "Fire URL"
 *   resminya saat ada chat menunggu. Yang dikirim hanya jumlah chat, tidak pernah isinya.
 */
export const CLAUDE_APP_MODES = ['read', 'suggest', 'reply'] as const;
export const claudeAppModeSchema = z.enum(CLAUDE_APP_MODES, { error: 'Pilih izin untuk Claude.' });
export type ClaudeAppMode = z.infer<typeof claudeAppModeSchema>;

/** Scope API key Balesin per izin; juga menentukan alat MCP yang ditawarkan. */
export const CLAUDE_APP_SCOPES: Readonly<Record<ClaudeAppMode, readonly ApiKeyScope[]>> = {
  read: ['messages:read'],
  suggest: ['messages:read', 'conversations:write'],
  reply: ['messages:send', 'conversations:write'],
};

export const CLAUDE_APP_KEY_NAME = 'Claude';
/** Alamat konektor MCP (di luar `/api/v1`: dipakai Claude, bukan web). */
export const CLAUDE_MCP_ROUTE = '/api/mcp';

/**
 * Batas Claude untuk satu tugas: 30 panggilan per jam. Disisakan satu untuk tombol "Run now".
 * Paruh pertama dipakai segera, sisanya dijarangkan supaya jam sibuk tidak kehabisan di menit awal.
 */
export const CLAUDE_FIRE_LIMITS = {
  perHour: 29,
  burst: 15,
  burstGapSeconds: 15,
  steadyGapSeconds: 180,
} as const;

/** Hasil panggilan ke tugas Claude. */
export const CLAUDE_FIRE_CODES = [
  'ok',
  'invalid_token',
  'no_permission',
  'not_found',
  'paused',
  'rate_limited',
  'unreachable',
  'unknown',
] as const;
export type ClaudeFireCode = (typeof CLAUDE_FIRE_CODES)[number];
export const CLAUDE_FIRE_MESSAGES: Readonly<Record<ClaudeFireCode, string>> = {
  ok: 'Tugas Claude berhasil dipanggil.',
  invalid_token: 'Token ditolak Claude. Buat token baru di tugas itu, lalu simpan lagi.',
  no_permission: 'Akun Claude ini belum boleh memakai tugas terjadwal. Periksa paketnya.',
  not_found: 'Tugas Claude tidak ditemukan. Salin ulang Fire URL-nya.',
  paused: 'Tugas Claude sedang dijeda. Aktifkan lagi di claude.ai/code/routines.',
  rate_limited: 'Batas panggilan Claude per jam tercapai. Dicoba lagi otomatis.',
  unreachable: 'Server belum bisa menghubungi Claude. Dicoba lagi otomatis.',
  unknown: 'Claude menolak panggilan. Periksa tugasnya di claude.ai/code/routines.',
};
/** Tidak akan sembuh sendiri: panggilan otomatis dimatikan dan chat diserahkan ke tim. */
export function isPermanentFireFailure(code: ClaudeFireCode): boolean {
  return !['ok', 'rate_limited', 'unreachable'].includes(code);
}

const FIRE_URL =
  /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/(trig_[A-Za-z0-9]{8,64})\/fire$/;

/** ID tugas dari Fire URL; hanya ID yang disimpan, alamatnya disusun ulang oleh server. */
export function claudeRoutineIdFromUrl(url: string): string | null {
  return FIRE_URL.exec(url.trim())?.[1] ?? null;
}

export const claudeAppInputSchema = z.object({
  mode: claudeAppModeSchema,
  channelIds: z
    .array(z.uuid())
    .min(1, 'Pilih minimal satu channel.')
    .max(100)
    .transform((ids) => [...new Set(ids)]),
  hidePhone: z.boolean(),
});
export type ClaudeAppInput = z.infer<typeof claudeAppInputSchema>;
export const updateClaudeAppRequestSchema = claudeAppInputSchema.extend({
  confirmation: identityConfirmationSchema.optional(),
});
export type UpdateClaudeAppRequest = z.input<typeof updateClaudeAppRequestSchema>;

export const claudeAppConfirmationRequestSchema = z.object({
  confirmation: identityConfirmationSchema.optional(),
});

export const claudeTriggerInputSchema = z.object({
  enabled: z.boolean(),
  /** Kosong = alamat & token lama tetap. */
  fireUrl: z
    .string()
    .trim()
    .refine((value) => claudeRoutineIdFromUrl(value) !== null, {
      error:
        'Salin Fire URL dari Claude, bentuknya https://api.anthropic.com/v1/claude_code/…/fire.',
    })
    .optional(),
  token: z
    .string()
    .trim()
    .regex(/^sk-ant-oat01-[A-Za-z0-9_-]{8,400}$/, 'Token tugas Claude diawali "sk-ant-oat01-".')
    .optional(),
});
export const updateClaudeTriggerRequestSchema = claudeTriggerInputSchema.extend({
  confirmation: identityConfirmationSchema.optional(),
});
export type UpdateClaudeTriggerRequest = z.infer<typeof updateClaudeTriggerRequestSchema>;

export const claudeFireRunSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['auto', 'test']),
  /** Chat yang menunggu saat Claude dipanggil. */
  waiting: z.number().int(),
  /** `null` = sedang dipanggil. */
  code: z.enum(CLAUDE_FIRE_CODES).nullable(),
  sessionUrl: z.string().nullable(),
  createdAt: isoDateTimeSchema,
});
export type ClaudeFireRun = z.infer<typeof claudeFireRunSchema>;

export const claudeAppSchema = z.object({
  /** Alamat konektor untuk ditempel di Claude. */
  serverUrl: z.string(),
  /** `false` = alamat lokal/tanpa HTTPS: claude.ai tidak bisa menjangkaunya, Claude Code bisa. */
  reachable: z.boolean(),
  connection: z
    .object({
      mode: claudeAppModeSchema,
      channelIds: z.array(z.uuid()),
      hidePhone: z.boolean(),
      keyPrefix: z.string(),
      /** API key-nya masih berlaku (bisa dicabut dari Pengaturan → API key). */
      keyActive: z.boolean(),
      /** Terakhir Claude membuka Balesin; `null` = belum pernah. */
      lastUsedAt: isoDateTimeSchema.nullable(),
      /** Balasan Claude lewat sambungan ini, 7 hari terakhir. */
      replies: z.number().int(),
    })
    .nullable(),
  trigger: z.object({
    enabled: z.boolean(),
    /** 4 karakter terakhir token; `null` = belum diisi. */
    tokenTail: z.string().nullable(),
    lastCode: z.enum(CLAUDE_FIRE_CODES).nullable(),
    runs: z.array(claudeFireRunSchema),
  }),
});
export type ClaudeApp = z.infer<typeof claudeAppSchema>;
export const claudeAppResponseSchema = z.object({
  app: claudeAppSchema,
  /** API key utuh, hanya sekali saat dibuat/diganti. */
  secret: z.string().nullable(),
});
export type ClaudeAppResponse = z.infer<typeof claudeAppResponseSchema>;

export const claudeFireTestResponseSchema = z.object({
  ok: z.boolean(),
  code: z.enum(CLAUDE_FIRE_CODES),
  message: z.string(),
  sessionUrl: z.string().nullable(),
});
export type ClaudeFireTestResponse = z.infer<typeof claudeFireTestResponseSchema>;
