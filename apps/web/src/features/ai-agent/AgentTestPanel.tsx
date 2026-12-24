import { AI_AGENT_LIMITS, AI_HANDOFF_REASON_LABELS, type AiHandoffReason } from '@balesin/shared';
import { RotateCcw, SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { cx } from '../../lib/cx';
import type { FieldErrors } from '../../lib/form';
import { parseAgentForm, type AgentForm } from './agent-form';
import styles from './AiAgent.module.css';

const c = t.aiAgent.test;

interface Turn {
  role: 'customer' | 'agent';
  text: string;
  durationMs?: number;
  handoff?: AiHandoffReason;
}

/**
 * Uji coba isi formulir yang sedang diedit (belum perlu disimpan). Memanggil Claude sungguhan, tetapi
 * tidak menyimpan percakapan dan tidak mengirim apa pun ke pelanggan.
 */
export function AgentTestPanel({
  form,
  connected,
  onInvalid,
}: {
  form: AgentForm;
  connected: boolean;
  onInvalid: (errors: FieldErrors) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const logRef = useRef<HTMLDivElement>(null);
  // Balasan yang datang setelah "Ulangi" dibuang.
  const session = useRef(0);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [turns, pending]);

  const ended = turns.at(-1)?.handoff !== undefined;
  const full = turns.length >= AI_AGENT_LIMITS.testMessages;

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (message === '' || pending) return;
    const parsed = parseAgentForm(form);
    if (!parsed.input) {
      setError(c.incomplete);
      onInvalid(parsed.errors);
      return;
    }
    const next: Turn[] = [...turns, { role: 'customer', text: message }];
    const current = session.current;
    setTurns(next);
    setText('');
    setError(null);
    setPending(true);
    try {
      const result = await endpoints.aiAgents.test({
        agent: parsed.input,
        messages: next.map(({ role, text: body }) => ({ role, text: body })),
      });
      if (current !== session.current) return;
      setTurns([
        ...next,
        {
          role: 'agent',
          text: result.text ?? c.silentHandoff,
          durationMs: result.durationMs,
          ...(result.action === 'handoff' ? { handoff: result.reason ?? 'failed' } : {}),
        },
      ]);
    } catch (caught) {
      if (current !== session.current) return;
      setTurns(turns);
      setText(message);
      setError(isApiError(caught) ? caught.message : t.api.network);
    } finally {
      if (current === session.current) setPending(false);
    }
  };

  const restart = () => {
    session.current += 1;
    setTurns([]);
    setPending(false);
    setError(null);
  };

  return (
    <section className={cx(styles.card, styles.test)} aria-labelledby="agent-test">
      <div className={styles.cardHeadRow}>
        <div className={styles.cardHead}>
          <h2 id="agent-test" className={styles.cardTitle}>
            {c.title}
          </h2>
          <p className={styles.hint}>{c.hint}</p>
        </div>
        {turns.length > 0 ? (
          <Button variant="ghost" onClick={restart}>
            <Icon icon={RotateCcw} size={16} />
            {c.restart}
          </Button>
        ) : null}
      </div>
      <div ref={logRef} className={styles.log} role="log" aria-label={c.logLabel} tabIndex={0}>
        {turns.length === 0 ? <p className={styles.logEmpty}>{c.empty}</p> : null}
        {turns.map((turn, index) => (
          <div key={index} className={cx(styles.turn, turn.role === 'agent' && styles.turnAgent)}>
            <p className={styles.bubble}>{turn.text}</p>
            {turn.handoff ? (
              <p className={styles.turnMeta}>{c.handoff(AI_HANDOFF_REASON_LABELS[turn.handoff])}</p>
            ) : turn.durationMs !== undefined ? (
              <p className={styles.turnMeta}>{c.duration(turn.durationMs)}</p>
            ) : null}
          </div>
        ))}
        {pending ? <p className={styles.turnMeta}>{c.typing}</p> : null}
      </div>
      {error ? (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      ) : null}
      {!connected ? (
        <p className={styles.hint}>{c.notConnected}</p>
      ) : ended || full ? (
        <p className={styles.hint}>{ended ? c.ended : c.full}</p>
      ) : (
        <form className={styles.testForm} onSubmit={(event) => void send(event)}>
          <TextField
            label={c.inputLabel}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={AI_AGENT_LIMITS.testMessage}
            placeholder={c.placeholder}
            autoComplete="off"
            className={styles.testInput}
          />
          <Button type="submit" variant="primary" aria-label={c.send} disabled={pending}>
            <Icon icon={SendHorizontal} size={16} />
          </Button>
        </form>
      )}
    </section>
  );
}
