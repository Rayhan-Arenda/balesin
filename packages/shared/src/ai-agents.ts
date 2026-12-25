import { z } from 'zod';

import { CHANNEL_TYPES } from './channels';

import { isoDateTimeSchema } from './fields';
import { identityConfirmationSchema } from './identity';

/**
 * AI Agent (docs/KONTRAK-API-AI-AGENT.md): Claude membalas chat pelanggan langsung dari Balesin,
 * tanpa n8n. Melengkapi bot eksternal (`bot.ts`) — aturan percakapan sama: status `bot`, jam kerja
 * bot, batas waktu, serah terima ke tim. Izin semua rute: `integrations.manage`.
 *
 * - Kunci API Claude satu per organisasi, terenkripsi, tidak pernah dikirim balik (hanya ekornya).
 * - Satu channel dijawab paling banyak SATU agent (`channels.ai_agent_id`).
 * - Agent hanya bisa membalas teks atau menyerahkan chat; tidak punya alat lain, jadi isi pesan
 *   pelanggan tidak bisa membuatnya melakukan aksi di Balesin.
 */

/** Model yang boleh dipilih. Urutan = urutan tampil; yang pertama = bawaan. */
export const AI_MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'] as const;
export const aiModelSchema = z.enum(AI_MODELS, { error: 'Pilih model Claude.' });
export type AiModel = z.infer<typeof aiModelSchema>;
export const AI_MODEL_LABELS: Readonly<Record<AiModel, string>> = {
  'claude-opus-5-6': 'Claude Opus 5.6',
  'claude-sonnet-5-6': 'Claude Sonnet 5.6',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
};

/** Seberapa lama Claude berpikir sebelum menjawab (`output_config.effort`). */
export const AI_SPEEDS = ['fast', 'balanced', 'thorough'] as const;
export type AiSpeed = (typeof AI_SPEEDS)[number];
export const AI_TONES = ['professional', 'friendly', 'casual'] as const;
export type AiTone = (typeof AI_TONES)[number];
export const AI_REPLY_LENGTHS = ['short', 'medium', 'detailed'] as const;
export type AiReplyLength = (typeof AI_REPLY_LENGTHS)[number];

export const AI_AGENT_LIMITS = {
  agentsPerOrganization: 20,
  name: 50,
  description: 2_000,
  skill: 60_000,
  documents: 10,
  documentTitle: 120,
  documentContent: 100_000,
  /** Total isi skill + berkas pendukung: ikut dikirim di setiap balasan (biaya & kecepatan). */
  knowledgeTotal: 200_000,
  handoffKeywords: 20,
  handoffKeyword: 40,
  handoffMessage: 500,
  /** Batas OPSIONAL: bawaannya tanpa batas. */
  maxReplies: { min: 1, max: 500 },
  dailyReplies: { min: 1, max: 1_000_000 },
  /** Pengaman dua bot saling membalas: sebanyak ini balasan dalam `loopMinutes` = serahkan ke tim. */
  loopReplies: 20,
  loopMinutes: 10,
  testMessages: 20,
  testMessage: 2_000,
} as const;

const L = AI_AGENT_LIMITS;

// ── Koneksi Claude ──────────────────────────────────────────────────────────

/** Hasil pemeriksaan kunci terakhir. */
export const AI_CONNECTION_CODES = [
  'ok',
  'invalid_key',
  'no_permission',
  'no_credit',
  'rate_limited',
  'model_unavailable',
  'unreachable',
  'unknown',
] as const;
export type AiConnectionCode = (typeof AI_CONNECTION_CODES)[number];
export const AI_CONNECTION_MESSAGES: Readonly<Record<AiConnectionCode, string>> = {
  ok: 'Claude terhubung dan siap dipakai.',
  invalid_key: 'API key ditolak. Salin ulang dari Claude Console, lalu simpan lagi.',
  no_permission: 'API key ini tidak punya izin memakai Claude. Periksa workspace key-nya.',
  no_credit: 'Saldo Claude Console habis atau pembayarannya bermasalah.',
  rate_limited: 'Batas pemakaian Claude tercapai. Coba lagi beberapa saat lagi.',
  model_unavailable: 'Model ini belum tersedia untuk akun Claude kamu. Pilih model lain.',
  unreachable: 'Server belum bisa menghubungi Claude. Periksa koneksi internet server.',
  unknown: 'Claude menolak permintaan. Coba lagi, atau periksa Claude Console.',
};

export const aiSettingsSchema = z.object({
  connected: z.boolean(),
  /** 4 karakter terakhir kunci. */
  apiKeyTail: z.string().nullable(),
  /** `null` = tanpa batas. */
  dailyReplyLimit: z.number().int().nullable(),
  /** Balasan agent dalam 24 jam terakhir. */
  repliesLast24h: z.number().int(),
  lastTestCode: z.enum(AI_CONNECTION_CODES).nullable(),
  lastTestedAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema.nullable(),
});
export type AiSettings = z.infer<typeof aiSettingsSchema>;
export const aiSettingsResponseSchema = z.object({ settings: aiSettingsSchema });

export const aiApiKeySchema = z
  .string({ error: 'Isi API key Claude.' })
  .trim()
  .regex(
    // `oat` = token langganan claude.ai: Anthropic melarangnya dipakai aplikasi lain.
    /^sk-ant-(?!admin|oat)[A-Za-z0-9_-]{20,300}$/,
    'API key Claude diawali "sk-ant-api". Buat di Claude Console → API keys.',
  );

const dailyReplyLimitSchema = z
  .number({ error: 'Isi batas balasan per hari.' })
  .int('Isi angka bulat.')
  .min(L.dailyReplies.min, 'Minimal 1 balasan per hari.')
  .max(L.dailyReplies.max, 'Maksimal 1.000.000 balasan per hari.')
  .nullable();

export const updateAiSettingsRequestSchema = z.object({
  /** Kosong = kunci lama tetap. */
  apiKey: aiApiKeySchema.optional(),
  dailyReplyLimit: dailyReplyLimitSchema,
  confirmation: identityConfirmationSchema.optional(),
});
export type UpdateAiSettingsRequest = z.infer<typeof updateAiSettingsRequestSchema>;

export const deleteAiSettingsRequestSchema = z.object({
  confirmation: identityConfirmationSchema.optional(),
});

export const aiConnectionTestResponseSchema = z.object({
  ok: z.boolean(),
  code: z.enum(AI_CONNECTION_CODES),
  message: z.string(),
});
export type AiConnectionTestResponse = z.infer<typeof aiConnectionTestResponseSchema>;

// ── Agent ───────────────────────────────────────────────────────────────────

export const aiAgentDocumentSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Isi nama berkas.')
    .max(L.documentTitle, `Nama berkas maksimal ${String(L.documentTitle)} karakter.`),
  content: z
    .string()
    .trim()
    .min(1, 'Berkas ini kosong.')
    .max(L.documentContent, 'Satu berkas maksimal 100.000 karakter.'),
});
export type AiAgentDocument = z.infer<typeof aiAgentDocumentSchema>;

const handoffKeywordsSchema = z
  .array(
    z
      .string()
      .trim()
      .min(2, 'Kata kunci minimal 2 karakter.')
      .max(L.handoffKeyword, `Kata kunci maksimal ${String(L.handoffKeyword)} karakter.`),
  )
  .max(L.handoffKeywords, `Maksimal ${String(L.handoffKeywords)} kata kunci.`)
  .transform((words) => [...new Set(words.map((word) => word.toLocaleLowerCase('id')))]);

export const aiAgentInputSchema = z
  .object({
    name: z
      .string({ error: 'Isi nama agent.' })
      .trim()
      .min(1, 'Isi nama agent.')
      .max(L.name, `Nama maksimal ${String(L.name)} karakter.`),
    /** Tugas & siapa agent ini, mis. "CS internet rumah, bantu gangguan dan tagihan". */
    description: z
      .string({ error: 'Isi tugas agent.' })
      .trim()
      .min(1, 'Isi tugas agent.')
      .max(L.description, 'Tugas maksimal 2.000 karakter.'),
    enabled: z.boolean(),
    model: aiModelSchema,
    speed: z.enum(AI_SPEEDS),
    tone: z.enum(AI_TONES),
    replyLength: z.enum(AI_REPLY_LENGTHS),
    /** Isi SKILL.md: cara kerja, aturan, dan jawaban baku. */
    skill: z.string().trim().max(L.skill, 'Skill maksimal 60.000 karakter.'),
    documents: z
      .array(aiAgentDocumentSchema)
      .max(L.documents, `Maksimal ${String(L.documents)} berkas pendukung.`),
    handoffKeywords: handoffKeywordsSchema,
    /** Dikirim ke pelanggan saat chat diserahkan ke tim. Kosong = kalimat dari Claude. */
    handoffMessage: z
      .string()
      .trim()
      .max(L.handoffMessage, 'Pesan serah terima maksimal 500 karakter.')
      .transform((value) => (value === '' ? null : value))
      .nullable(),
    /** Setelah sebanyak ini balasan dalam satu percakapan, chat diserahkan ke tim. `null` = tanpa batas. */
    maxReplies: z
      .number({ error: 'Isi batas balasan per chat.' })
      .int('Isi angka bulat.')
      .min(L.maxReplies.min, 'Minimal 1 balasan.')
      .max(L.maxReplies.max, 'Maksimal 500 balasan.')
      .nullable(),
    /** Channel yang dijawab agent ini. */
    channelIds: z.array(z.uuid()).max(100),
  })
  .superRefine((value, context) => {
    const total =
      value.skill.length + value.documents.reduce((sum, item) => sum + item.content.length, 0);
    if (total > L.knowledgeTotal) {
      context.addIssue({
        code: 'custom',
        path: ['documents'],
        message: 'Skill dan berkas pendukung digabung maksimal 200.000 karakter.',
      });
    }
  });
export type AiAgentInput = z.infer<typeof aiAgentInputSchema>;

const channelRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(CHANNEL_TYPES),
});

export const aiAgentSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  model: aiModelSchema,
  channels: z.array(channelRefSchema),
  /** 7 hari terakhir. */
  stats: z.object({
    replies: z.number().int(),
    handoffs: z.number().int(),
    failures: z.number().int(),
  }),
  updatedAt: isoDateTimeSchema,
  updatedByName: z.string().nullable(),
});
export type AiAgentSummary = z.infer<typeof aiAgentSummarySchema>;

/** Bot n8n/eksternal = endpoint webhook yang melanggan pesan masuk (tanpa entitas baru). */
export const externalBotSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  host: z.string(),
  format: z.enum(['native', 'mobichat']),
  enabled: z.boolean(),
});
export type ExternalBot = z.infer<typeof externalBotSchema>;

export const aiAgentListResponseSchema = z.object({
  agents: z.array(aiAgentSummarySchema),
  externalBots: z.array(externalBotSchema),
  /** Semua channel aktif, supaya layar bisa menunjukkan channel mana dijawab siapa. */
  channels: z.array(
    channelRefSchema.extend({
      agentId: z.uuid().nullable(),
      /** Dibuka lewat aplikasi Claude (`claude-app.ts`). */
      claudeApp: z.boolean(),
      botEnabled: z.boolean(),
    }),
  ),
});
export type AiAgentListResponse = z.infer<typeof aiAgentListResponseSchema>;

export const aiAgentSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  model: aiModelSchema,
  speed: z.enum(AI_SPEEDS),
  tone: z.enum(AI_TONES),
  replyLength: z.enum(AI_REPLY_LENGTHS),
  skill: z.string(),
  documents: z.array(z.object({ title: z.string(), content: z.string() })),
  handoffKeywords: z.array(z.string()),
  handoffMessage: z.string().nullable(),
  maxReplies: z.number().int().nullable(),
  channelIds: z.array(z.uuid()),
  updatedAt: isoDateTimeSchema,
});
export type AiAgent = z.infer<typeof aiAgentSchema>;
export const aiAgentResponseSchema = z.object({ agent: aiAgentSchema });
export const aiAgentIdParamsSchema = z.object({ agentId: z.string() });

// ── Uji coba ────────────────────────────────────────────────────────────────

/** Alasan chat diserahkan ke tim (dari Claude atau dari aturan Balesin). */
export const AI_HANDOFF_REASONS = [
  'customer_request',
  'not_in_knowledge',
  'needs_action',
  'complaint',
  'keyword',
  'max_replies',
  'daily_limit',
  'loop',
  'unsupported_message',
  'refused',
  'agent_unavailable',
  'failed',
] as const;
export type AiHandoffReason = (typeof AI_HANDOFF_REASONS)[number];
export const AI_HANDOFF_REASON_LABELS: Readonly<Record<AiHandoffReason, string>> = {
  customer_request: 'Pelanggan minta bicara dengan tim',
  not_in_knowledge: 'Jawabannya tidak ada di skill',
  needs_action: 'Butuh tindakan tim',
  complaint: 'Keluhan yang perlu ditangani tim',
  keyword: 'Kata kunci serah terima',
  max_replies: 'Batas balasan per chat tercapai',
  daily_limit: 'Batas balasan harian tercapai',
  loop: 'Balasan beruntun terlalu cepat, mungkin lawan bicaranya bot',
  unsupported_message: 'Pesan berupa gambar, suara, atau berkas',
  refused: 'Claude tidak bisa menjawab pesan ini',
  agent_unavailable: 'Agent dimatikan atau Claude terputus',
  failed: 'Claude gagal menjawab',
};

export const testAiAgentRequestSchema = z.object({
  /** Isi formulir yang sedang diedit: bisa dicoba sebelum disimpan. */
  agent: aiAgentInputSchema,
  messages: z
    .array(
      z.object({
        role: z.enum(['customer', 'agent']),
        text: z.string().trim().min(1, 'Tulis pesan uji.').max(L.testMessage),
      }),
    )
    .min(1, 'Tulis pesan uji.')
    .max(L.testMessages, 'Mulai ulang uji coba untuk menulis pesan lagi.')
    .refine((messages) => messages.at(-1)?.role === 'customer', {
      error: 'Pesan terakhir harus dari pelanggan.',
    }),
});
export type TestAiAgentRequest = z.infer<typeof testAiAgentRequestSchema>;

export const testAiAgentResponseSchema = z.object({
  action: z.enum(['reply', 'handoff']),
  text: z.string().nullable(),
  reason: z.enum(AI_HANDOFF_REASONS).nullable(),
  durationMs: z.number().int(),
});
export type TestAiAgentResponse = z.infer<typeof testAiAgentResponseSchema>;

/**
 * Kata kunci serah terima: cocok sebagai kata/frasa utuh, tanpa membedakan huruf besar. "cs" tidak
 * cocok di "acs", tetapi cocok di "mau ke CS dong".
 */
export function matchesHandoffKeyword(text: string, keywords: readonly string[]): boolean {
  const normalize = (value: string) =>
    ` ${value
      .toLocaleLowerCase('id')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()} `;
  const haystack = normalize(text);
  return keywords.some((keyword) => {
    const needle = normalize(keyword);
    return needle.trim() !== '' && haystack.includes(needle);
  });
}
