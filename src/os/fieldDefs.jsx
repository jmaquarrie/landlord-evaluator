// Custom field definitions: the labels, types and the add/edit form, shared by Settings > Fields
// and the contact page's "Edit custom fields".
import { useState } from 'react';
import { Select, TextInput, Toggle } from '../components/ui.jsx';
import { toastSaved } from './toast.js';
import { api } from './api.js';
import FormModal, { Fields, More } from './components/FormModal.jsx';

export const RECORD_TYPE_LABELS = {
  contact: 'Contacts', property: 'Properties', deal: 'Deals', project: 'Projects', entity: 'Entities', person: 'People',
  loan: 'Loans', insurance: 'Insurance', ledger: 'Money lines', task: 'Tasks', compliance: 'Compliance', tenancy: 'Tenancies',
};
export const FIELD_TYPES = ['text', 'number', 'currency', 'date', 'boolean', 'select', 'multiselect', 'url', 'email'];

const KINDS = { text: 'Text', number: 'Number', currency: 'Money', date: 'Date', boolean: 'Yes or no', select: 'One choice from a list', multiselect: 'Several from a list', url: 'Web link', email: 'Email address' };

export const slugKey = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1').slice(0, 40);

export function FieldModal({ def, recordType, position, onClose, onSaved, defaultStarred = false }) {
  const [form, setForm] = useState({
    label: def?.label || '', key: def?.key || '', type: def?.type || 'text', required: def?.required || false, starred: def ? !!def.starred : defaultStarred,
    options: (def?.options || []).map((o) => (typeof o === 'string' ? o : o.label)).join(', '),
  });
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    const body = {
      label: form.label, type: form.type, required: form.required, starred: form.starred,
      options: ['select', 'multiselect'].includes(form.type) ? form.options.split(',').map((o) => o.trim()).filter(Boolean) : [],
    };
    try {
      if (def) await api.patch(`/api/field-definitions/${def.id}`, body);
      else await api.post('/api/field-definitions', { ...body, record_type: recordType, key: form.key || slugKey(form.label), position });
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  const choosing = ['select', 'multiselect'].includes(form.type);
  return (
    <FormModal title={def ? 'Edit field' : `Add field to ${RECORD_TYPE_LABELS[recordType].toLowerCase()}`} onClose={onClose} save={save} error={error}
      needs={[!form.label && 'a name', choosing && !form.options && 'some options']}>
      <Fields>
        <TextInput label="Name" placeholder="Gas Safe number" value={form.label} onChange={(v) => set({ label: v })} />
        <Select label="Holds" value={form.type} onChange={(v) => set({ type: v })} options={FIELD_TYPES.map((t) => ({ value: t, label: KINDS[t] || t }))} />
      </Fields>
      {choosing && <TextInput label="Options" placeholder="Separate with commas" value={form.options} onChange={(v) => set({ options: v })} />}
      <Toggle label="Must be filled in on new records" checked={form.required} onChange={(v) => set({ required: v })} />
      <Toggle label="Show in lists from the start" checked={form.starred} onChange={(v) => set({ starred: v })} />
      {!def && (
        <More name="field" hint="Its key, for filters and exports">
          <TextInput label="Key" info="Can’t be changed later. Leave blank to make it from the name." placeholder={slugKey(form.label)} value={form.key} onChange={(v) => set({ key: slugKey(v) })} />
        </More>
      )}
    </FormModal>
  );
}

