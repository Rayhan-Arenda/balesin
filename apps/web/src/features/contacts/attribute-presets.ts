import type { AttributeDefinition, AttributeType } from '@balesin/shared';
import { t } from '../../i18n/id';

const a = t.attributes;

/** Isian kontak yang umum dipakai. Kunci = label, sama seperti bawaan dialog "Buat atribut". */
const CONTACT_ATTRIBUTE_PRESETS: readonly { label: string; type: AttributeType }[] = [
  { label: a.presetLabels.firstName, type: 'text' },
  { label: a.presetLabels.lastName, type: 'text' },
  { label: a.presetLabels.birthDate, type: 'date' },
  { label: a.presetLabels.city, type: 'text' },
  { label: a.presetLabels.province, type: 'text' },
  // Teks, bukan angka: nol di depan tidak boleh hilang.
  { label: a.presetLabels.postalCode, type: 'text' },
];

const fold = (key: string) => key.toLocaleLowerCase('id-ID');

/** Isian umum yang belum ada di organisasi ini, sebanyak sisa jatah atribut. */
export function missingPresets(attributes: readonly AttributeDefinition[], max: number) {
  const used = new Set(attributes.map((item) => fold(item.key)));
  return CONTACT_ATTRIBUTE_PRESETS.filter((preset) => !used.has(fold(preset.label))).slice(
    0,
    Math.max(0, max - attributes.length),
  );
}
