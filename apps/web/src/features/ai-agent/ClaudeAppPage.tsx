import type { ClaudeAppResponse } from '@balesin/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { LoadFailedIllustration } from '../../components/illustrations/illustrations';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Notice } from '../../components/ui/Notice';
import { Page } from '../../components/ui/Page';
import { Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { scrollToTopOfContainer } from '../../lib/scroll';
import { aiAgentKeys, aiAgentsQuery, claudeAppQuery } from './ai-agent-queries';
import styles from './AiAgent.module.css';
import { ClaudeAccessCard } from './ClaudeAccessCard';
import { ClaudeAutoReplyCard } from './ClaudeAutoReplyCard';
import { ClaudeInstallCard } from './ClaudeInstallCard';

const c = t.aiAgent.claudeApp;
const POLL_MS = 5_000;

/**
 * Sambungan aplikasi Claude (`/ai-agent/claude`), tiga langkah: izin → pasang di Claude → balasan
 * otomatis. Kunci utuh hanya di state halaman ini; hilang begitu halaman ditinggalkan.
 */
export function ClaudeAppPage() {
  const queryClient = useQueryClient();
  const app = useQuery({
    ...claudeAppQuery,
    // Status berubah sendiri begitu Claude membuka sambungan atau panggilan selesai.
    refetchInterval: (query) => {
      const data = query.state.data;
      const waiting = data?.connection?.keyActive === true && data.connection.lastUsedAt === null;
      return waiting || data?.trigger.runs[0]?.code === null ? POLL_MS : false;
    },
  });
  const list = useQuery(aiAgentsQuery);
  const [secret, setSecret] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const installRef = useRef<HTMLHeadingElement>(null);
  const justCreated = useRef(false);

  const store = (response: ClaudeAppResponse) => {
    queryClient.setQueryData(aiAgentKeys.claudeApp, response.app);
    void queryClient.invalidateQueries({ queryKey: aiAgentKeys.list });
    if (response.secret) setSecret(response.secret);
  };

  // Setelah sambungan dibuat, langkah berikutnya langsung di depan mata (dan pembaca layar).
  useEffect(() => {
    if (!justCreated.current || !installRef.current) return;
    justCreated.current = false;
    installRef.current.focus({ preventScroll: true });
    scrollToTopOfContainer(installRef.current);
  }, [secret]);

  const failed = app.error ?? list.error;
  return (
    <Page>
      <div className={styles.content}>
        <p className={styles.intro}>{c.body}</p>
        {notice ? (
          <Notice tone="success" role="status">
            {notice}
          </Notice>
        ) : null}
        {app.data && list.data ? (
          <>
            <ClaudeAccessCard
              key={app.data.connection ? 'atur' : 'baru'}
              app={app.data}
              list={list.data}
              onChange={(response, change) => {
                justCreated.current = change === 'created';
                if (change === 'removed') setSecret(null);
                setNotice(
                  change === 'created'
                    ? c.access.created
                    : change === 'removed'
                      ? c.access.removed
                      : null,
                );
                store(response);
              }}
            />
            <ClaudeInstallCard
              app={app.data}
              secret={secret}
              headingRef={installRef}
              onRotated={(response) => {
                setNotice(null);
                store(response);
              }}
            />
            <ClaudeAutoReplyCard
              app={app.data}
              onChange={(response) => {
                setNotice(null);
                store(response);
              }}
              onTested={() =>
                void queryClient.invalidateQueries({ queryKey: aiAgentKeys.claudeApp })
              }
            />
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
                  void app.refetch();
                  void list.refetch();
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
