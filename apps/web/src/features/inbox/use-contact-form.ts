import type { AttributeDefinition, Contact } from '@balesin/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FieldErrors } from '../../lib/form';
import {
  collectAttributes,
  splitAttributes,
  type AttributeValues,
} from '../contacts/attribute-values';
import { contactAttributesQuery } from '../contacts/contact-queries';

export interface AttributeRow {
  /** Kunci render stabil (bukan dari data). */
  key: number;
  name: string;
  value: string;
}

export interface ContactForm {
  definitions: readonly AttributeDefinition[];
  name: string;
  setName: (value: string) => void;
  email: string;
  setEmail: (value: string) => void;
  notes: string;
  setNotes: (value: string) => void;
  definedValues: AttributeValues;
  setDefinedValue: (key: string, value: string) => void;
  freeRows: readonly AttributeRow[];
  setFreeRows: (update: (current: readonly AttributeRow[]) => AttributeRow[]) => void;
  addFreeRow: () => void;
  errors: FieldErrors;
  setErrors: (errors: FieldErrors) => void;
  /** Atribut lengkap siap kirim, atau `null` (galatnya sudah ditampilkan). */
  readAttributes: () => { key: string; value: string }[] | null;
}

/**
 * Isian kontak yang dipakai bersama dialog "Ubah kontak" dan "Tambah kontak": nama, email, catatan,
 * atribut BERDEFINISI (Pengaturan → Atribut kontak, divalidasi `validateAttributeValues` seperti
 * server), dan atribut bebas kunci/nilai.
 */
export function useContactForm(contact: Contact | null): ContactForm {
  const definitions = useQuery(contactAttributesQuery).data ?? [];
  const stored = contact?.attributes ?? [];
  const [name, setName] = useState(contact?.name ?? '');
  const [email, setEmail] = useState(contact?.email ?? '');
  const [notes, setNotes] = useState(contact?.notes ?? '');
  const split = splitAttributes(definitions, stored);
  const [defined, setDefined] = useState<AttributeValues | null>(null);
  const [rows, setRows] = useState<AttributeRow[] | null>(null);
  // Definisi dimuat setelah dialog terbuka: isian awal dibagi begitu definisinya ada.
  const definedValues = defined ?? split.defined;
  const freeRows =
    rows ?? split.free.map((item, index) => ({ key: index, name: item.key, value: item.value }));
  const [nextKey, setNextKey] = useState(stored.length);
  const [errors, setErrors] = useState<FieldErrors>({});

  return {
    definitions,
    name,
    setName,
    email,
    setEmail,
    notes,
    setNotes,
    definedValues,
    setDefinedValue: (key, value) => setDefined({ ...definedValues, [key]: value }),
    freeRows,
    setFreeRows: (update) => setRows(update(freeRows)),
    addFreeRow: () => {
      setRows([...freeRows, { key: nextKey, name: '', value: '' }]);
      setNextKey((value) => value + 1);
    },
    errors,
    setErrors,
    readAttributes: () => {
      const free = freeRows
        .filter((row) => row.name.trim() || row.value.trim())
        .map((row) => ({ key: row.name, value: row.value }));
      const result = collectAttributes(definitions, definedValues, free);
      if (result.ok) return result.values;
      setErrors(result.errors);
      return null;
    },
  };
}
