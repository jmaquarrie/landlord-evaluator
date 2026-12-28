// Who your invoices come from: each owner and person, with the details printed on theirs, their own run of numbers and
// whether they go to FreeAgent. Settings › Finance and FreeAgent has the list, and the invoice editor opens one.
import { useState } from 'react';
import { Button, Card, Notice, Select, Tag, TextArea, TextInput, Toggle } from '../../components/ui.jsx';
import { invoiceNumber } from '../../lib/invoiceDoc.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, Table } from '../components.jsx';
import { useSession } from '../session.jsx';
import { toastSaved } from '../toast.js';
import FormModal, { Fields, More, Rows } from './FormModal.jsx';

export const useSenders = () => useLoad(() => api.get('/api/invoicing/senders'), 'invoice-senders');
export const nextNumber = (s) => (s ? invoiceNumber(s.prefix, s.next_number) : '');

export function SenderModal({ sender, onClose, onSaved }) {
  const { isAdmin } = useSession();
  const [form, setForm] = useState({ ...sender, next_number: String(sender.next_number), terms_days: String(sender.terms_days) });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (key) => (value) => setForm((f) => ({ ...f, [key]: value }));
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.put('/api/invoicing/senders', { ...form, next_number: Number(form.next_number), terms_days: Number(form.terms_days || 0) });
      toastSaved();
      onSaved(saved);
    } catch (e) { setError(e); setBusy(false); }
  };
  const company = sender.kind === 'entity';
  return (
    <FormModal title={`Invoices from ${sender.name}`} onClose={onClose} save={save} busy={busy} error={error} canWrite={isAdmin}
      needs={[!form.name.trim() && 'a name', !form.address.trim() && 'an address', !form.prefix.trim() && 'letters to number from', !Number(form.next_number) && 'the next number', form.vat_registered && !form.vat_number?.trim() && 'the VAT number']}>
      {!isAdmin && <Notice>Only the owner can change these.</Notice>}
      <TextInput label="Name on the invoice" info={company ? 'A company’s full registered name' : undefined} value={form.name} onChange={set('name')} />
      <TextArea label="Address" rows={3} value={form.address} onChange={set('address')} />
      <Fields>
        <TextInput label="Email" type="email" value={form.email} onChange={set('email')} />
        <TextInput label="Days to pay" inputMode="numeric" value={form.terms_days} onChange={(v) => set('terms_days')(v.replace(/\D/g, ''))} />
        <TextInput label="Numbers start with" maxLength={10} value={form.prefix} onChange={(v) => set('prefix')(v.toUpperCase())} />
        <TextInput label="Next number" inputMode="numeric" value={form.next_number} onChange={(v) => set('next_number')(v.replace(/\D/g, ''))}
          hint={form.prefix && form.next_number ? `Next: ${invoiceNumber(form.prefix, form.next_number)}` : undefined} />
      </Fields>
      {sender.accounts.length ? (
        <Select label="FreeAgent" info="When you issue an invoice you can add it there too, as a draft with the same number" value={form.freeagent_entity_id || ''} onChange={(v) => set('freeagent_entity_id')(v || null)}
          options={[{ value: '', label: 'Off' }, ...sender.accounts.map((a) => ({ value: a.id, label: `On, ${a.name}’s account` }))]} />
      ) : <p className="text-xs text-muted">{company ? 'To send invoices to FreeAgent, connect this owner’s account first.' : 'FreeAgent is only for owners with an account.'}</p>}
      <Rows>
        <More name="invoice-bank" label="Bank details" hint="Shown under How to pay" values={[form.sort_code, form.account_number]}>
          <TextInput label="Account name" placeholder={form.name} value={form.account_name} onChange={set('account_name')} />
          <Fields>
            <TextInput label="Sort code" inputMode="numeric" value={form.sort_code} onChange={set('sort_code')} />
            <TextInput label="Account number" inputMode="numeric" value={form.account_number} onChange={set('account_number')} />
          </Fields>
        </More>
        <More name="invoice-sender" label="VAT, phone and company number" values={[form.vat_registered && form.vat_number, form.phone, form.company_number]}>
          <Toggle label="VAT registered" hint="Adds a VAT rate to each line" checked={form.vat_registered} onChange={set('vat_registered')} />
          {form.vat_registered && <TextInput label="VAT number" value={form.vat_number} onChange={set('vat_number')} />}
          <Fields>
            <TextInput label="Phone" type="tel" value={form.phone} onChange={set('phone')} />
            {company && <TextInput label="Company number" value={form.company_number} onChange={set('company_number')} />}
          </Fields>
        </More>
      </Rows>
    </FormModal>
  );
}

function LinesAndRates() {
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  if (!settings.data) return null;
  const { lines = [], vatRates = [] } = settings.data.invoices || {};
  return <LinesForm key={JSON.stringify([lines, vatRates])} lines={lines} vatRates={vatRates} onSaved={settings.reload} />;
}
function LinesForm({ lines, vatRates, onSaved }) {
  const { isAdmin } = useSession();
  const start = [lines.map((l) => l.description).join('\n'), vatRates.join(', ')];
  const [text, setText] = useState(start[0]);
  const [rates, setRates] = useState(start[1]);
  const [error, setError] = useState(null);
  const numbers = rates.split(/[,\s]+/).filter(Boolean).map(Number);
  const bad = numbers.some((n) => !(n >= 0 && n <= 100));
  const save = async () => {
    setError(null);
    try {
      await api.put('/api/config/settings/invoices', { value: { lines: text.split('\n').map((l) => l.trim()).filter(Boolean).map((description) => ({ description })), vatRates: numbers } });
      toastSaved();
      onSaved();
    } catch (e) { setError(e); }
  };
  return (
    <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-2">
      <TextArea label="Lines you use often" info="One on each line. They are buttons when you write an invoice." rows={4} value={text} onChange={setText} />
      <div className="space-y-3">
        <TextInput label="VAT rates (%)" info="Only for senders who are VAT registered. The first is used unless you choose another." value={rates} onChange={setRates} />
        <ErrorNotice error={error} />
        {isAdmin && (text !== start[0] || rates !== start[1]) && <Button variant="primary" disabled={bad} onClick={save}>Save</Button>}
      </div>
    </div>
  );
}

export function InvoiceSettings() {
  const senders = useSenders();
  const [open, setOpen] = useState(null);
  const accountOf = (s) => s.accounts.find((a) => a.id === s.freeagent_entity_id);
  return (
    <Card title="Invoices you send" info="Each owner or person you invoice from has their own details and their own run of numbers">
      {senders.loading && !senders.data ? <Loading /> : <ErrorNotice error={senders.error} onRetry={senders.reload} />}
      {senders.data && (
        <div className="space-y-3">
          <Table label="Invoice senders" rows={senders.data} rowKey={(s) => s.entity_id || s.person_id || s.id} onRowClick={(s) => (s.entity_id || s.person_id) && setOpen(s)} columns={[
            { key: 'name', label: 'From', render: (s) => <span className="font-medium">{s.name}</span> },
            { key: 'next', label: 'Next number', render: (s) => (s.id ? nextNumber(s) : <Tag>Not set up</Tag>) },
            { key: 'vat', label: 'VAT', render: (s) => (s.vat_registered ? 'Yes' : 'No') },
            { key: 'freeagent', label: 'FreeAgent', render: (s) => (accountOf(s) ? 'On' : 'Off') },
            { key: 'actions', label: '', align: 'right', render: (s) => (s.entity_id || s.person_id) && <Button onClick={(e) => { e.stopPropagation(); setOpen(s); }}>{s.id ? 'Edit' : 'Set up'}</Button> },
          ]} />
          <LinesAndRates />
        </div>
      )}
      {open && <SenderModal sender={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); senders.reload(); }} />}
    </Card>
  );
}
