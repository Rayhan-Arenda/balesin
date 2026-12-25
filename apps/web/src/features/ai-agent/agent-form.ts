import {
  AI_AGENT_LIMITS,
  AI_MODELS,
  aiAgentInputSchema,
  type AiAgent,
  type AiAgentDocument,
  type AiAgentInput,
} from '@balesin/shared';
import { t } from '../../i18n/id';
import { zodFieldErrors, type FieldErrors } from '../../lib/form';

const c = t.aiAgent.editor;

/** Isi formulir: angka & kata kunci sebagai teks supaya bisa diketik bebas. */
export type AgentForm = Omit<AiAgentInput, 'maxReplies' | 'handoffKeywords' | 'handoffMessage'> & {
  maxReplies: string;
  handoffKeywords: string;
  handoffMessage: string;
};

export function emptyAgentForm(): AgentForm {
  return {
    name: '',
    description: '',
    enabled: true,
    model: AI_MODELS[0],
    speed: 'fast',
    tone: 'friendly',
    replyLength: 'short',
    skill: '',
    documents: [],
    handoffKeywords: c.defaultKeywords,
    handoffMessage: '',
    maxReplies: '',
    channelIds: [],
  };
}

export function agentFormFrom(agent: AiAgent): AgentForm {
  const { id: _id, updatedAt: _updatedAt, ...values } = agent;
  return {
    ...values,
    handoffKeywords: agent.handoffKeywords.join(', '),
    handoffMessage: agent.handoffMessage ?? '',
    maxReplies: agent.maxReplies === null ? '' : String(agent.maxReplies),
  };
}

/** Isian angka opsional: kosong = `null` (tanpa batas), bukan angka = `undefined` (ditolak skema). */
export function optionalNumber(value: string): number | null | undefined {
  const text = value.trim();
  if (text === '') return null;
  return /^\d+$/.test(text) ? Number(text) : undefined;
}

export function parseAgentForm(
  form: AgentForm,
): { input: AiAgentInput; errors: null } | { input: null; errors: FieldErrors } {
  const parsed = aiAgentInputSchema.safeParse({
    ...form,
    maxReplies: optionalNumber(form.maxReplies),
    handoffKeywords: form.handoffKeywords
      .split(/[,\n]/)
      .map((word) => word.trim())
      .filter((word) => word !== ''),
  });
  return parsed.success
    ? { input: parsed.data, errors: null }
    : { input: null, errors: zodFieldErrors(parsed.error) };
}

export function knowledgeLength(form: Pick<AgentForm, 'skill' | 'documents'>): number {
  return form.skill.length + form.documents.reduce((sum, item) => sum + item.content.length, 0);
}

const TEXT_FILE = /\.(md|markdown|txt)$/i;

/**
 * Berkas yang dipilih → isi formulir. `SKILL.md` mengisi kotak skill; berkas teks lain menjadi berkas
 * pendukung (judul sama = diganti). Berkas bukan teks ditolak dengan namanya.
 */
export async function importSkillFiles(
  files: readonly File[],
  current: Pick<AgentForm, 'skill' | 'documents'>,
): Promise<{ skill: string; documents: AiAgentDocument[]; rejected: string[]; added: number }> {
  let { skill } = current;
  const documents = new Map(current.documents.map((item) => [item.title, item.content]));
  const rejected: string[] = [];
  let added = 0;
  for (const file of files) {
    const content = TEXT_FILE.test(file.name) ? (await file.text()).trim() : '';
    if (content === '' || content.includes('\u0000')) {
      rejected.push(file.name);
      continue;
    }
    if (/^skill\.(md|markdown)$/i.test(file.name)) skill = content;
    else documents.set(file.name.slice(0, AI_AGENT_LIMITS.documentTitle), content);
    added += 1;
  }
  return {
    skill,
    documents: [...documents].map(([title, content]) => ({ title, content })),
    rejected,
    added,
  };
}
