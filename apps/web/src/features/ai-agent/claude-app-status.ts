import {
  CLAUDE_FIRE_MESSAGES,
  isPermanentFireFailure,
  type ClaudeApp,
  type ClaudeFireCode,
} from '@balesin/shared';
import type { StatusTone } from '../../components/ui/StatusBadge';
import { t } from '../../i18n/id';

const c = t.aiAgent.claudeApp;

/** Status sambungan aplikasi Claude. */
export function connectionStatus(app: ClaudeApp): { tone: StatusTone; label: string } {
  if (!app.connection) return { tone: 'neutral', label: c.status.off };
  if (!app.connection.keyActive) return { tone: 'danger', label: c.status.revoked };
  if (app.connection.lastUsedAt === null) return { tone: 'warning', label: c.status.waiting };
  return { tone: 'success', label: c.status.on };
}

/** Panggilan terakhir yang gagal; `null` = tidak ada masalah. */
export function fireProblem(
  code: ClaudeFireCode | null,
): { message: string; permanent: boolean } | null {
  if (code === null || code === 'ok') return null;
  return { message: CLAUDE_FIRE_MESSAGES[code], permanent: isPermanentFireFailure(code) };
}

/** Nama sambungan di Claude Code: huruf kecil, angka, dan tanda hubung. */
export function connectorSlug(productName: string): string {
  const slug = productName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'inbox';
}
