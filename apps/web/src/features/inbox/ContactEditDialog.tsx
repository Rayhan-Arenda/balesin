import { CHANNEL_TYPE_LABELS, updateContactRequestSchema, type Contact } from '@balesin/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Dialog, DialogActions } from '../../components/ui/Dialog';
import { Notice } from '../../components/ui/Notice';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import { apiFieldErrors, zodFieldErrors } from '../../lib/form';
import { refreshContactLists } from '../contacts/contact-queries';
import { formatPhone, formatUsername } from './contact-identity';
import { ContactFormFields } from './ContactFormFields';
import styles from './ContactPanel.module.css';
import { storeContact } from './inbox-queries';
import { useContactForm } from './use-contact-form';

const p = t.inbox.panel;
const d = t.inbox.detail;

/**
 * Ubah kontak (`contacts.manage`): nama dari tim (kosong = kembali ke nama profil WhatsApp), email,
 * catatan kontak, dan atribut. Nomor/username hanya ditampilkan (identitas dari channel). Atribut
 * dikirim sebagai daftar LENGKAP (mengganti).
 */
export function ContactEditDialog({
  contact,
  open,
  onClose,
  onSaved,
}: {
  contact: Contact;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const form = useContactForm(contact);

  const save = useMutation({
    mutationFn: (body: Parameters<typeof endpoints.inbox.updateContact>[1]) =>
      endpoints.inbox.updateContact(contact.id, body),
    onSuccess: ({ contact: updated }) => {
      storeContact(queryClient, updated);
      refreshContactLists(queryClient);
      onSaved();
    },
    onError: (error) => {
      if (isApiError(error) && error.details.length > 0) {
        form.setErrors(apiFieldErrors(error.details));
      }
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const attributes = form.readAttributes();
    if (!attributes) return;
    const parsed = updateContactRequestSchema.safeParse({
      name: form.name.trim() ? form.name : null,
      email: form.email.trim() ? form.email : null,
      notes: form.notes.trim() ? form.notes : null,
      attributes,
    });
    if (!parsed.success) {
      form.setErrors(zodFieldErrors(parsed.error));
      return;
    }
    form.setErrors({});
    save.mutate(parsed.data);
  };

  const general =
    save.isError && !(isApiError(save.error) && save.error.details.length > 0) ? save.error : null;
  const handle =
    formatPhone(contact.phone) ?? formatUsername(contact.waUsername) ?? contact.channelHandle;

  return (
    <Dialog
      open={open}
      title={p.contactEditTitle}
      description={[handle, CHANNEL_TYPE_LABELS[contact.channelType]].filter(Boolean).join(' · ')}
      onRequestClose={onClose}
    >
      <form className={styles.form} onSubmit={submit} noValidate>
        <ContactFormFields
          form={form}
          nameLabel={d.teamName}
          nameHint={p.teamNameHint}
          nameAction={
            contact.profileName && form.name ? (
              <Button variant="ghost" onClick={() => form.setName('')}>
                {p.useWhatsAppName}
              </Button>
            ) : null
          }
        />
        {general ? (
          <Notice tone="danger" role="alert">
            {isApiError(general) ? general.message : t.api.network}
          </Notice>
        ) : null}
        <DialogActions>
          <Button onClick={onClose}>{p.cancel}</Button>
          <Button type="submit" variant="primary" loading={save.isPending}>
            {save.isPending ? p.saving : p.save}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
