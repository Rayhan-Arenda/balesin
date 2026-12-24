import {
  AI_AGENT_LIMITS,
  AI_CONNECTION_CODES,
  AI_HANDOFF_REASONS,
  AI_MODELS,
  AI_REPLY_LENGTHS,
  AI_SPEEDS,
  AI_TONES,
  type AiAgentDocument,
  type AiConnectionCode,
  type AiHandoffReason,
  type AiModel,
  type AiReplyLength,
  type AiSpeed,
  type AiTone,
} from '@balesin/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAtColumn, idColumn, timestamptz, updatedAtColumn } from './columns';
import { organizations } from './organizations';
import { users } from './users';

const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Koneksi Claude per organisasi (docs/KONTRAK-API-AI-AGENT.md). Kunci API hanya tersimpan sebagai
 * hasil `SecretBox.encrypt` (tujuan `ai_settings.api_key`, subjek = organisasi); `api_key_tail`
 * untuk petunjuk tersamar di UI. Baris dihapus = koneksi diputus.
 */
export const aiSettings = pgTable(
  'ai_settings',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    apiKeyEncrypted: text('api_key_encrypted').notNull(),
    apiKeyTail: text('api_key_tail').notNull(),
    dailyReplyLimit: integer('daily_reply_limit')
      .notNull()
      .default(AI_AGENT_LIMITS.dailyReplies.default),
    lastTestCode: text('last_test_code').$type<AiConnectionCode>(),
    lastTestedAt: timestamptz('last_tested_at'),
    updatedByUserId: uuid('updated_by_user_id'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    foreignKey({
      name: 'ai_settings_organization_id_updated_by_user_id_fk',
      columns: [table.organizationId, table.updatedByUserId],
      foreignColumns: [users.organizationId, users.id],
    }).onDelete('restrict'),
    check(
      'ai_settings_daily_reply_limit_range',
      sql`${table.dailyReplyLimit} between ${sql.raw(String(AI_AGENT_LIMITS.dailyReplies.min))} and ${sql.raw(String(AI_AGENT_LIMITS.dailyReplies.max))}`,
    ),
    check(
      'ai_settings_last_test_code_valid',
      sql`${table.lastTestCode} is null or ${table.lastTestCode} in (${list(AI_CONNECTION_CODES)})`,
    ),
  ],
);

/**
 * Agent Claude. `skill` = isi SKILL.md, `documents` = berkas pendukung (teks). Channel yang dijawab
 * ada di `channels.ai_agent_id`. Hapus = HAPUS LUNAK (`deleted_at`, isi dikosongkan): pesan dan
 * catatan pemakaian tetap merujuk barisnya.
 */
export const aiAgents = pgTable(
  'ai_agents',
  {
    id: idColumn(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    name: text('name').notNull(),
    description: text('description').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    model: text('model').$type<AiModel>().notNull(),
    speed: text('speed').$type<AiSpeed>().notNull(),
    tone: text('tone').$type<AiTone>().notNull(),
    replyLength: text('reply_length').$type<AiReplyLength>().notNull(),
    skill: text('skill').notNull().default(''),
    documents: jsonb('documents').$type<AiAgentDocument[]>().notNull().default([]),
    handoffKeywords: text('handoff_keywords')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    handoffMessage: text('handoff_message'),
    maxReplies: integer('max_replies').notNull().default(AI_AGENT_LIMITS.maxReplies.default),
    updatedByUserId: uuid('updated_by_user_id'),
    deletedAt: timestamptz('deleted_at'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    unique('ai_agents_organization_id_id_unique').on(table.organizationId, table.id),
    uniqueIndex('ai_agents_organization_id_name_live_unique')
      .on(table.organizationId, sql`lower(${table.name})`)
      .where(sql`${table.deletedAt} is null`),
    foreignKey({
      name: 'ai_agents_organization_id_updated_by_user_id_fk',
      columns: [table.organizationId, table.updatedByUserId],
      foreignColumns: [users.organizationId, users.id],
    }).onDelete('restrict'),
    check(
      'ai_agents_name_length',
      sql`char_length(${table.name}) between 1 and ${sql.raw(String(AI_AGENT_LIMITS.name))}`,
    ),
    check('ai_agents_model_valid', sql`${table.model} in (${list(AI_MODELS)})`),
    check('ai_agents_speed_valid', sql`${table.speed} in (${list(AI_SPEEDS)})`),
    check('ai_agents_tone_valid', sql`${table.tone} in (${list(AI_TONES)})`),
    check('ai_agents_reply_length_valid', sql`${table.replyLength} in (${list(AI_REPLY_LENGTHS)})`),
    check(
      'ai_agents_max_replies_range',
      sql`${table.maxReplies} between ${sql.raw(String(AI_AGENT_LIMITS.maxReplies.min))} and ${sql.raw(String(AI_AGENT_LIMITS.maxReplies.max))}`,
    ),
  ],
);

/**
 * Satu baris per giliran agent (balasan / serah terima). TANPA isi pesan: hanya ID, hasil, token, dan
 * lama proses — dasar batas harian, statistik, dan penelusuran. `inbound_message_id` unik = satu
 * pesan pelanggan tidak pernah dijawab dua kali walau worker mengulang.
 */
export const aiAgentRuns = pgTable(
  'ai_agent_runs',
  {
    id: idColumn(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    agentId: uuid('agent_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    inboundMessageId: uuid('inbound_message_id').notNull(),
    replyMessageId: uuid('reply_message_id'),
    outcome: text('outcome').$type<'replied' | 'handoff'>().notNull(),
    reason: text('reason').$type<AiHandoffReason>(),
    model: text('model').$type<AiModel>().notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    durationMs: integer('duration_ms').notNull().default(0),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    unique('ai_agent_runs_inbound_message_unique').on(table.organizationId, table.inboundMessageId),
    foreignKey({
      name: 'ai_agent_runs_organization_id_agent_id_fk',
      columns: [table.organizationId, table.agentId],
      foreignColumns: [aiAgents.organizationId, aiAgents.id],
    }).onDelete('restrict'),
    // Batas harian & jumlah balasan per percakapan.
    index('ai_agent_runs_organization_id_created_at_idx').on(table.organizationId, table.createdAt),
    index('ai_agent_runs_conversation_id_idx').on(table.conversationId),
    index('ai_agent_runs_agent_id_created_at_idx').on(table.agentId, table.createdAt),
    check('ai_agent_runs_outcome_valid', sql`${table.outcome} in ('replied', 'handoff')`),
    check(
      'ai_agent_runs_reason_valid',
      sql`(${table.outcome} = 'handoff') = (${table.reason} is not null) and (${table.reason} is null or ${table.reason} in (${list(AI_HANDOFF_REASONS)}))`,
    ),
  ],
);

export type AiSettingsRow = typeof aiSettings.$inferSelect;
export type AiAgentRow = typeof aiAgents.$inferSelect;
export type AiAgentRunRow = typeof aiAgentRuns.$inferSelect;
