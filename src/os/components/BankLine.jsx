// One FreeAgent bank line: change its category in the table (F-385), or open it to see and change
// everything FreeAgent keeps about it (F-386). Saves go straight to FreeAgent
// (server/src/domain/freeagentEdit.js), because pressing Save here is the owner's own decision.
import { useState } from 'react';
import { Button, Input, Modal, Notice, Picker, Select, Tag, TextButton, TextInput, Field } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { EntityChip, ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';

const gbp2 = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KINDS = [['income', 'Income'], ['expense', 'Expenses'], ['cost of sales', 'Cost of sales'], ['general', 'General']];

function CategoryOptions({ categories }) {
  return KINDS.map(([kind, label]) => {
    const list = categories.filter((c) => c.kind === kind);
    return list.length > 0 && <optgroup key={kind} label={label}>{list.map((c) => <option key={c.url} value={c.url}>{c.description}</option>)}</optgroup>;
  });
}

/** The category in the table. The full list is only drawn while the box is in use: there can be thousands of rows. */
export function CategoryCell({ line, categories, onSaved, onOpen }) {
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = categories?.find((c) => c.description === line.category);
  if (!categories?.length) return line.category || <span className="text-muted">—</span>;
  // A split, a transfer or an invoice payment has no single category to pick.
  if (line.category && !current) return <TextButton tone="muted" onClick={(e) => { e.stopPropagation(); onOpen(line); }}>{line.category}</TextButton>;
  const save = async (url) => {
    if (!url || url === current?.url) return;
    setBusy(true);
    try { onSaved(line, await api.patch(`/api/freeagent/bank-lines/${line.id}`, { category: url })); window.dispatchEvent(new Event('nectar:approvals')); } catch (e) { onSaved(line, null, e); } finally { setBusy(false); }
  };
  const wake = () => setActive(true);
  return (
    <span onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <Picker look="quiet" className="w-44" aria-label={`Category for ${line.description || 'this line'}`} disabled={busy}
        value={current?.url || ''} onPointerDown={wake} onFocus={wake} onBlur={() => setActive(false)} onChange={(e) => save(e.target.value)}>
        {!current && <option value="">{busy ? 'Saving…' : 'Choose category'}</option>}
        {active ? <CategoryOptions categories={categories} /> : current && <option value={current.url}>{current.description}</option>}
      </Picker>
    </span>
  );
}

const startOf = (part, line) => ({
  category: part?.category || '', description: part ? part.description : line.description || '', target: part?.target || '',
  receipt_reference: part?.receipt_reference || '', sales_tax_rate: part?.sales_tax_rate == null ? '' : String(part.sales_tax_rate),
  gross_value: Math.abs(part ? part.gross_value : line.unexplained_amount).toFixed(2),
});

/** One part of the line. `part` is null for what is still unexplained. */
function Part({ line, part, onSaved }) {
  const [repeat,remember]=useState(false);
  const start = startOf(part, line);
  const [form, setForm] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const changed = Object.keys(form).filter((k) => form[k] !== start[k]);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = Object.fromEntries((part ? changed : Object.keys(form)).map((k) => [k, form[k]]));
      if (body.gross_value !== undefined) body.gross_value = Math.sign(line.amount) * Number(body.gross_value);
      if (!part && !body.target) delete body.target;
      onSaved(await api.patch(`/api/freeagent/bank-lines/${line.id}`, { ...body, repeat:repeat && !part && line.repeatable && line.categories.find(c=>c.url===form.category)?.kind==='expense', ...(part ? { explanation: part.url } : { add: true }) }));
    } catch (e) { setError(e); setBusy(false); }
  };
  const name = line.categories.find((c) => c.url === part?.category)?.description;
  if (part?.fixed) {
    return <div className="panel-inset space-y-1 p-3 text-sm"><p className="font-medium">{name || 'Explained in FreeAgent'} · {gbp2(part.gross_value)}</p>{part.description && <p>{part.description}</p>}<p className="text-xs text-muted">{part.fixed}</p></div>;
  }
  const kind = line.targets[0]?.kind === 'property' ? 'Property' : 'Project';
  return (
    <div className="panel-inset space-y-3 p-3">
      {!part && !form.category && line.suggestion && <TextButton onClick={()=>set('category')(line.suggestion.url)}>Use previous category · {line.suggestion.description}</TextButton>}
      {part?.marked_for_review && <Notice tone="warning">FreeAgent guessed this one. Check it, and save any change.</Notice>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Category">{(id) => (
          <Picker id={id} className="w-full" value={form.category} onChange={(e) => set('category')(e.target.value)}>
            {!form.category && <option value="">Choose…</option>}
            <CategoryOptions categories={line.categories} />
          </Picker>
        )}</Field>
        <TextInput label="Amount (£)" type="number" min={0} step="0.01" value={form.gross_value} onChange={set('gross_value')} info="Lower this to split the line. The rest stays to explain." />
        <TextInput className="sm:col-span-2" label="Description" value={form.description} onChange={set('description')} />
        {line.targets.length > 0 && <Select label={kind} value={form.target} onChange={set('target')} options={[{ value: '', label: 'None' }, ...line.targets.map((t) => ({ value: t.url, label: t.name }))]} />}
        <TextInput label="Receipt reference" value={form.receipt_reference} onChange={set('receipt_reference')} />
        {line.vat && <Select label="VAT rate" value={form.sales_tax_rate} onChange={set('sales_tax_rate')}
          options={[...new Set(['', '0', '5', '20', start.sales_tax_rate])].map((v) => ({ value: v, label: v === '' ? 'Set by category' : `${v}%` }))} />}
      </div>
      {!part && line.repeatable && line.categories.find(c=>c.url===form.category)?.kind==='expense' &&
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={repeat} onChange={e=>remember(e.target.checked)}/>
          Automatically explain future expenses in FreeAgent with this category and property when account, bank description and amount match exactly. Applies on scheduled sync from tomorrow.</label>}
      <ErrorNotice error={error} />
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted">{part?.attachments ? `${part.attachments} file${part.attachments === 1 ? '' : 's'} attached in FreeAgent` : ''}</span>
        <Button variant="primary" disabled={busy || !form.category || (part && !changed.length)} onClick={save}>{busy ? 'Saving…' : 'Save'}</Button>
      </div>
    </div>
  );
}

export function BankLineModal({ id, onClose, onSaved }) {
  const line = useLoad(() => api.get(`/api/freeagent/bank-lines/${id}`), `bank-line-${id}`);
  const [said, setSaid] = useState(null);
  const d = line.data;
  const saved = (r) => { setSaid(r.warning || 'Saved in FreeAgent.'); window.dispatchEvent(new Event('nectar:approvals')); line.reload(); onSaved(); };
  return (
    <Modal open title="Bank line" onClose={onClose} footer={<>
      {d && <Button href={d.subdomain ? `https://${d.subdomain}.freeagent.com/bank_accounts` : 'https://login.freeagent.com'} target="_blank" rel="noreferrer">Open FreeAgent ↗</Button>}
      <Button onClick={onClose}>Close</Button>
    </>}>
      <ErrorNotice error={line.error} onRetry={line.reload} />
      {!d ? !line.error && <Loading /> : (
        <div className="space-y-3">
          <div>
            <p className="break-words text-sm">{d.description || 'No description'}</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
              <strong className="text-base tabular-nums text-ink">{gbp2(d.amount)}</strong>{dayMonth(d.dated_on)} · {d.account_name} <EntityChip id={d.entity_id} />
              {d.unexplained_amount ? <Tag tone="warning">{gbp2(d.unexplained_amount)} to explain</Tag> : <Tag tone="success">Explained</Tag>}
            </p>
          </div>
          {said && <Notice tone={said.startsWith('Saved in FreeAgent, but') ? 'warning' : 'success'}>{said}</Notice>}
          {d.explanations.map((p) => <Part key={`${p.url}${JSON.stringify(p)}`} line={d} part={p} onSaved={saved} />)}
          {Math.abs(d.unexplained_amount) >= 0.005 && <Part key={`new${d.unexplained_amount}`} line={d} part={null} onSaved={saved} />}
        </div>
      )}
    </Modal>
  );
}

/** From and to boxes for a list. Empty means the page's own period. */
export function DateRange({ from, to, onChange }) {
  return (
    <span className="flex w-full flex-col gap-1.5 text-xs text-muted sm:flex-row sm:items-center">
      <Input type="date" className="min-w-0 flex-1" aria-label="From date" value={from} max={to || undefined} onChange={(e) => onChange({ from: e.target.value, to })} />
      <span>to</span>
      <Input type="date" className="min-w-0 flex-1" aria-label="To date" value={to} min={from || undefined} onChange={(e) => onChange({ from, to: e.target.value })} />
    </span>
  );
}
