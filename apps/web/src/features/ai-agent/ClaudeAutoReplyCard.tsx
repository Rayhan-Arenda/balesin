import {
  claudeTriggerInputSchema,
  type ClaudeApp,
  type ClaudeAppResponse,
  type ClaudeFireRun,
  type IdentityConfirmation,
  type UpdateClaudeTriggerRequest,
} from '@balesin/shared';
import { useMutation } from '@tanstack/react-query';
import { Zap } from 'lucide-react';
import { useRef, useState, type FormEvent } from 'react';
import { useBrand } from '../../brand/brand';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { SecretField, TextField } from '../../components/ui/Field';
import { FormActions } from '../../components/ui/FormActions';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { StatusBadge, type StatusTone } from '../../components/ui/StatusBadge';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { apiFieldErrors, zodFieldErrors, type FieldErrors } from '../../lib/form';
import { formatDateTime } from '../../lib/format';
import { GuideSteps, LinkLabel } from '../channels/GuideSteps';
import { isConfirmationError } from '../identity/confirmation-error';
import { IdentityDialog } from '../identity/IdentityDialog';
import styles from './AiAgent.module.css';
import { fireProblem } from './claude-app-status';
import { CopyBox } from './CopyBox';

const c = t.aiAgent.claudeApp;
const copy = c.auto;
const TASKS_URL = 'https://claude.ai/code/routines';

type Pending = Omit<UpdateClaudeTriggerRequest, 'confirmation'>;

/**
 * Langkah 3: tugas milik pengguna di claude.ai dipanggil saat ada chat menunggu. Token hanya di
 * isian tak terkendali dan state dialog konfirmasi; server tidak pernah mengembalikannya.
 */
export function ClaudeAutoReplyCard({
  app,
  onChange,
  onTested,
}: {
  app: ClaudeApp;
  onChange: (response: ClaudeAppResponse) => void;
  onTested: () => void;
}) {
  const { connection, trigger } = app;
  const { productName } = useBrand();
  const configured = trigger.tokenTail !== null;
  const [editing, setEditing] = useState(false);
  const [fireUrl, setFireUrl] = useState('');
  const [enableNow, setEnableNow] = useState(true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState<Pending | null>(null);
  const [saved, setSaved] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const tokenRef = useRef<HTMLInputElement>(null);
  const test = useMutation({
    mutationFn: endpoints.aiAgents.testClaudeTrigger,
    onMutate: () => {
      setSaved(false);
      setFailure(null);
    },
    onSettled: onTested,
  });

  const problem = fireProblem(trigger.lastCode);
  const status: { tone: StatusTone; label: string } = problem
    ? { tone: problem.permanent ? 'danger' : 'warning', label: copy.problem }
    : trigger.enabled
      ? { tone: 'success', label: copy.on }
      : { tone: 'neutral', label: copy.off };
  const head = (
    <div className={styles.cardHeadRow}>
      <div className={styles.cardHead}>
        <h2 id="claude-auto" className={styles.cardTitle}>
          {copy.title}
        </h2>
        <p className={styles.hint}>{connection ? copy.hint : copy.locked}</p>
      </div>
      {connection && configured ? <StatusBadge {...status} /> : null}
    </div>
  );
  if (!connection || connection.mode !== 'reply') {
    return (
      <section className={styles.card} aria-labelledby="claude-auto">
        {head}
        {connection ? <Notice tone="info">{copy.needReply}</Notice> : null}
      </section>
    );
  }

  const ask = (next: Pending) => {
    setSaved(false);
    setFailure(null);
    test.reset();
    setPending(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const token = tokenRef.current?.value.trim() ?? '';
    const url = fireUrl.trim();
    const parsed = claudeTriggerInputSchema.safeParse({
      enabled: enableNow,
      ...(url ? { fireUrl: url } : {}),
      ...(token ? { token } : {}),
    });
    const problems = parsed.success ? {} : zodFieldErrors(parsed.error);
    if (!configured && url === '') problems.fireUrl = copy.fireUrlRequired;
    // Token hanya berlaku untuk tugasnya sendiri: tugas baru selalu butuh token baru.
    if (token === '' && (!configured || url !== '')) problems.token = copy.tokenRequired;
    setErrors(problems);
    if (parsed.success && Object.keys(problems).length === 0) ask(parsed.data);
  };
  const save = async (confirmation: IdentityConfirmation) => {
    if (!pending) return;
    try {
      const response = await endpoints.aiAgents.updateClaudeTrigger({ ...pending, confirmation });
      setPending(null);
      setEditing(false);
      setFireUrl('');
      setSaved(true);
      onChange(response);
    } catch (caught) {
      if (isConfirmationError(caught)) throw caught;
      setPending(null);
      if (isApiError(caught) && caught.details.length > 0) {
        setEditing(true);
        setErrors(apiFieldErrors(caught.details));
      } else setFailure(isApiError(caught) ? caught.message : t.api.network);
    }
  };

  const turningOff = pending !== null && !pending.enabled && trigger.enabled;
  const open = editing || !configured;
  return (
    <section className={styles.card} aria-labelledby="claude-auto">
      {head}
      {!app.reachable ? (
        <Notice tone="warning">
          {copy.needInternet} {open ? copy.localTask : null}
        </Notice>
      ) : null}
      {problem && !test.data ? (
        <Notice tone={problem.permanent ? 'danger' : 'warning'}>{problem.message}</Notice>
      ) : null}
      {saved ? (
        <Notice tone="success" role="status">
          {copy.saved}
        </Notice>
      ) : null}
      {test.data ? (
        <Notice tone={test.data.ok ? 'success' : 'danger'} role="status">
          {test.data.message}
        </Notice>
      ) : null}
      {failure || test.isError ? (
        <Notice tone="danger" role="alert">
          {failure ?? (isApiError(test.error) ? test.error.message : t.api.network)}
        </Notice>
      ) : null}
      {open ? (
        <form className={styles.form} onSubmit={submit} noValidate>
          <GuideSteps
            steps={[
              { text: copy.stepTask, link: { label: copy.openTasks, href: TASKS_URL } },
              {
                text: copy.stepPrompt,
                content: <CopyBox label={copy.prompt} text={c.taskPrompt(productName)} prose />,
              },
              { text: copy.stepConnector(productName) },
              { text: copy.stepTrigger },
            ]}
          />
          <TextField
            label={copy.fireUrl}
            hint={configured ? copy.fireUrlKeep : copy.fireUrlHint}
            value={fireUrl}
            onChange={(event) => setFireUrl(event.target.value)}
            error={errors.fireUrl}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
            maxLength={300}
          />
          <SecretField
            ref={tokenRef}
            label={trigger.tokenTail ? copy.tokenReplace(trigger.tokenTail) : copy.token}
            hint={copy.tokenHint}
            error={errors.token}
            maxLength={420}
          />
          <Checkbox checked={enableNow} onChange={(event) => setEnableNow(event.target.checked)}>
            {copy.turnOnAfterSave}
          </Checkbox>
          <FormActions>
            {configured ? (
              <Button
                onClick={() => {
                  setEditing(false);
                  setErrors({});
                  setFireUrl('');
                }}
              >
                {t.aiAgent.cancel}
              </Button>
            ) : null}
            <Button type="submit" variant="primary">
              {copy.save}
            </Button>
          </FormActions>
        </form>
      ) : (
        <div className={styles.buttons}>
          <Button
            variant={trigger.enabled ? 'secondary' : 'primary'}
            onClick={() => ask({ enabled: !trigger.enabled })}
          >
            {trigger.enabled ? copy.turnOff : copy.turnOn}
          </Button>
          <Button loading={test.isPending} onClick={() => test.mutate()}>
            {test.isPending ? null : <Icon icon={Zap} size={16} />}
            {test.isPending ? copy.testing : copy.test}
          </Button>
          <Button
            onClick={() => {
              setEnableNow(true);
              setEditing(true);
            }}
          >
            {copy.edit}
          </Button>
        </div>
      )}
      <p className={styles.hint}>{copy.limits}</p>
      {trigger.runs.length > 0 ? (
        <div className={styles.fieldset}>
          <h3 className={styles.legend}>{copy.runs}</h3>
          <ul className={styles.list}>
            {trigger.runs.map((run) => (
              <RunRow key={run.id} run={run} />
            ))}
          </ul>
        </div>
      ) : null}
      <IdentityDialog
        open={pending !== null}
        title={turningOff ? copy.offTitle : copy.confirmTitle}
        body={turningOff ? copy.offBody : copy.confirmBody}
        confirmLabel={turningOff ? copy.turnOff : copy.save}
        pendingLabel={c.pending}
        requireCode
        onCancel={() => setPending(null)}
        onConfirm={save}
      />
    </section>
  );
}

function RunRow({ run }: { run: ClaudeFireRun }) {
  const time = formatDateTime(run.createdAt);
  const problem = fireProblem(run.code);
  return (
    <li className={styles.run}>
      <span className={styles.rowMain}>
        <span className={styles.rowTitle}>{time}</span>
        <span className={styles.rowMeta}>
          {[
            run.kind === 'test' ? copy.runTest : null,
            problem ? problem.message : copy.runWaiting(run.waiting),
          ]
            .filter((part) => part !== null)
            .join(' · ')}
        </span>
      </span>
      {run.sessionUrl ? (
        <a
          className={styles.runLink}
          href={run.sessionUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={copy.openSessionAt(time)}
        >
          <span>
            <LinkLabel label={copy.openSession} />
          </span>
        </a>
      ) : null}
      <StatusBadge
        tone={run.code === null ? 'neutral' : problem ? 'danger' : 'success'}
        label={run.code === null ? copy.runPending : problem ? copy.runFailed : copy.runOk}
      />
    </li>
  );
}
