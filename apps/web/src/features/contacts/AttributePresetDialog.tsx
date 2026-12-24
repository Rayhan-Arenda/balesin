import { useMutation } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '../../components/ui/Button';
import { Checkbox } from '../../components/ui/Checkbox';
import { Dialog, DialogActions } from '../../components/ui/Dialog';
import { Notice } from '../../components/ui/Notice';
import { t } from '../../i18n/id';
import { isApiError } from '../../lib/api/client';
import { endpoints } from '../../lib/api/endpoints';
import type { missingPresets } from './attribute-presets';
import styles from './Attributes.module.css';

const a = t.attributes;

/**
 * Tambah beberapa atribut kontak umum sekaligus (nama depan/belakang, tanggal lahir, alamat). Dibuat
 * satu per satu lewat endpoint definisi; bila salah satu gagal, yang sudah jadi tetap dan sisanya
 * bisa dicoba lagi.
 */
export function AttributePresetDialog({
  presets,
  onClose,
  onChanged,
}: {
  presets: ReturnType<typeof missingPresets>;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const chosen = presets.filter((preset) => !skipped.has(preset.label));

  const save = useMutation({
    mutationFn: async () => {
      for (const { label, type } of chosen) {
        await endpoints.attributes.create(
          { kind: 'contact' },
          { key: label, label, type, required: false, options: [] },
        );
      }
    },
    onSuccess: onClose,
    onSettled: onChanged,
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (chosen.length > 0) save.mutate();
  };

  return (
    <Dialog open title={a.presetTitle} description={a.presetBody} onRequestClose={onClose}>
      <form className={styles.form} onSubmit={submit}>
        <div className={styles.presets}>
          {presets.map((preset) => (
            <Checkbox
              key={preset.label}
              checked={!skipped.has(preset.label)}
              onChange={(event) => {
                const next = new Set(skipped);
                if (event.target.checked) next.delete(preset.label);
                else next.add(preset.label);
                setSkipped(next);
              }}
            >
              {preset.label}
            </Checkbox>
          ))}
        </div>
        {save.isError ? (
          <Notice tone="danger" role="alert">
            {isApiError(save.error) ? save.error.message : t.api.network}
          </Notice>
        ) : null}
        <DialogActions>
          <Button onClick={onClose}>{a.cancel}</Button>
          <Button
            type="submit"
            variant="primary"
            disabled={chosen.length === 0}
            loading={save.isPending}
          >
            {save.isPending ? a.saving : a.presetSave(chosen.length)}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
