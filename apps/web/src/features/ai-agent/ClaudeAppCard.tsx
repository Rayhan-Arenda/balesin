import type { ClaudeApp } from '@balesin/shared';
import { Link } from '@tanstack/react-router';
import { Button } from '../../components/ui/Button';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { t } from '../../i18n/id';
import styles from './AiAgent.module.css';
import { connectionStatus } from './claude-app-status';

const c = t.aiAgent.claudeApp;

/** Ringkasan sambungan aplikasi Claude di menu AI Agent; pengaturannya di `/ai-agent/claude`. */
export function ClaudeAppCard({ app }: { app: ClaudeApp }) {
  const { connection } = app;
  const status = connectionStatus(app);
  return (
    <section className={styles.card} aria-labelledby="claude-app">
      <div className={styles.cardHeadRow}>
        <div className={styles.cardHead}>
          <h2 id="claude-app" className={styles.cardTitle}>
            {c.title}
          </h2>
          <p className={styles.hint}>
            {connection
              ? c.summary(c.access.modes[connection.mode].label, connection.replies)
              : c.body}
          </p>
        </div>
        <StatusBadge
          tone={status.tone}
          label={status.tone === 'success' && app.trigger.enabled ? c.status.auto : status.label}
        />
      </div>
      <div className={styles.buttons}>
        <Button asChild variant={connection ? 'secondary' : 'primary'}>
          <Link to="/ai-agent/claude">{connection ? c.manage : c.connect}</Link>
        </Button>
      </div>
    </section>
  );
}
