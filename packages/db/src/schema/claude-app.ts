import {
  CLAUDE_APP_MODES,
  CLAUDE_FIRE_CODES,
  type ClaudeAppMode,
  type ClaudeFireCode,
} from '@balesin/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { apiKeys } from './api-keys';
import { createdAtColumn, idColumn, timestamptz, updatedAtColumn } from './columns';
import { organizations } from './organizations';
import { users } from './users';

const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(', '));

/**
 * Sambungan aplikasi Claude per organisasi (docs/KONTRAK-API-AI-AGENT.md). `api_key_id` = satu-satunya
 * key yang diterima `/api/mcp`. Channel yang boleh dibuka: `channels.claude_app_enabled`. Token tugas
 * Claude hanya tersimpan sebagai hasil `SecretBox.encrypt` (tujuan `claude_app.trigger_token`).
 */
export const claudeApps = pgTable(
  'claude_apps',
  {
    organizationId: uuid('organization_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    apiKeyId: uuid('api_key_id').notNull(),
    mode: text('mode').$type<ClaudeAppMode>().notNull(),
    /** Nomor telepon & email pelanggan tidak ditampilkan ke Claude. */
    hidePhone: boolean('hide_phone').notNull().default(true),
    triggerEnabled: boolean('trigger_enabled').notNull().default(false),
    /** `trig_…`; alamatnya selalu disusun server ke host resmi Anthropic. */
    triggerRoutineId: text('trigger_routine_id'),
    triggerTokenEncrypted: text('trigger_token_encrypted'),
    triggerTokenTail: text('trigger_token_tail'),
    /** Hasil panggilan terakhir. */
    triggerCode: text('trigger_code').$type<ClaudeFireCode>(),
    /** Jangan memanggil sebelum waktu ini (`Retry-After` dari Claude, atau server tak terjangkau). */
    triggerBlockedUntil: timestamptz('trigger_blocked_until'),
    updatedByUserId: uuid('updated_by_user_id'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    foreignKey({
      name: 'claude_apps_organization_id_api_key_id_fk',
      columns: [table.organizationId, table.apiKeyId],
      foreignColumns: [apiKeys.organizationId, apiKeys.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'claude_apps_organization_id_updated_by_user_id_fk',
      columns: [table.organizationId, table.updatedByUserId],
      foreignColumns: [users.organizationId, users.id],
    }).onDelete('restrict'),
    check('claude_apps_mode_valid', sql`${table.mode} in (${list(CLAUDE_APP_MODES)})`),
    check(
      'claude_apps_trigger_ready',
      sql`not ${table.triggerEnabled} or (${table.mode} = 'reply' and ${table.triggerRoutineId} is not null and ${table.triggerTokenEncrypted} is not null)`,
    ),
    check(
      'claude_apps_trigger_routine_id_format',
      sql`${table.triggerRoutineId} is null or ${table.triggerRoutineId} ~ '^trig_[A-Za-z0-9]{8,64}$'`,
    ),
    check(
      'claude_apps_trigger_code_valid',
      sql`${table.triggerCode} is null or ${table.triggerCode} in (${list(CLAUDE_FIRE_CODES)})`,
    ),
  ],
);

/** Satu baris per panggilan ke tugas Claude (dasar batas per jam & riwayat di layar; simpan 30 hari). */
export const claudeAppRuns = pgTable(
  'claude_app_runs',
  {
    id: idColumn(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    kind: text('kind').$type<'auto' | 'test'>().notNull(),
    waiting: integer('waiting').notNull().default(0),
    /** `null` = sedang dipanggil. */
    code: text('code').$type<ClaudeFireCode>(),
    sessionUrl: text('session_url'),
    createdAt: createdAtColumn(),
    updatedAt: updatedAtColumn(),
  },
  (table) => [
    index('claude_app_runs_organization_id_created_at_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    check('claude_app_runs_kind_valid', sql`${table.kind} in ('auto', 'test')`),
    check(
      'claude_app_runs_code_valid',
      sql`${table.code} is null or ${table.code} in (${list(CLAUDE_FIRE_CODES)})`,
    ),
  ],
);

export type ClaudeAppRow = typeof claudeApps.$inferSelect;
export type ClaudeAppRunRow = typeof claudeAppRuns.$inferSelect;
