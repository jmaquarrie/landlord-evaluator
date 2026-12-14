// Settings > Import (CSV), learned statement wording, Finance > Capital or revenue, and small
// editors for list-valued settings.
import { useState } from 'react';
import { Button, Card, Notice, Select, Tag, TextInput, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { money } from '../fields.js';
import { dayMonth } from '../format.js';

const KINDS = [
  { value: 'ledger', label: 'Money lines (bank or FreeAgent export)' },
  { value: 'compliance', label: 'Certificates' },
  { value: 'tenancies', label: 'Tenancies' },
];
const FIELD_LABELS = {
  date: 'Date', amount: 'Amount (+ in, − out)', paidIn: 'Paid in', paidOut: 'Paid out', description: 'Description', category: 'Category', property: 'Property',
  check: 'Check', last_done: 'Last done', next_due: 'Next due', notes: 'Notes', tenants: 'Tenants', rent: 'Rent', rent_frequency: 'Rent frequency',
  start_on: 'Start', fixed_term_end: 'Fixed term end', deposit: 'Deposit', deposit_scheme: 'Deposit scheme', deposit_ref: 'Deposit reference',
};

/** Settings > Import: preview a CSV, fix the column choices, then import. */
export function ImportSection() {
  const session = useSession();
  const props = useLoad(() => api.get('/api/properties', { sort: 'name' }), 'import-props');
  const [kind, setKind] = useState('ledger');
  const [csv, setCsv] = useState('');
  const [fileName, setFileName] = useState('');
  const [entity, setEntity] = useState('');
  const [property, setProperty] = useState('');
  const [source, setSource] = useState('bank');
  const [mapping, setMapping] = useState({});
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const body = (dryRun, map = mapping) => ({ csv, mapping: map, entity_id: entity || null, property_id: property || null, source: source === 'freeagent' ? 'freeagent' : 'csv', dryRun });
  const run = async (dryRun, map) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/import/${kind}`, body(dryRun, map));
      if (dryRun) { setPreview(r); setMapping(r.mapping); setDone(null); } else { setDone(r); setPreview(null); }
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const readFile = async (f) => {
    if (!f) return;
    setFileName(f.name);
    setCsv(await f.text());
    setPreview(null);
    setDone(null);
  };
  const fields = preview ? Object.keys(preview.mapping) : [];

  return (
    <>
      <Card title="Import from a spreadsheet (CSV)" subtitle="See what each row becomes before anything is saved. Money lines already imported are skipped, so the same file twice adds nothing.">
        <ErrorNotice error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="What is in the file" value={kind} onChange={(v) => { setKind(v); setPreview(null); setMapping({}); }} options={KINDS} />
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-muted">File</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => readFile(e.target.files?.[0])} className="block w-full text-sm" />
            {fileName && <span className="mt-1 block text-xs text-muted">{fileName}</span>}
          </label>
          {kind === 'ledger' && (
            <>
              <Select label="Entity (when there's no property column)" value={entity} onChange={setEntity} options={[{ value: '', label: 'From the property' }, ...session.entities.map((e) => ({ value: e.id, label: e.name }))]} />
              <Select label="All lines are for one property (optional)" value={property} onChange={setProperty} options={[{ value: '', label: 'No, or use a property column' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))]} />
              <Select label="Exported from" value={source} onChange={setSource} options={[{ value: 'bank', label: 'A bank' }, { value: 'freeagent', label: 'FreeAgent' }]} />
            </>
          )}
        </div>
        <div className="mt-3 flex gap-2">
          <Button variant="primary" disabled={!csv || busy} onClick={() => run(true)}>Preview</Button>
          {preview && <Button disabled={busy || !preview.counts.ok} onClick={() => run(false)}>Import {preview.counts.ok} row{preview.counts.ok === 1 ? '' : 's'}</Button>}
        </div>
        {done && <div className="mt-4"><Notice tone="success">Imported {done.saved} of {done.counts.total} rows.{done.counts.duplicate ? ` ${done.counts.duplicate} were already in.` : ''}{done.failed?.length ? ` ${done.failed.length} failed: ${done.failed.slice(0, 3).map((f) => `line ${f.line} (${f.error})`).join('; ')}.` : ''}</Notice></div>}
      </Card>

      {preview && (
        <Card title="Preview" subtitle={`${preview.counts.ok} ready · ${preview.counts.duplicate} already in · ${preview.counts.errors} with problems`}>
          <div className="mb-4 grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {fields.map((f) => (
              <label key={f} className="text-xs">
                <span className="mb-1 block font-medium text-muted">{FIELD_LABELS[f] || f}</span>
                <select className="h-8 w-full rounded-md border border-line bg-white px-1.5" value={mapping[f] || ''} onChange={(e) => { const m = { ...mapping, [f]: e.target.value }; setMapping(m); run(true, m); }}>
                  <option value="">Not in the file</option>
                  {preview.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </label>
            ))}
          </div>
          <div className="-mx-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-y border-line bg-paper/60 text-left text-xs text-muted"><th className="px-5 py-1.5 font-medium">Line</th><th className="font-medium">Property</th><th className="font-medium">What it becomes</th><th className="pr-5 font-medium">Problems</th></tr></thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className={cx('border-b border-line', !r.ok && 'bg-amber-50/60')}>
                    <td className="px-5 py-1.5 tabular-nums text-muted">{r.line}</td>
                    <td>{r.property || '—'}</td>
                    <td className="py-1.5">{describe(kind, r.record)}</td>
                    <td className="pr-5 text-xs">{r.duplicate ? <Tag>already in</Tag> : r.errors.join(', ')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      <Card title="Templates" subtitle="Column names the importer recognises. Others can be picked in the preview.">
        <ul className="space-y-1 text-sm">
          <li><strong>Money lines:</strong> Date, Description, Amount (or Paid in and Paid out), Category, Property</li>
          <li><strong>Certificates:</strong> Property (name or postcode), Certificate (e.g. Gas safety, EICR), Issued, Expiry, Notes</li>
          <li><strong>Tenancies:</strong> Property, Tenants (separate with &amp;), Rent, Frequency (pcm, weekly), Start, Fixed term end, Deposit, Deposit scheme</li>
        </ul>
      </Card>
    </>
  );
}

function describe(kind, r) {
  if (kind === 'ledger') return <span>{r.date ? dayMonth(r.date) : '?'} · <span className={cx('tabular-nums', r.amount > 0 && 'text-teal')}>{r.amount != null ? money(r.amount) : '?'}</span> · {r.description} · <Tag>{r.category}</Tag>{r.capital_or_revenue && <Tag tone="accent">{r.capital_or_revenue}</Tag>}</span>;
  if (kind === 'compliance') return <span>{r.rule_key || '?'} · done {r.last_done ? dayMonth(r.last_done) : '—'} · due {r.next_due ? dayMonth(r.next_due) : 'from the rule'}</span>;
  return <span>{(r.tenants || []).join(', ') || 'Tenants not given'} · {r.rent != null ? money(r.rent) : '?'} {r.rent_frequency} · from {r.start_on ? dayMonth(r.start_on) : '—'}</span>;
}

/** Statement wording the reader learned from your corrections. */
export function LearnedWording() {
  const session = useSession();
  const list = useLoad(() => api.get('/api/statements/learned'), 'learned');
  const [error, setError] = useState(null);
  const set = async (w, status) => {
    setError(null);
    try {
      await api.patch(`/api/statements/learned/${w.id}`, { status });
      list.reload();
    } catch (e) {
      setError(e);
    }
  };
  if (list.loading) return null;
  return (
    <Card title="Wording learned from your corrections" subtitle="When you fix a statement line, the reader remembers the words. A phrase is used once you accept it, or after the same fix twice (Statement learning, below).">
      <ErrorNotice error={error || list.error} />
      {!list.data?.length ? <p className="text-sm text-muted">Nothing yet. Fix a category or a property on a statement line and it shows here.</p> : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Words</th><th className="font-medium">Means</th><th className="font-medium">Seen</th><th className="font-medium">Status</th><th /></tr></thead>
          <tbody>{list.data.map((w) => (
            <tr key={w.id} className="border-t border-line">
              <td className="py-1.5 font-medium">"{w.phrase}"</td>
              <td>{w.kind === 'category' ? <Tag>{w.category}</Tag> : <span>Property: {w.property_name}</span>}</td>
              <td className="tabular-nums">{w.times}×</td>
              <td>{w.status === 'rejected' ? <Tag tone="danger">Not used</Tag> : w.active ? <Tag tone="success">In use</Tag> : <Tag tone="warning">Suggested</Tag>}</td>
              <td className="text-right">{session.isOwner && (
                <span className="flex justify-end gap-3 text-xs">
                  {w.status !== 'accepted' && <button type="button" className="font-medium text-teal underline" onClick={() => set(w, 'accepted')}>Use it</button>}
                  {w.status !== 'rejected' && <button type="button" className="text-muted underline" onClick={() => set(w, 'rejected')}>Never</button>}
                </span>
              )}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </Card>
  );
}

/** Finance > Capital or revenue: costs with no choice yet, with a suggestion each. */
export function ClassifyCosts() {
  const list = useLoad(() => api.get('/api/ledger/to-classify'), 'classify');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async (items) => {
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/ledger/classify', { items });
      list.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (list.loading) return <Loading />;
  const rows = list.data || [];
  const withGuess = rows.filter((r) => r.suggestion.value);
  return (
    <Card title="Capital or revenue?" subtitle="Repairs and running costs (revenue) come off rental profit each year. Improvements and buying costs (capital) add to the base cost and reduce the gain when you sell. The suggestion is a guide; check the invoice when unsure."
      actions={withGuess.length > 0 && <Button variant="primary" disabled={busy} onClick={() => save(withGuess.map((r) => ({ id: r.id, value: r.suggestion.value })))}>Accept {withGuess.length} suggestion{withGuess.length === 1 ? '' : 's'}</Button>}>
      <ErrorNotice error={error || list.error} />
      {!rows.length ? <p className="text-sm text-muted">Every cost has a choice. New ones appear here.</p> : (
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-y border-line bg-paper/60 text-left text-xs text-muted"><th className="px-5 py-1.5 font-medium">Date</th><th className="font-medium">Property</th><th className="font-medium">Description</th><th className="text-right font-medium">Amount</th><th className="pl-4 font-medium">Suggestion</th><th className="pr-5" /></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-b border-line">
                <td className="px-5 py-2 tabular-nums">{dayMonth(r.date)}</td>
                <td>{r.property_name || '—'}</td>
                <td>{r.description || r.category}<div className="text-xs text-muted">{r.category}</div></td>
                <td className="text-right tabular-nums">{money(r.amount)}</td>
                <td className="pl-4 text-xs">{r.suggestion.value ? <Tag tone={r.suggestion.value === 'capital' ? 'accent' : 'neutral'}>{r.suggestion.value}</Tag> : null} <span className="text-muted">{r.suggestion.reason}</span></td>
                <td className="pr-5 text-right">
                  <span className="flex justify-end gap-1.5">
                    <Button size="sm" disabled={busy} onClick={() => save([{ id: r.id, value: 'revenue' }])}>Revenue</Button>
                    <Button size="sm" disabled={busy} onClick={() => save([{ id: r.id, value: 'capital' }])}>Capital</Button>
                  </span>
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** A setting whose values are lists of words: one comma-separated box per list. */
export function ListSettingCard({ title, subtitle, value = {}, lists, canEdit, onSave }) {
  const [form, setForm] = useState(Object.fromEntries(Object.keys(lists).map((k) => [k, (value[k] || []).join(', ')])));
  const next = { ...value, ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.split(',').map((s) => s.trim()).filter(Boolean)])) };
  const dirty = JSON.stringify(next) !== JSON.stringify(value);
  return (
    <Card title={title} subtitle={subtitle}>
      <div className="grid gap-3">
        {Object.entries(lists).map(([k, label]) => (
          <TextInput key={k} label={label} disabled={!canEdit} value={form[k]} onChange={(v) => setForm({ ...form, [k]: v })} />
        ))}
      </div>
      {canEdit && dirty && <div className="mt-3"><Button variant="primary" onClick={() => onSave(next)}>Save</Button></div>}
    </Card>
  );
}
