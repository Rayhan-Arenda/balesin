import {
  AI_AGENT_LIMITS,
  AI_MODELS,
  AI_MODEL_LABELS,
  AI_REPLY_LENGTHS,
  AI_SPEEDS,
  AI_TONES,
  type AiAgent,
  type AiAgentListResponse,
} from '@balesin/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import { FileText, FileUp, Trash2 } from 'lucide-react';
import { useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { LoadFailedIllustration } from '../../components/illustrations/illustrations';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { EmptyState } from '../../components/ui/EmptyState';
import { SelectField, TextAreaField, TextField } from '../../components/ui/Field';
import { FormActions } from '../../components/ui/FormActions';
import { Icon } from '../../components/ui/Icon';
import { IconButton } from '../../components/ui/IconButton';
import { Notice } from '../../components/ui/Notice';
import { Page } from '../../components/ui/Page';
import { Skeleton, SkeletonRegion } from '../../components/ui/Skeleton';
import { SubmitButton } from '../../components/ui/SubmitButton';
import { Switch } from '../../components/ui/Switch';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { apiFieldErrors, type FieldErrors } from '../../lib/form';
import {
  agentFormFrom,
  emptyAgentForm,
  importSkillFiles,
  knowledgeLength,
  parseAgentForm,
  type AgentForm,
} from './agent-form';
import { aiAgentKeys, aiAgentQuery, aiAgentsQuery, aiSettingsQuery } from './ai-agent-queries';
import { AgentTestPanel } from './AgentTestPanel';
import styles from './AiAgent.module.css';
import './route-state';

const c = t.aiAgent.editor;

/** Buat agent baru. */
export function AiAgentNewPage() {
  return <EditorLoader agentId={null} />;
}

/** Ubah agent (`/ai-agent/$agentId`). */
export function AiAgentEditorPage() {
  const { agentId } = useParams({ from: '/_app/ai-agent/$agentId' });
  return <EditorLoader key={agentId} agentId={agentId} />;
}

function EditorLoader({ agentId }: { agentId: string | null }) {
  const agent = useQuery({ ...aiAgentQuery(agentId ?? ''), enabled: agentId !== null });
  const list = useQuery(aiAgentsQuery);
  const settings = useQuery(aiSettingsQuery);
  const failed = agent.error ?? list.error ?? settings.error;
  const ready = list.data && settings.data && (agentId === null || agent.data);

  if (ready) {
    return (
      <Page title={agent.data?.agent.name}>
        <AgentEditor
          agent={agent.data?.agent ?? null}
          channels={list.data.channels}
          agents={list.data.agents}
          connected={settings.data.settings.connected}
        />
      </Page>
    );
  }
  return (
    <Page>
      <div className={styles.content}>
        {failed ? (
          <EmptyState
            illustration={<LoadFailedIllustration />}
            title={c.loadFailedTitle}
            body={isApiError(failed) ? failed.message : t.api.network}
            actions={
              <Button
                variant="primary"
                onClick={() => {
                  if (agentId !== null) void agent.refetch();
                  void list.refetch();
                  void settings.refetch();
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

function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className={styles.card} aria-labelledby={id}>
      <div className={styles.cardHead}>
        <h2 id={id} className={styles.cardTitle}>
          {title}
        </h2>
        <p className={styles.hint}>{hint}</p>
      </div>
      {children}
    </section>
  );
}

function AgentEditor({
  agent,
  channels,
  agents,
  connected,
}: {
  agent: AiAgent | null;
  channels: AiAgentListResponse['channels'];
  agents: AiAgentListResponse['agents'];
  connected: boolean;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const created = useRouterState({ select: (state) => state.location.state.createdAgent });
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState<AgentForm>(() =>
    agent ? agentFormFrom(agent) : emptyAgentForm(),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(created === true);
  const [fileNotice, setFileNotice] = useState<{ added: number; rejected: string[] } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const set = <K extends keyof AgentForm>(key: K, value: AgentForm[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setSaved(false);
  };
  const reject = (problems: FieldErrors) => {
    setErrors(problems);
    setFailure(c.checkFields);
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setFailure(null);
    setErrors({});
    const parsed = parseAgentForm(form);
    if (!parsed.input) {
      reject(parsed.errors);
      return;
    }
    setSaving(true);
    try {
      const response = agent
        ? await endpoints.aiAgents.update(agent.id, parsed.input)
        : await endpoints.aiAgents.create(parsed.input);
      queryClient.setQueryData(aiAgentKeys.agent(response.agent.id), response);
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.list });
      if (agent) {
        setForm(agentFormFrom(response.agent));
        setSaved(true);
      } else {
        await navigate({
          to: '/ai-agent/$agentId',
          params: { agentId: response.agent.id },
          state: { createdAgent: true },
          replace: true,
        });
      }
    } catch (error) {
      if (isApiError(error) && error.details.length > 0) reject(apiFieldErrors(error.details));
      else setFailure(isApiError(error) ? error.message : t.api.network);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!agent || deleting) return;
    setDeleting(true);
    try {
      await endpoints.aiAgents.remove(agent.id);
      await navigate({ to: '/ai-agent', state: { deletedAgent: agent.name } });
      queryClient.removeQueries({ queryKey: aiAgentKeys.agent(agent.id) });
      void queryClient.invalidateQueries({ queryKey: aiAgentKeys.list });
    } catch (error) {
      setConfirmDelete(false);
      setDeleting(false);
      setFailure(isApiError(error) ? error.message : t.api.network);
    }
  };

  const pickFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    const result = await importSkillFiles(files, form);
    setForm((current) => ({ ...current, skill: result.skill, documents: result.documents }));
    setFileNotice({ added: result.added, rejected: result.rejected });
    setSaved(false);
  };

  // Galat per berkas datang sebagai `documents.0.content`; tampil satu baris di bawah daftar.
  const documentsError = Object.entries(errors).find(([key]) => key.startsWith('documents'))?.[1];
  const channelsError = Object.entries(errors).find(([key]) => key.startsWith('channelIds'))?.[1];
  const nameOf = (id: string) => agents.find((item) => item.id === id)?.name ?? '';

  return (
    <div className={styles.editor}>
      <form
        ref={formRef}
        className={styles.sections}
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        {!connected ? <Notice tone="warning">{c.notConnected}</Notice> : null}
        <Section id="agent-profile" title={c.profile.title} hint={c.profile.hint}>
          <TextField
            label={c.profile.name}
            hint={c.profile.nameHint}
            value={form.name}
            onChange={(event) => set('name', event.target.value)}
            error={errors.name}
            maxLength={AI_AGENT_LIMITS.name}
            autoComplete="off"
          />
          <TextAreaField
            label={c.profile.task}
            hint={c.profile.taskHint}
            value={form.description}
            onChange={(event) => set('description', event.target.value)}
            error={errors.description}
            maxLength={AI_AGENT_LIMITS.description}
            rows={3}
          />
          <div className={styles.columns}>
            <SelectField
              label={c.profile.tone}
              value={form.tone}
              onChange={(event) => set('tone', event.target.value as AgentForm['tone'])}
              options={AI_TONES.map((tone) => ({ value: tone, label: c.tones[tone] }))}
            />
            <SelectField
              label={c.profile.length}
              value={form.replyLength}
              onChange={(event) =>
                set('replyLength', event.target.value as AgentForm['replyLength'])
              }
              options={AI_REPLY_LENGTHS.map((length) => ({
                value: length,
                label: c.lengths[length],
              }))}
            />
          </div>
        </Section>

        <Section id="agent-skill" title={c.skill.title} hint={c.skill.hint}>
          <div className={styles.upload}>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".md,.markdown,.txt"
              hidden
              data-testid="skill-files"
              onChange={(event) => void pickFiles(event)}
            />
            <Button onClick={() => fileRef.current?.click()}>
              <Icon icon={FileUp} size={16} />
              {c.skill.upload}
            </Button>
            <span className={styles.hint}>{c.skill.uploadHint}</span>
          </div>
          {fileNotice ? (
            <Notice tone={fileNotice.rejected.length > 0 ? 'warning' : 'success'} role="status">
              {fileNotice.rejected.length > 0
                ? c.skill.rejected(fileNotice.rejected.join(', '))
                : c.skill.added(fileNotice.added)}
            </Notice>
          ) : null}
          <TextAreaField
            label={c.skill.body}
            hint={c.skill.bodyHint}
            value={form.skill}
            onChange={(event) => set('skill', event.target.value)}
            error={errors.skill}
            rows={12}
          />
          {form.documents.length > 0 ? (
            <ul className={styles.files} aria-label={c.skill.files}>
              {form.documents.map((document) => (
                <li key={document.title} className={styles.file}>
                  <Icon icon={FileText} size={16} />
                  <span className={styles.fileName}>{document.title}</span>
                  <span className={styles.rowMeta}>
                    {c.skill.characters(document.content.length)}
                  </span>
                  <IconButton
                    icon={Trash2}
                    label={c.skill.removeFile(document.title)}
                    onClick={() =>
                      set(
                        'documents',
                        form.documents.filter((item) => item !== document),
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          ) : null}
          {documentsError ? (
            <p className={styles.fieldError} role="alert">
              {documentsError}
            </p>
          ) : null}
          <p className={styles.hint}>
            {c.skill.total(knowledgeLength(form), AI_AGENT_LIMITS.knowledgeTotal)}
          </p>
        </Section>

        <Section id="agent-handoff" title={c.handoff.title} hint={c.handoff.hint}>
          <TextField
            label={c.handoff.keywords}
            hint={c.handoff.keywordsHint}
            value={form.handoffKeywords}
            onChange={(event) => set('handoffKeywords', event.target.value)}
            error={
              Object.entries(errors).find(([key]) => key.startsWith('handoffKeywords'))?.[1] ?? null
            }
            autoComplete="off"
          />
          <TextAreaField
            label={c.handoff.message}
            optional
            hint={c.handoff.messageHint}
            value={form.handoffMessage}
            onChange={(event) => set('handoffMessage', event.target.value)}
            error={errors.handoffMessage}
            maxLength={AI_AGENT_LIMITS.handoffMessage}
            rows={2}
          />
          <TextField
            label={c.handoff.maxReplies}
            optional
            hint={c.handoff.maxRepliesHint}
            value={form.maxReplies}
            onChange={(event) => set('maxReplies', event.target.value)}
            error={errors.maxReplies}
            inputMode="numeric"
            maxLength={2}
            className={styles.short}
          />
        </Section>

        <Section id="agent-model" title={c.model.title} hint={c.model.hint}>
          <div className={styles.columns}>
            <SelectField
              label={c.model.model}
              hint={c.model.notes[form.model]}
              value={form.model}
              onChange={(event) => set('model', event.target.value as AgentForm['model'])}
              options={AI_MODELS.map((model) => ({ value: model, label: AI_MODEL_LABELS[model] }))}
            />
            <SelectField
              label={c.model.speed}
              hint={c.model.speedNotes[form.speed]}
              value={form.speed}
              onChange={(event) => set('speed', event.target.value as AgentForm['speed'])}
              options={AI_SPEEDS.map((speed) => ({ value: speed, label: c.model.speeds[speed] }))}
            />
          </div>
        </Section>

        <Section id="agent-channels" title={c.channels.title} hint={c.channels.hint}>
          {channels.length === 0 ? (
            <p className={styles.empty}>{c.channels.empty}</p>
          ) : (
            <div className={styles.channelList} role="group" aria-labelledby="agent-channels">
              {channels.map((channel) => {
                const other =
                  channel.agentId !== null && channel.agentId !== agent?.id
                    ? nameOf(channel.agentId)
                    : null;
                return (
                  <Checkbox
                    key={channel.id}
                    checked={form.channelIds.includes(channel.id)}
                    disabled={other !== null || channel.claudeApp}
                    onChange={(event) =>
                      set(
                        'channelIds',
                        event.target.checked
                          ? [...form.channelIds, channel.id]
                          : form.channelIds.filter((id) => id !== channel.id),
                      )
                    }
                  >
                    <span className={styles.channelName}>
                      {channel.name}
                      <span className={styles.rowMeta}>
                        {channel.claudeApp
                          ? c.channels.takenByApp
                          : other !== null
                            ? c.channels.taken(other)
                            : (t.contacts.channelLabels[channel.type] ?? channel.type)}
                      </span>
                    </span>
                  </Checkbox>
                );
              })}
            </div>
          )}
          {channelsError ? (
            <p className={styles.fieldError} role="alert">
              {channelsError}
            </p>
          ) : null}
          <Switch checked={form.enabled} onChange={(enabled) => set('enabled', enabled)}>
            {c.channels.enabled}
          </Switch>
        </Section>

        {failure ? (
          <Notice tone="danger" role="alert">
            {failure}
          </Notice>
        ) : null}
        {saved ? (
          <Notice tone="success" role="status">
            {created === true && agent ? c.created : c.saved}
          </Notice>
        ) : null}
        <FormActions
          danger={
            agent ? (
              <Button
                variant="ghost"
                className={styles.dangerButton}
                onClick={() => setConfirmDelete(true)}
              >
                <Icon icon={Trash2} size={16} />
                {c.remove}
              </Button>
            ) : undefined
          }
        >
          <SubmitButton pending={saving} pendingLabel={c.saving}>
            {agent ? c.save : c.create}
          </SubmitButton>
        </FormActions>
      </form>
      <AgentTestPanel form={form} connected={connected} onInvalid={reject} />
      {agent ? (
        <ConfirmDialog
          open={confirmDelete}
          title={c.removeTitle(agent.name)}
          body={c.removeBody}
          cancelLabel={t.aiAgent.cancel}
          confirmLabel={deleting ? c.removing : c.remove}
          confirmVariant="danger"
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => void remove()}
        />
      ) : null}
    </div>
  );
}
