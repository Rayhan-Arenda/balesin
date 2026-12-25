import type { ClaudeApp, ClaudeAppResponse, IdentityConfirmation } from '@balesin/shared';
import { KeyRound } from 'lucide-react';
import { useState, type Ref } from 'react';
import { useBrand } from '../../brand/brand';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { RichText } from '../../components/ui/RichText';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { formatDateTime } from '../../lib/format';
import { GuideSteps } from '../channels/GuideSteps';
import { isConfirmationError } from '../identity/confirmation-error';
import { IdentityDialog } from '../identity/IdentityDialog';
import styles from './AiAgent.module.css';
import { connectionStatus, connectorSlug } from './claude-app-status';
import { CopyBox } from './CopyBox';

const c = t.aiAgent.claudeApp;
const copy = c.install;
const CONNECTORS_URL = 'https://claude.ai/customize/connectors';
const PLACES = ['web', 'code'] as const;

/**
 * Langkah 2: memasang sambungan di Claude. `secret` = kunci utuh yang baru dibuat; hanya ada di
 * state halaman, tidak pernah di cache.
 */
export function ClaudeInstallCard({
  app,
  secret,
  headingRef,
  onRotated,
}: {
  app: ClaudeApp;
  secret: string | null;
  headingRef: Ref<HTMLHeadingElement>;
  onRotated: (response: ClaudeAppResponse) => void;
}) {
  const { productName } = useBrand();
  const { connection } = app;
  const [place, setPlace] = useState<(typeof PLACES)[number]>(app.reachable ? 'web' : 'code');
  const [guide, setGuide] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotated, setRotated] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (!connection) {
    return (
      <section className={styles.card} aria-labelledby="claude-install">
        <div className={styles.cardHead}>
          <h2 id="claude-install" className={styles.cardTitle}>
            {copy.title}
          </h2>
          <p className={styles.hint}>{copy.locked}</p>
        </div>
      </section>
    );
  }

  const rotate = async (confirmation: IdentityConfirmation) => {
    try {
      const response = await endpoints.aiAgents.rotateClaudeAppKey(confirmation);
      setRotating(false);
      setFailure(null);
      setRotated(true);
      onRotated(response);
    } catch (caught) {
      if (isConfirmationError(caught)) throw caught;
      setRotating(false);
      setFailure(isApiError(caught) ? caught.message : t.api.network);
    }
  };

  const waiting = connection.keyActive && connection.lastUsedAt === null;
  const open = guide || waiting || secret !== null;
  const tryMessage = (
    <CopyBox label={copy.tryLabel} text={copy.try[connection.mode](productName)} prose />
  );
  const key = secret ? (
    <CopyBox label={copy.key} text={secret} hint={copy.keyOnce} />
  ) : (
    <p className={styles.hint}>{copy.keyHidden(connection.keyPrefix)}</p>
  );

  return (
    <section className={styles.card} aria-labelledby="claude-install">
      <div className={styles.cardHeadRow}>
        <div className={styles.cardHead}>
          <h2 id="claude-install" ref={headingRef} tabIndex={-1} className={styles.cardTitle}>
            {copy.title}
          </h2>
          <p className={styles.hint}>
            {connection.lastUsedAt
              ? copy.lastUsed(formatDateTime(connection.lastUsedAt))
              : copy.waiting}
          </p>
        </div>
        <span role="status">
          <StatusBadge {...connectionStatus(app)} />
        </span>
      </div>
      {!connection.keyActive ? <Notice tone="danger">{copy.revoked}</Notice> : null}
      {failure ? (
        <Notice tone="danger" role="alert">
          {failure}
        </Notice>
      ) : null}
      {rotated && secret ? (
        <Notice tone="success" role="status">
          {copy.rotated}
        </Notice>
      ) : null}
      {open ? (
        <>
          {!app.reachable ? <Notice tone="warning">{copy.local}</Notice> : null}
          <div className={styles.segments} role="radiogroup" aria-label={copy.whereLabel}>
            {PLACES.map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={place === value}
                className={styles.segment}
                onClick={() => setPlace(value)}
              >
                {copy[value]}
              </button>
            ))}
          </div>
          {place === 'web' ? (
            <>
              <GuideSteps
                steps={[
                  {
                    text: copy.stepAdd,
                    link: { label: copy.openConnectors, href: CONNECTORS_URL },
                  },
                  {
                    text: copy.stepUrl(productName),
                    content: <CopyBox label={copy.url} text={app.serverUrl} />,
                  },
                  {
                    text: copy.stepKey,
                    content: (
                      <>
                        {key}
                        <p className={styles.hint}>
                          <RichText text={copy.keyHeader} />
                        </p>
                      </>
                    ),
                  },
                  { text: copy.stepTry, content: tryMessage },
                ]}
              />
              <p className={styles.hint}>{copy.team}</p>
            </>
          ) : (
            <GuideSteps
              steps={[
                {
                  text: copy.stepCommand,
                  content: (
                    <>
                      <CopyBox
                        label={copy.command}
                        text={`claude mcp add --transport http ${connectorSlug(productName)} ${app.serverUrl} --header "Authorization: Bearer ${secret ?? copy.commandPlaceholder}"`}
                        hint={secret ? copy.keyOnce : undefined}
                      />
                      {secret ? null : (
                        <p className={styles.hint}>
                          <RichText text={copy.commandHint} />{' '}
                          {copy.keyHidden(connection.keyPrefix)}
                        </p>
                      )}
                    </>
                  ),
                },
                { text: copy.stepTryCode, content: tryMessage },
              ]}
            />
          )}
        </>
      ) : null}
      <div className={styles.buttons}>
        {open ? null : <Button onClick={() => setGuide(true)}>{copy.show}</Button>}
        <Button
          variant={connection.keyActive ? 'secondary' : 'primary'}
          onClick={() => setRotating(true)}
        >
          <Icon icon={KeyRound} size={16} />
          {copy.rotate}
        </Button>
      </div>
      <IdentityDialog
        open={rotating}
        title={copy.rotateTitle}
        body={copy.rotateBody}
        confirmLabel={copy.rotate}
        pendingLabel={copy.rotating}
        requireCode
        onCancel={() => setRotating(false)}
        onConfirm={rotate}
      />
    </section>
  );
}
