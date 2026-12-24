import { createContactRequestSchema, type Contact } from '@balesin/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Dialog, DialogActions } from '../../components/ui/Dialog';
import { TextField } from '../../components/ui/Field';
import { Notice } from '../../components/ui/Notice';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { apiFieldErrors, zodFieldErrors } from '../../lib/form';
import { contactIdentity } from '../inbox/contact-identity';
import { ContactFormFields } from '../inbox/ContactFormFields';
import { storeContact } from '../inbox/inbox-queries';
import { useContactForm } from '../inbox/use-contact-form';
import { refreshContactLists } from './contact-queries';
import styles from './Contacts.module.css';

const c = t.contacts;
const p = t.inbox.panel;

/**
 * Tambah kontak manual (`contacts.manage`): nomor WhatsApp + nama format bebas (mis.
 * `ID+NAMA@AREA`), email, catatan, atribut. Nomor yang sudah tersimpan TIDAK ditimpa: kontaknya
 * ditunjukkan supaya tim membuka yang sudah ada.
 */
export function ContactCreateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (contact: Contact) => void;
}) {
  const queryClient = useQueryClient();
  const form = useContactForm(null);
  const [phone, setPhone] = useState('');
  const [existing, setExisting] = useState<Contact | null>(null);

  const save = useMutation({
    mutationFn: (body: Parameters<typeof endpoints.crm.createContact>[0]) =>
      endpoints.crm.createContact(body),
    onSuccess: ({ contact, created }) => {
      storeContact(queryClient, contact);
      if (!created) {
        setExisting(contact);
        return;
      }
      refreshContactLists(queryClient);
      onCreated(contact);
    },
    onError: (error) => {
      if (isApiError(error) && error.details.length > 0) {
        form.setErrors(apiFieldErrors(error.details));
      }
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setExisting(null);
    const attributes = form.readAttributes();
    const parsed = createContactRequestSchema.safeParse({
      phone,
      name: form.name,
      email: form.email.trim() ? form.email : undefined,
      notes: form.notes.trim() ? form.notes : undefined,
      attributes: attributes ?? [],
    });
    if (!parsed.success) {
      form.setErrors(zodFieldErrors(parsed.error));
      return;
    }
    if (!attributes) return;
    form.setErrors({});
    save.mutate(parsed.data);
  };

  const general =
    save.isError && !(isApiError(save.error) && save.error.details.length > 0) ? save.error : null;

  return (
    <Dialog open title={c.createTitle} description={c.createBody} onRequestClose={onClose}>
      <form className={styles.dialogForm} onSubmit={submit} noValidate>
        <TextField
          label={c.createPhone}
          hint={c.createPhoneHint}
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
            setExisting(null);
          }}
          error={form.errors.phone}
          inputMode="tel"
          autoComplete="off"
          maxLength={32}
        />
        <ContactFormFields
          form={form}
          nameLabel={c.createName}
          nameHint={c.createNameHint}
          markOptional
        />
        {existing ? (
          <Notice tone="warning" role="alert">
            {c.createExists(contactIdentity(existing).name)}{' '}
            <Link to="/kontak/$contactId" params={{ contactId: existing.id }}>
              {c.createOpenExisting}
            </Link>
          </Notice>
        ) : null}
        {general ? (
          <Notice tone="danger" role="alert">
            {isApiError(general) ? general.message : t.api.network}
          </Notice>
        ) : null}
        <DialogActions>
          <Button onClick={onClose}>{p.cancel}</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            {save.isPending ? p.saving : c.createSave}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
