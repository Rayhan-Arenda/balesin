import {
  claudeAppInputSchema,
  type AiAgentListResponse,
  type ClaudeApp,
  type ClaudeAppInput,
  type ClaudeAppMode,
  type ClaudeAppResponse,
  type IdentityConfirmation,
} from '@balesin/shared';
import { Trash2 } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { FormActions } from '../../components/ui/FormActions';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { apiFieldErrors, zodFieldErrors, type FieldErrors } from '../../lib/form';
import { isConfirmationError } from '../identity/confirmation-error';
import { IdentityDialog } from '../identity/IdentityDialog';
import styles from './AiAgent.module.css';

const c = t.aiAgent.claudeApp;
const copy = c.access;
/** Urut dari yang paling dicari. */
const MODES: readonly ClaudeAppMode[] = ['reply', 'suggest', 'read'];

/** Langkah 1: yang boleh dilakukan Claude, channel yang boleh dibuka, dan memutus sambungan. */
export function ClaudeAccessCard({
  app,
  list,
  onChange,
}: {
  app: ClaudeApp;
  list: AiAgentListResponse;
  onChange: (response: ClaudeAppResponse, change: 'created' | 'updated' | 'removed') => void;
}) {
  const { connection } = app;
  const free = list.channels.filter((channel) => channel.agentId === null);
  const [mode, setMode] = useState<ClaudeAppMode>(connection?.mode ?? 'reply');
  const [hidePhone, setHidePhone] = useState(connection?.hidePhone ?? true);
  const [channelIds, setChannelIds] = useState<string[]>(
    // Cuma satu channel yang bisa dipilih: tidak perlu ditanyakan lagi.
    connection?.channelIds ?? (free.length === 1 ? free.map((channel) => channel.id) : []),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState<ClaudeAppInput | null>(null);
  const [removing, setRemoving] = useState(false);
  const submitRef = useRef<HTMLButtonElement>(null);

  const touch = () => {
    setSaved(false);
    setErrors({});
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setFailure(null);
    setSaved(false);
    const parsed = claudeAppInputSchema.safeParse({ mode, channelIds, hidePhone });
    setErrors(parsed.success ? {} : zodFieldErrors(parsed.error));
    if (parsed.success) setPending(parsed.data);
  };
  const fail = (caught: unknown) => {
    if (isApiError(caught) && caught.details.length > 0) setErrors(apiFieldErrors(caught.details));
    else setFailure(isApiError(caught) ? caught.message : t.api.network);
  };
  const save = async (confirmation: IdentityConfirmation) => {
    if (!pending) return;
    try {
      const response = await endpoints.aiAgents.updateClaudeApp({ ...pending, confirmation });
      setPending(null);
      setSaved(true);
      onChange(response, connection ? 'updated' : 'created');
    } catch (caught) {
      if (isConfirmationError(caught)) throw caught;
      setPending(null);
      fail(caught);
    }
  };
  const remove = async (confirmation: IdentityConfirmation) => {
    try {
      const response = await endpoints.aiAgents.removeClaudeApp(confirmation);
      setRemoving(false);
      onChange(response, 'removed');
    } catch (caught) {
      if (isConfirmationError(caught)) throw caught;
      setRemoving(false);
      fail(caught);
    }
  };

  const nameOf = (id: string) => list.agents.find((agent) => agent.id === id)?.name ?? '';
  const channelsError = Object.entries(errors).find(([key]) => key.startsWith('channelIds'))?.[1];

  return (
    <section className={styles.card} aria-labelledby="claude-access">
      <div className={styles.cardHead}>
        <h2 id="claude-access" className={styles.cardTitle}>
          {copy.title}
        </h2>
        <p className={styles.hint}>{copy.hint}</p>
      </div>
      <form className={styles.form} onSubmit={submit} noValidate>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>{copy.modeLabel}</legend>
          {MODES.map((value) => (
            <label key={value} className={styles.choice}>
              <input
                type="radio"
                name="claude-mode"
                className={styles.radio}
                checked={mode === value}
                aria-describedby={`claude-mode-${value}`}
                onChange={() => {
                  setMode(value);
                  touch();
                }}
              />
              <span className={styles.channelName}>
                {copy.modes[value].label}
                <span id={`claude-mode-${value}`} className={styles.rowMeta}>
                  {copy.modes[value].hint}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset
          className={styles.fieldset}
          aria-describedby={channelsError ? 'claude-channels-galat' : undefined}
        >
          <legend className={styles.legend}>{copy.channels}</legend>
          {list.channels.length === 0 ? (
            <p className={styles.empty}>{copy.channelsEmpty}</p>
          ) : (
            list.channels.map((channel) => (
              <Checkbox
                key={channel.id}
                checked={channelIds.includes(channel.id)}
                disabled={channel.agentId !== null}
                onChange={(event) => {
                  setChannelIds(
                    event.target.checked
                      ? [...channelIds, channel.id]
                      : channelIds.filter((id) => id !== channel.id),
                  );
                  touch();
                }}
              >
                <span className={styles.channelName}>
                  {channel.name}
                  <span className={styles.rowMeta}>
                    {channel.agentId === null
                      ? (t.contacts.channelLabels[channel.type] ?? channel.type)
                      : copy.taken(nameOf(channel.agentId))}
                  </span>
                </span>
              </Checkbox>
            ))
          )}
          {channelsError ? (
            <p id="claude-channels-galat" className={styles.fieldError} role="alert">
              {channelsError}
            </p>
          ) : null}
        </fieldset>
        <Checkbox
          checked={hidePhone}
          onChange={(event) => {
            setHidePhone(event.target.checked);
            touch();
          }}
        >
          {copy.hidePhone}
        </Checkbox>
        <p className={styles.hint}>{copy.privacy}</p>
        {failure ? (
          <Notice tone="danger" role="alert">
            {failure}
          </Notice>
        ) : null}
        {saved && connection ? (
          <Notice tone="success" role="status">
            {copy.saved}
          </Notice>
        ) : null}
        <FormActions
          danger={
            connection ? (
              <Button
                variant="ghost"
                className={styles.dangerButton}
                onClick={() => setRemoving(true)}
              >
                <Icon icon={Trash2} size={16} />
                {copy.remove}
              </Button>
            ) : undefined
          }
        >
          <Button ref={submitRef} type="submit" variant={connection ? 'secondary' : 'primary'}>
            {connection ? copy.save : copy.create}
          </Button>
        </FormActions>
      </form>
      <IdentityDialog
        open={pending !== null}
        title={connection ? copy.updateTitle : copy.confirmTitle}
        body={connection ? copy.updateBody : copy.confirmBody}
        confirmLabel={connection ? copy.save : copy.create}
        pendingLabel={c.pending}
        requireCode
        returnFocusRef={submitRef}
        onCancel={() => setPending(null)}
        onConfirm={save}
      />
      <IdentityDialog
        open={removing}
        title={copy.removeTitle}
        body={copy.removeBody}
        confirmLabel={copy.remove}
        pendingLabel={copy.removing}
        variant="danger"
        requireCode
        onCancel={() => setRemoving(false)}
        onConfirm={remove}
      />
    </section>
  );
}
