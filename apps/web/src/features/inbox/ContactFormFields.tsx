import { Plus, Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '../../components/ui/Button';
import { TextAreaField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { IconButton } from '../../components/ui/IconButton';
import { t } from '../../i18n/id';
import { AttributeFields } from '../contacts/AttributeFields';
import styles from './ContactPanel.module.css';
import type { AttributeRow, ContactForm } from './use-contact-form';

const p = t.inbox.panel;

/** Atribut per kontak (definisi + bebas), sama dengan batas server. */
const ATTRIBUTES_MAX = 30;

export function ContactFormFields({
  form,
  nameLabel,
  nameHint,
  nameAction,
  markOptional = false,
}: {
  form: ContactForm;
  nameLabel: string;
  nameHint: string;
  /** Tindakan di bawah nama (mis. "Pakai nama WhatsApp"). */
  nameAction?: ReactNode;
  /** Tandai email & catatan "Opsional" (dialog dengan isian wajib). */
  markOptional?: boolean;
}) {
  const { definitions, errors, freeRows, setFreeRows } = form;
  const updateRow = (key: number, patch: Partial<AttributeRow>) =>
    setFreeRows((current) =>
      current.map((item) => (item.key === key ? { ...item, ...patch } : item)),
    );

  return (
    <>
      <div className={styles.nameField}>
        <TextField
          label={nameLabel}
          hint={nameHint}
          value={form.name}
          onChange={(event) => form.setName(event.target.value)}
          error={errors.name}
          autoComplete="off"
          maxLength={256}
          dir="auto"
        />
        {nameAction}
      </div>
      <TextField
        label={p.email}
        optional={markOptional}
        type="email"
        value={form.email}
        onChange={(event) => form.setEmail(event.target.value)}
        error={errors.email}
        autoComplete="off"
        maxLength={254}
      />
      <TextAreaField
        label={p.notes}
        optional={markOptional}
        hint={p.notesHint}
        value={form.notes}
        onChange={(event) => form.setNotes(event.target.value)}
        error={errors.notes}
        rows={3}
        maxLength={2000}
        dir="auto"
      />
      {definitions.length > 0 ? (
        <fieldset className={styles.attributes}>
          <legend className={styles.legend}>{p.attributes}</legend>
          <AttributeFields
            definitions={definitions}
            values={form.definedValues}
            onChange={form.setDefinedValue}
            errors={errors}
          />
        </fieldset>
      ) : null}
      <fieldset className={styles.attributes}>
        <legend className={styles.legend}>
          {definitions.length > 0 ? t.attributes.otherAttributes : p.attributes}
        </legend>
        {freeRows.map((row, index) => (
          <div key={row.key} className={styles.attributeRow}>
            <TextField
              label={p.attributeKey}
              value={row.name}
              onChange={(event) => updateRow(row.key, { name: event.target.value })}
              error={errors[`attributes.${String(index)}.key`]}
              maxLength={40}
            />
            <TextField
              label={p.attributeValue}
              value={row.value}
              onChange={(event) => updateRow(row.key, { value: event.target.value })}
              error={errors[`attributes.${String(index)}.value`]}
              maxLength={500}
            />
            <IconButton
              label={p.removeAttribute(row.name)}
              icon={Trash2}
              onClick={() =>
                setFreeRows((current) => current.filter((item) => item.key !== row.key))
              }
              className={styles.attributeRemove}
            />
          </div>
        ))}
        {errors.attributes ? <p className={styles.fieldError}>{errors.attributes}</p> : null}
        {freeRows.length + definitions.length < ATTRIBUTES_MAX ? (
          <Button variant="ghost" onClick={form.addFreeRow}>
            <Icon icon={Plus} size={16} />
            {p.addAttribute}
          </Button>
        ) : null}
      </fieldset>
    </>
  );
}
