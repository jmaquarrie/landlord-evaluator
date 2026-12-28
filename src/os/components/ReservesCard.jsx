// Settings › Finance › Reserves: the cash to hold back for each home, as a share of its value or a set figure (decision 244).
import { useState } from 'react';
import { Button, Card, EmptyState, Heading, Input, Picker, TextInput } from '../../components/ui.jsx';
import { DEFAULT_RESERVE_PERCENT, homeReserve, ownerReserve, usualRule } from '../../lib/reserves.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { gbp } from '../pages/Books.jsx';

const digits = (v) => v.replace(/[^0-9.]/g, '');
// Boxes hold what is being typed ("2." on the way to "2.5"); this is what gets saved.
const number = (v) => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Number(v));
const rule = (r) => ({ basis: r.basis, [r.basis]: number(r[r.basis]) });
const clean = (f) => ({
  ...f, percent: number(f.percent), gbp: number(f.gbp), perEntityGbp: number(f.perEntityGbp),
  homes: Object.fromEntries(Object.entries(f.homes).map(([id, r]) => [id, rule(r)]).filter(([, r]) => r[r.basis] !== null)),
});
const said = ({ basis, figure }) => (basis === 'gbp' ? gbp(figure) : `${figure}% of value`);

export default function ReservesCard({ value, canEdit, onSave }) {
  const worth = useLoad(() => api.get('/api/reports/net-worth'), 'reserves');
  const start = { basis: 'percent', percent: DEFAULT_RESERVE_PERCENT, gbp: null, perEntityGbp: null, ...value, homes: value.homes || {} };
  const [form, setForm] = useState(start);
  const next = clean(form);
  const dirty = JSON.stringify(next) !== JSON.stringify(clean(start));
  const tooMuch = [next, ...Object.values(next.homes)].some((r) => r.basis === 'percent' && r.percent > 100);
  const usual = usualRule(next);
  const setHome = (id, r) => setForm((f) => {
    const { [id]: _, ...others } = f.homes;
    return { ...f, homes: r ? { ...others, [id]: r } : others };
  });
  const owners = worth.data?.entities || [];
  const pick = (home, basis) => {
    if (!basis) return setHome(home.property_id, null);
    // Starts from what is held back now, so changing how it is worked out doesn't change the figure by itself.
    const now = homeReserve(next, { id: home.property_id, value: home.value });
    return setHome(home.property_id, basis === 'gbp' ? { basis, gbp: now === null ? '' : Math.round(now) } : { basis, percent: usual.basis === 'percent' ? usual.figure : DEFAULT_RESERVE_PERCENT });
  };
  return (
    <Card title="Reserves" subtitle={`${said(usual)} for each home`}
      info="Cash to hold back for each home, in total and not each year. Added up for each owner, and taken off before any cash is called available. Value is the latest valuation, or what you paid."
      actions={canEdit && dirty && <Button variant="primary" disabled={tooMuch} onClick={() => onSave(next)}>Save reserves</Button>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-medium text-muted">Every home holds back
          <span className="mt-1 flex items-center gap-2">
            <Picker aria-label="How every home’s reserve is worked out" className="flex-1" disabled={!canEdit} value={form.basis} onChange={(e) => setForm({ ...form, basis: e.target.value })}>
              <option value="percent">% of value</option>
              <option value="gbp">Set figure (£)</option>
            </Picker>
            <Input aria-label="Reserve for every home" inputMode="decimal" className="w-24 text-right tabular-nums" disabled={!canEdit}
              value={form[form.basis] ?? ''} onChange={(e) => setForm({ ...form, [form.basis]: digits(e.target.value) })} />
          </span>
        </label>
        <TextInput label="Owner with no home yet (£)" inputMode="decimal" disabled={!canEdit} value={form.perEntityGbp ?? ''} onChange={(v) => setForm({ ...form, perEntityGbp: digits(v) })} />
      </div>
      {tooMuch && <p className="mt-2 text-sm text-rose-700">A reserve is at most 100% of the value.</p>}
      <ErrorNotice error={worth.error} onRetry={worth.reload} />
      {worth.loading && !worth.data && <Loading />}
      {worth.data && !owners.some((e) => e.properties.length) && <EmptyState title="No homes yet" />}
      {owners.filter((e) => e.properties.length).map((e) => (
        <section key={e.entity_id} className="mt-4">
          <div className="flex items-baseline justify-between gap-3 border-b border-line pb-1.5">
            <Heading as="h3" size="label">{e.name}</Heading>
            <span className="text-sm font-medium tabular-nums">{gbp(ownerReserve(next, e.properties).reserve)} held back</span>
          </div>
          <ul className="divide-y divide-line">
            {e.properties.map((p) => {
              const own = form.homes[p.property_id];
              const held = homeReserve(next, { id: p.property_id, value: p.value });
              return (
                <li key={p.property_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
                  <span className="min-w-0 flex-1 basis-full text-sm sm:basis-0">
                    <a className="font-medium text-ink hover:underline" href={`#/property/${p.property_id}/value`}>{p.name}</a>
                    <span className="block text-xs text-muted">{p.value == null ? 'No value recorded' : `Worth ${gbp(p.value)}`}</span>
                  </span>
                  <Picker aria-label={`Reserve for ${p.name}`} className="w-44" disabled={!canEdit} value={own?.basis || ''} onChange={(ev) => pick(p, ev.target.value)}>
                    <option value="">Same as every home</option>
                    <option value="percent">% of value</option>
                    <option value="gbp">Set figure (£)</option>
                  </Picker>
                  {own && <Input aria-label={own.basis === 'gbp' ? `Pounds for ${p.name}` : `Percent for ${p.name}`} inputMode="decimal" className="w-24 text-right tabular-nums" disabled={!canEdit}
                    value={own[own.basis] ?? ''} onChange={(ev) => setHome(p.property_id, { ...own, [own.basis]: digits(ev.target.value) })} />}
                  <span className={`ml-auto w-24 text-right text-sm tabular-nums ${held === null ? 'text-amber-800' : 'font-medium'}`}>{held === null ? 'Needs a value' : gbp(held)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </Card>
  );
}
