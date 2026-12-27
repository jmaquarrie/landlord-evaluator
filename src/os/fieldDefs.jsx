// Custom field definitions: the labels, types and the add/edit form, shared by Settings > Fields
// and the contact page's "Edit custom fields".
import { useState } from 'react';
import { Button, Modal, Select, TextInput, Toggle } from '../components/ui.jsx';
import { toastSaved } from './toast.js';
import { api } from './api.js';
import { ErrorNotice } from './components.jsx';

export const RECORD_TYPE_LABELS = {
  contact: 'Contacts', property: 'Properties', deal: 'Deals', project: 'Projects', entity: 'Entities', person: 'People',
  loan: 'Loans', insurance: 'Insurance', ledger: 'Money lines', task: 'Tasks', compliance: 'Compliance', tenancy: 'Tenancies',
};
export const FIELD_TYPES = ['text', 'number', 'currency', 'date', 'boolean', 'select', 'multiselect', 'url', 'email'];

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
  return (
    <Modal open title={def ? 'Edit field' : `Add field to ${RECORD_TYPE_LABELS[recordType].toLowerCase()}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!form.label}>Save</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <TextInput label="Label" placeholder="Gas Safe number" value={form.label} onChange={(v) => set({ label: v })} />
        {!def && <TextInput label="Key" hint={`Used in filters and exports. Can't be changed later. Default: ${slugKey(form.label) || '…'}`} value={form.key} onChange={(v) => set({ key: slugKey(v) })} />}
        <Select label="Type" value={form.type} onChange={(v) => set({ type: v })} options={FIELD_TYPES.map((t) => ({ value: t, label: t }))} />
        {['select', 'multiselect'].includes(form.type) && <TextInput label="Options" hint="Separate with commas" value={form.options} onChange={(v) => set({ options: v })} />}
        <Toggle label="Required on new records" checked={form.required} onChange={(v) => set({ required: v })} />
        <Toggle label="Starred (shown by default)" checked={form.starred} onChange={(v) => set({ starred: v })} />
      </div>
    </Modal>
  );
}

