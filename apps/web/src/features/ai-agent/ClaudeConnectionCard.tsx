import {
  AI_CONNECTION_MESSAGES,
  updateAiSettingsRequestSchema,
  type AiSettings,
  type IdentityConfirmation,
  type UpdateAiSettingsRequest,
} from '@balesin/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlugZap, Trash2 } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { SecretField, TextField } from '../../components/ui/Field';
import { FormActions } from '../../components/ui/FormActions';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { apiFieldErrors, zodFieldErrors, type FieldErrors } from '../../lib/form';
import { isConfirmationError } from '../identity/confirmation-error';
import { IdentityDialog } from '../identity/IdentityDialog';
import { optionalNumber } from './agent-form';
import { aiAgentKeys } from './ai-agent-queries';
import styles from './AiAgent.module.css';

const c = t.aiAgent.connection;

/**
 * Koneksi Claude: API key (isian tak terkendali, tidak pernah kembali dari server) dan batas balasan
 * harian opsional. Ringkas satu baris; tombolnya membuka formulir. Simpan & putus butuh konfirmasi
 * identitas.
 */
export function ClaudeConnectionCard({ settings }: { settings: AiSettings }) {
  const queryClient = useQueryClient();
  const keyRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const savedLimit = settings.dailyReplyLimit === null ? '' : String(settings.dailyReplyLimit);
  const [limit, setLimit] = useState(savedLimit);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState<UpdateAiSettingsRequest | null>(null);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);

  const store = (next: AiSettings) =>
    queryClient.setQueryData(aiAgentKeys.settings, { settings: next });
  const test = useMutation({
    mutationFn: endpoints.aiAgents.testSettings,
    onMutate: () => {
      setNotice(null);
      setFailure(null);
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: aiAgentKeys.settings }),
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    setFailure(null);
    test.reset();
    const apiKey = keyRef.current?.value.trim() ?? '';
    const parsed = updateAiSettingsRequestSchema.safeParse({
      ...(apiKey ? { apiKey } : {}),
      dailyReplyLimit: optionalNumber(limit),
    });
    const problems = parsed.success ? {} : zodFieldErrors(parsed.error);
    if (!settings.connected && apiKey === '') problems.apiKey = c.keyRequired;
    setErrors(problems);
    // Kunci hanya di state selama dialog konfirmasi terbuka, lalu dibuang.
    if (parsed.success && Object.keys(problems).length === 0) setPending(parsed.data);
  };

  const save = async (confirmation: IdentityConfirmation) => {
    if (!pending) return;
    try {
      const response = await endpoints.aiAgents.updateSettings({ ...pending, confirmation });
      setPending(null);
      setEditing(false);
      store(response.settings);
      setNotice(c.saved);
    } catch (caught) {
      if (isConfirmationError(caught)) throw caught;
      setPending(null);
      if (isApiError(caught) && caught.details.length > 0)
        setErrors(apiFieldErrors(caught.details));
      else setFailure(caught);
    }
  };

  const remove = async (confirmation: IdentityConfirmation) => {
    try {
      const response = await endpoints.aiAgents.removeSettings(confirmation);
      setRemoving(false);
      setEditing(false);
      store(response.settings);
      setNotice(c.removed);
    } catch (caught) {
      if (isConfirmationError(caught)) throw caught;
      setRemoving(false);
      setFailure(caught);
    }
  };

  const problem =
    settings.connected && settings.lastTestCode && settings.lastTestCode !== 'ok'
      ? AI_CONNECTION_MESSAGES[settings.lastTestCode]
      : null;
  return (
    <section className={styles.card} aria-labelledby="claude-connection">
      <div className={styles.cardHeadRow}>
        <div className={styles.cardHead}>
          <h2 id="claude-connection" className={styles.cardTitle}>
            {c.title}
          </h2>
          <p className={styles.hint}>
            {settings.connected
              ? c.usage(
                  settings.repliesLast24h,
                  settings.dailyReplyLimit,
                  settings.apiKeyTail ?? '',
                )
              : c.body}
          </p>
        </div>
        <StatusBadge
          tone={!settings.connected ? 'neutral' : problem ? 'danger' : 'success'}
          label={!settings.connected ? c.off : problem ? c.problem : c.on}
        />
      </div>
      {problem && !test.data ? <Notice tone="danger">{problem}</Notice> : null}
      {notice ? (
        <Notice tone="success" role="status">
          {notice}
        </Notice>
      ) : null}
      {test.data ? (
        <Notice tone={test.data.ok ? 'success' : 'danger'} role="status">
          {test.data.message}
        </Notice>
      ) : null}
      {failure || test.isError ? (
        <Notice tone="danger" role="alert">
          {isApiError(failure ?? test.error)
            ? ((failure ?? test.error) as Error).message
            : t.api.network}
        </Notice>
      ) : null}
      {editing ? (
        <form className={styles.form} onSubmit={submit} noValidate>
          <SecretField
            ref={keyRef}
            label={settings.apiKeyTail ? c.keyReplace(settings.apiKeyTail) : c.keyLabel}
            hint={c.keyHint}
            error={errors.apiKey}
            maxLength={320}
          />
          <TextField
            label={c.limitLabel}
            optional
            hint={c.limitHint}
            value={limit}
            onChange={(event) => setLimit(event.target.value)}
            error={errors.dailyReplyLimit}
            inputMode="numeric"
            maxLength={7}
            className={styles.short}
          />
          <p className={styles.hint}>{c.privacy}</p>
          <FormActions
            danger={
              settings.connected ? (
                <Button
                  variant="ghost"
                  className={styles.dangerButton}
                  onClick={() => setRemoving(true)}
                >
                  <Icon icon={Trash2} size={16} />
                  {c.remove}
                </Button>
              ) : undefined
            }
          >
            <Button
              onClick={() => {
                setEditing(false);
                setErrors({});
                setLimit(savedLimit);
              }}
            >
              {t.aiAgent.cancel}
            </Button>
            <Button ref={saveRef} type="submit" variant="primary">
              {settings.connected ? c.save : c.connect}
            </Button>
          </FormActions>
        </form>
      ) : (
        <div className={styles.buttons}>
          <Button onClick={() => setEditing(true)}>{settings.connected ? c.edit : c.start}</Button>
          {settings.connected ? (
            <Button loading={test.isPending} onClick={() => test.mutate()}>
              {test.isPending ? null : <Icon icon={PlugZap} size={16} />}
              {test.isPending ? c.testing : c.test}
            </Button>
          ) : null}
        </div>
      )}
      <IdentityDialog
        open={pending !== null}
        title={c.confirmTitle}
        body={c.confirmBody}
        confirmLabel={settings.connected ? c.save : c.connect}
        pendingLabel={c.saving}
        requireCode
        returnFocusRef={saveRef}
        onCancel={() => setPending(null)}
        onConfirm={save}
      />
      <IdentityDialog
        open={removing}
        title={c.removeTitle}
        body={c.removeBody}
        confirmLabel={c.remove}
        pendingLabel={c.removing}
        variant="danger"
        requireCode
        onCancel={() => setRemoving(false)}
        onConfirm={remove}
      />
    </section>
  );
}
