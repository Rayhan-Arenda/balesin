import { useId } from 'react';
import { CopyButton } from '../../components/ui/CopyButton';
import { t } from '../../i18n/id';
import { cx } from '../../lib/cx';
import styles from './AiAgent.module.css';

const c = t.aiAgent.claudeApp;

/** Teks yang disalin ke Claude: alamat, kunci, perintah (monospace) atau pesan (`prose`). */
export function CopyBox({
  label,
  text,
  hint,
  prose = false,
}: {
  label: string;
  text: string;
  hint?: string;
  prose?: boolean;
}) {
  const id = useId();
  return (
    <div className={styles.copy}>
      <span id={id} className={styles.copyLabel}>
        {label}
      </span>
      <div className={styles.copyBox}>
        {/* Teks biasa yang bisa dipilih, supaya bisa disalin manual bila clipboard ditolak. */}
        <div
          role="group"
          aria-labelledby={id}
          className={cx(styles.copyValue, prose && styles.copyProse)}
        >
          {text}
        </div>
        <CopyButton
          text={text}
          label={c.copy}
          ariaLabel={`${c.copy} ${label}`}
          copiedLabel={c.copied}
          announcement={`${label}: ${c.copied}`}
        />
      </div>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
    </div>
  );
}
