// Project review (planned vs actual), incorporation check (Finance), viewing checklist editor (Settings).
import { useState } from 'react';
import { Button, Card, Notice, Tag, TextArea, TextInput, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { DEFAULT_VIEWING_CHECKLIST, viewingChecklist } from '../../lib/viewing.js';
import { LINE_ITEMS } from '../../lib/refurb.js';

const g = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`);

// ---------------------------------------------------------------- project review

const FORMAT = { monthsToRefi: (v) => (v == null ? '—' : `${v} mo`) };

/** Project page: how it went against the deal, and what to do differently next time. */
export function ProjectReview({ p, canWrite, onSaved }) {
  const r = useLoad(() => api.get(`/api/projects/${p.id}/review`), `review-${p.id}`);
  const { deals } = useStore();
  const [form, setForm] = useState(p.data?.review || {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(p.data?.review || {});
  const save = async (patch = {}) => {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/api/projects/${p.id}`, { ...patch, data: { ...(p.data || {}), review: form } });
      onSaved?.();
      r.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (r.loading && !r.data) return <Card title="Review"><Loading /></Card>;
  const x = r.data;
  return (
    <Card title="Review: plan vs what happened" subtitle={p.data?.baseline?'Original appraisal saved '+p.data.baseline.on:'Uses current deal figures. No original appraisal was saved.'}>
      <ErrorNotice error={error || r.error} />
      {x && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium" /><th className="text-right font-medium">Planned</th><th className="text-right font-medium">Actual</th><th className="text-right font-medium">Difference</th></tr></thead>
              <tbody>
                {x.rows.map((row) => {
                  const f = FORMAT[row.key] || g;
                  return (
                    <tr key={row.key} className="border-t border-line tabular-nums">
                      <td className="py-2">{row.label}</td>
                      <td className="text-right">{f(row.planned)}</td>
                      <td className="text-right">{f(row.actual)}</td>
                      <td className={cx('text-right font-medium', row.better === true && 'text-teal', row.better === false && 'text-orange-700')}>
                        {row.diff == null ? '—' : `${row.diff > 0 ? '+' : ''}${row.key === 'monthsToRefi' ? row.diff : g(row.diff)}${row.diffPercent != null ? ` (${row.diffPercent > 0 ? '+' : ''}${row.diffPercent}%)` : ''}`}
                      </td>
                    </tr>
                  );
                })}
                {x.leftIn != null && <tr className="border-t border-line font-semibold tabular-nums"><td className="py-2">Money left in now</td><td /><td className="text-right">{g(x.leftIn)}</td><td /></tr>}
              </tbody>
            </table>
          </div>
          {x.points.length > 0 && <ul className="mt-4 list-disc space-y-1 pl-5 text-sm">{x.points.map((t) => <li key={t}>{t}</li>)}</ul>}
          {x.missing.length > 0 && <p className="mt-3 text-xs text-muted">For a fuller review add {x.missing.join('; ')}.</p>}
        </>
      )}
      {canWrite && (
        <div className="mt-5 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
          {!p.deal_id && (
            <label className="text-sm sm:col-span-2">
              <span className="mb-1 block text-xs font-medium text-muted">Deal this project came from</span>
              <select className="h-10 w-full rounded-lg border border-line bg-white px-2" value="" onChange={(e) => e.target.value && save({ deal_id: e.target.value })}>
                <option value="">Choose a deal…</option>
                {deals.map((d) => <option key={d.id} value={d.id}>{d.address}</option>)}
              </select>
            </label>
          )}
          <TextInput label="Refinanced on" type="date" value={form.refinancedOn || ''} onChange={(v) => setForm({ ...form, refinancedOn: v || undefined })} />
          <TextInput label="Lender's valuation at refinance (£)" inputMode="decimal" value={form.refinanceValue ?? ''} onChange={(v) => setForm({ ...form, refinanceValue: v === '' ? undefined : Number(v.replace(/[^0-9.]/g, '')) })} />
          <TextArea label="What went well" rows={3} value={form.wentWell || ''} onChange={(v) => setForm({ ...form, wentWell: v })} />
          <TextArea label="Do differently next time" rows={3} value={form.lessons || ''} onChange={(v) => setForm({ ...form, lessons: v })} />
          {dirty && <div className="sm:col-span-2"><Button variant="primary" disabled={busy} onClick={() => save()}>Save review</Button></div>}
        </div>
      )}
    </Card>
  );
}

/** Projects page: what past refurbs cost, which the estimator now uses. */
export function RefurbHistoryCard() {
  const {assumptions,setAssumptions}=useStore();
  const h = useLoad(() => api.get('/api/refurb/history'), 'refurb-history');
  if (h.loading || h.error || !h.data?.projects) return null;
  const x = h.data;
  return (
    <Card title="What your refurbs cost" subtitle="Real prices, used by the refurb estimator">
      <div className="flex flex-wrap gap-2 text-sm">
        {x.perM2 != null && <Tag tone="accent">{g(x.perM2)}/m² typical</Tag>}
        {x.overrunPercent != null && <Tag tone={x.overrunPercent > 0 ? 'warning' : 'success'}>{x.overrunPercent > 0 ? `${x.overrunPercent}% over plan` : `${Math.abs(x.overrunPercent)}% under plan`} typical</Tag>}
        {Object.entries(x.jobs).map(([k, v]) => <Tag key={k}>{LINE_ITEMS.find((i) => i.id === k)?.label}: {g(v.value)}{v.perM2 ? '/m²' : ''}</Tag>)}
      </div>
      {x.completed?.overrunPercent>assumptions.refurb.contingencyPct*100 && <div className="my-3 text-sm">
        Median overrun for {x.completed.withPlan} finished projects with saved appraisals was {x.completed.overrunPercent}%. Your current contingency is {(assumptions.refurb.contingencyPct*100).toFixed(1)}%.
        <Button onClick={()=>setAssumptions({refurb:{contingencyPct:x.completed.overrunPercent/100}})}>Use {x.completed.overrunPercent}% for deals using defaults</Button>
      </div>}
      <table className="mt-4 w-full text-sm">
        <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Project</th><th className="text-right font-medium">Spent</th><th className="text-right font-medium">£/m²</th><th className="text-right font-medium">vs plan</th></tr></thead>
        <tbody>{x.rows.map((r) => (
          <tr key={r.id} className="border-t border-line tabular-nums"><td className="py-1.5"><a className="hover:underline" href={`#/project/${r.id}`}>{r.name}</a></td><td className="text-right">{g(r.spend)}</td><td className="text-right">{r.perM2 != null ? g(r.perM2) : '—'}</td><td className="text-right">{r.overrunPercent != null ? `${r.overrunPercent > 0 ? '+' : ''}${r.overrunPercent}%` : '—'}</td></tr>
        ))}</tbody>
      </table>
    </Card>
  );
}

// ---------------------------------------------------------------- incorporation

/** Finance > Incorporation: personal names vs a limited company, per personally held property. */
export function Incorporation() {
  const r = useLoad(() => api.get('/api/reports/incorporation'), 'incorporation');
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const x = r.data;
  const ok = x.properties.filter((p) => !p.missing);
  if (!x.properties.length) return <Notice>No properties held in personal names. This check compares personal ownership with a company.</Notice>;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="rounded-xl border border-line bg-white p-3 sm:p-4 text-ink shadow-card">
        <div className="text-xs font-medium text-muted">If every personally held property moved into a company</div>
        <div className="mt-1 font-display text-2xl font-bold text-ink">
          {x.totals.saving >= 0 ? <>About <span className="text-teal">{g(x.totals.saving)} a year</span> better off</> : <>About <span className="text-rose-700">{g(-x.totals.saving)} a year</span> worse off</>}
          {' '}for a one-off {g(x.totals.oneOff)}
        </div>
        <div className="mt-1 text-sm text-muted">{x.extractPercent ? `Taking ${x.extractPercent}% out as dividends.` : 'Leaving the profit in the company.'} Change this in Settings › Rules › Incorporation.</div>
      </div>
      <div className="grid gap-3 sm:gap-4 xl:grid-cols-2">
        {x.properties.map((p) => (
          <Card key={p.property_id} title={p.name} subtitle={`${p.entity}${p.owners ? ` · ${p.owners.map((o) => `${o.name} ${Math.round(o.share * 1000) / 10}%`).join(', ')}` : ''}`}>
            {p.missing ? <p className="text-sm text-muted">Add {p.missing.join(' and ')} to compare.</p> : (
              <>
                <table className="w-full text-sm tabular-nums">
                  <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">A year</th><th className="text-right font-medium">Personal</th><th className="text-right font-medium">Company</th></tr></thead>
                  <tbody>
                    <tr className="border-t border-line"><td className="py-1.5">Rent less running costs</td><td className="text-right">{g(p.yearly.rent - p.yearly.costs)}</td><td className="text-right">{g(p.yearly.rent - p.yearly.costs)}</td></tr>
                    <tr className="border-t border-line"><td className="py-1.5">Mortgage interest</td><td className="text-right">{g(-p.yearly.interest)}</td><td className="text-right">{g(-p.yearly.interestCompany)}</td></tr>
                    <tr className="border-t border-line"><td className="py-1.5">Company running costs</td><td className="text-right">—</td><td className="text-right">{g(-p.yearly.companyRunning)}</td></tr>
                    <tr className="border-t border-line"><td className="py-1.5">Tax</td><td className="text-right">{g(-p.yearly.personalTax)}</td><td className="text-right">{g(-(p.yearly.corporationTax + p.yearly.dividendTax))}</td></tr>
                    <tr className="border-t border-line font-semibold"><td className="py-1.5">Kept</td><td className="text-right">{g(p.yearly.personalKeep)}</td><td className="text-right">{g(p.yearly.companyKeep)}</td></tr>
                  </tbody>
                </table>
                <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
                  <Tag tone={p.yearly.saving > 0 ? 'success' : 'neutral'}>{p.yearly.saving >= 0 ? `${g(p.yearly.saving)} a year better in a company` : `${g(-p.yearly.saving)} a year better as it is`}</Tag>
                  <Tag>Moving costs {g(p.oneOff.total)}</Tag>
                  {p.paybackYears != null && <Tag tone={p.paybackYears <= 10 ? 'accent' : 'warning'}>Pays back in {p.paybackYears} years</Tag>}
                </div>
                <p className="mt-2 text-xs text-muted">Moving: stamp duty {g(p.oneOff.sdlt)}, capital gains tax {g(p.oneOff.cgt)} on a gain of {g(p.oneOff.gain)}{p.oneOff.erc ? `, early repayment ${g(p.oneOff.erc)}` : ''}{p.oneOff.refinance ? `, refinance ${g(p.oneOff.refinance)}` : ''}, legal {g(p.oneOff.legal)}.</p>
              </>
            )}
          </Card>
        ))}
      </div>
      {ok.length === 0 && <Notice>Add values and tenancies to the properties above to compare.</Notice>}
      <Notice>{x.notes.join(' ')} A guide for a conversation with your accountant, not tax advice.</Notice>
    </div>
  );
}

// ---------------------------------------------------------------- viewing checklist editor

/** Settings > Rules: the questions on a deal's Viewing tab (kept in the synced Deal Finder settings). */
export function ViewingChecklistEditor() {
  const { settings, setSettings } = useStore();
  const current = viewingChecklist(settings);
  const [rows, setRows] = useState(current);
  const dirty = JSON.stringify(rows) !== JSON.stringify(current);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const input = 'h-8 w-full rounded-md border border-line bg-white px-2 text-sm';
  const save = () => setSettings({
    viewingChecklist: rows.filter((q) => q.label?.trim()).map((q, i) => ({ ...q, key: q.key || `q${Date.now().toString(36)}${i}`, label: q.label.trim(), section: q.section?.trim() || 'Checks' })),
  });
  return (
    <Card title="Viewing checklist" subtitle="Asked on every viewing"
      actions={dirty && <Button variant="primary" onClick={save}>Save checklist</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1 pr-2 font-medium">Section</th><th className="pr-2 font-medium">Question</th><th className="pr-2 font-medium">Refurb item</th><th /></tr></thead>
          <tbody>
            {rows.map((q, i) => (
              <tr key={q.key || i}>
                <td className="py-1 pr-2"><input aria-label="Section" className={input} value={q.section || ''} onChange={(e) => set(i, { section: e.target.value })} /></td>
                <td className="pr-2"><input aria-label="Question" className={input} value={q.label || ''} onChange={(e) => set(i, { label: e.target.value })} /></td>
                <td className="pr-2">
                  <select aria-label="Refurb item" className={input} value={q.job || ''} onChange={(e) => set(i, { job: e.target.value || undefined })}>
                    <option value="">None</option>
                    {LINE_ITEMS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                  </select>
                </td>
                <td><button type="button" className="text-xs text-muted underline" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex gap-4">
        <button type="button" className="text-sm font-medium text-teal underline" onClick={() => setRows((r) => [...r, { section: r.at(-1)?.section || 'Checks', label: '' }])}>Add a question</button>
        <button type="button" className="text-sm text-muted underline" onClick={() => setRows(DEFAULT_VIEWING_CHECKLIST)}>Back to the built-in list</button>
      </div>
    </Card>
  );
}

