import { AI_MODEL_LABELS, type AiAgentListResponse, type AiAgentSummary } from '@balesin/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useRouterState } from '@tanstack/react-router';
import { Bot, ChevronRight, Workflow } from 'lucide-react';
import { useState } from 'react';
import {
  ChatIllustration,
  LoadFailedIllustration,
} from '../../components/illustrations/illustrations';
import { Button } from '../../components/ui/Button';
import { CreateButton } from '../../components/ui/CreateButton';
import { Dialog, DialogActions } from '../../components/ui/Dialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { Page } from '../../components/ui/Page';
import { Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { aiAgentsQuery, aiSettingsQuery, claudeAppQuery } from './ai-agent-queries';
import styles from './AiAgent.module.css';
import { ClaudeAppCard } from './ClaudeAppCard';
import { ClaudeConnectionCard } from './ClaudeConnectionCard';
import './route-state';

const c = t.aiAgent;

/**
 * Menu AI Agent (`integrations.manage`): aplikasi Claude yang membuka chat di sini (langganan
 * Pro/Max/Ultra), agent yang membalas langsung dari server (API key), dan bot n8n (penerima webhook
 * pesan masuk yang sudah ada).
 */
export function AiAgentsPage() {
  const settings = useQuery(aiSettingsQuery);
  const list = useQuery(aiAgentsQuery);
  const removed = useRouterState({ select: (state) => state.location.state.deletedAgent });
  const claudeApp = useQuery(claudeAppQuery);
  const failed = settings.error ?? list.error ?? claudeApp.error;

  return (
    <Page
      actions={
        list.data && list.data.agents.length > 0 ? (
          <CreateButton label={c.create} to="/ai-agent/baru" />
        ) : undefined
      }
    >
      <div className={styles.content}>
        <p className={styles.intro}>{c.intro}</p>
        {removed ? (
          <Notice tone="success" role="status">
            {c.removed(removed)}
          </Notice>
        ) : null}
        {settings.data && list.data && claudeApp.data ? (
          <>
            <ClaudeAppCard app={claudeApp.data} />
            <ClaudeConnectionCard settings={settings.data.settings} />
            <AgentSection data={list.data} connected={settings.data.settings.connected} />
            <ExternalSection data={list.data} />
          </>
        ) : failed ? (
          <EmptyState
            illustration={<LoadFailedIllustration />}
            title={c.loadFailedTitle}
            body={isApiError(failed) ? failed.message : t.api.network}
            actions={
              <Button
                variant="primary"
                onClick={() => {
                  void settings.refetch();
                  void list.refetch();
                  void claudeApp.refetch();
                }}
              >
                {t.common.retry}
              </Button>
            }
          />
        ) : (
          <SkeletonRegion>
            <Skeleton className={styles.skeletonCard} />
            <Skeleton className={styles.skeletonCard} />
          </SkeletonRegion>
        )}
      </div>
    </Page>
  );
}

function agentStatus(agent: AiAgentSummary, connected: boolean) {
  if (!agent.enabled) return { tone: 'neutral' as const, label: c.status.off };
  if (!connected) return { tone: 'warning' as const, label: c.status.disconnected };
  if (agent.channels.length === 0) return { tone: 'warning' as const, label: c.status.noChannel };
  return { tone: 'success' as const, label: c.status.on };
}

function AgentSection({ data, connected }: { data: AiAgentListResponse; connected: boolean }) {
  // Tanpa API key, agent di server belum relevan: jangan menyuruh membuatnya.
  if (data.agents.length === 0 && !connected) return null;
  if (data.agents.length === 0) {
    return (
      <section className={styles.card} aria-label={c.agentsTitle}>
        <EmptyState
          illustration={<ChatIllustration />}
          title={c.emptyTitle}
          body={c.emptyBody}
          actions={
            <Button asChild variant="primary">
              <Link to="/ai-agent/baru">{c.createFirst}</Link>
            </Button>
          }
        />
      </section>
    );
  }
  return (
    <section className={styles.card} aria-labelledby="claude-agents">
      <div className={styles.cardHead}>
        <h2 id="claude-agents" className={styles.cardTitle}>
          {c.agentsTitle}
        </h2>
        <p className={styles.hint}>{c.agentsHint}</p>
      </div>
      <ul className={styles.list}>
        {data.agents.map((agent) => {
          const status = agentStatus(agent, connected);
          return (
            <li key={agent.id}>
              <Link to="/ai-agent/$agentId" params={{ agentId: agent.id }} className={styles.row}>
                <span className={styles.rowIcon}>
                  <Icon icon={Bot} size={20} />
                </span>
                <span className={styles.rowMain}>
                  <span className={styles.rowTitle}>{agent.name}</span>
                  <span className={styles.rowMeta}>
                    {[
                      AI_MODEL_LABELS[agent.model],
                      agent.channels.length > 0
                        ? agent.channels.map((channel) => channel.name).join(', ')
                        : c.noChannel,
                    ].join(' · ')}
                  </span>
                  <span className={styles.rowMeta}>
                    {c.stats(agent.stats.replies, agent.stats.handoffs)}
                  </span>
                </span>
                <span className={styles.rowStatus}>
                  <StatusBadge tone={status.tone} label={status.label} />
                </span>
                <Icon icon={ChevronRight} size={16} className={styles.chevron} />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ExternalSection({ data }: { data: AiAgentListResponse }) {
  const [guide, setGuide] = useState(false);
  return (
    <section className={styles.card} aria-labelledby="external-bots">
      <div className={styles.cardHeadRow}>
        <div className={styles.cardHead}>
          <h2 id="external-bots" className={styles.cardTitle}>
            {c.external.title}
          </h2>
          <p className={styles.hint}>{c.external.hint}</p>
        </div>
        <Button onClick={() => setGuide(true)}>{c.external.connect}</Button>
      </div>
      {data.externalBots.length > 0 ? (
        <ul className={styles.list}>
          {data.externalBots.map((bot) => (
            <li key={bot.id}>
              <Link to="/pengaturan/webhook" className={styles.row}>
                <span className={styles.rowIcon}>
                  <Icon icon={Workflow} size={20} />
                </span>
                <span className={styles.rowMain}>
                  <span className={styles.rowTitle}>{bot.name}</span>
                  <span className={styles.rowMeta}>
                    {bot.format === 'mobichat' ? c.external.mobichat : c.external.native}
                    {bot.name === bot.host ? '' : ` · ${bot.host}`}
                  </span>
                </span>
                <span className={styles.rowStatus}>
                  <StatusBadge
                    tone={bot.enabled ? 'success' : 'neutral'}
                    label={bot.enabled ? c.status.on : c.status.off}
                  />
                </span>
                <Icon icon={ChevronRight} size={16} className={styles.chevron} />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.empty}>{c.external.empty}</p>
      )}
      <Dialog
        open={guide}
        title={c.external.guideTitle}
        description={c.external.guideBody}
        onRequestClose={() => setGuide(false)}
      >
        <ol className={styles.steps}>
          <li>
            {c.external.stepKey} <Link to="/pengaturan/api-key">{c.external.openKeys}</Link>
          </li>
          <li>
            {c.external.stepWebhook} <Link to="/pengaturan/webhook">{c.external.openWebhooks}</Link>
          </li>
          <li>
            {c.external.stepChannel} <Link to="/pengaturan/channel">{c.external.openChannels}</Link>
          </li>
        </ol>
        <p className={styles.hint}>{c.external.exclusive}</p>
        <DialogActions>
          <Button onClick={() => setGuide(false)}>{t.aiAgent.close}</Button>
        </DialogActions>
      </Dialog>
    </section>
  );
}
