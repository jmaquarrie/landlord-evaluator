import { StageRecipeSettings } from '../components/StageRecipes.jsx';
// Goals and pace (Finance > Goals, Today card), sell vs hold (property tab), area rule flags and
// editor, calendar feed link, deal stages editor. Server: server/src/routes/planning.js.
import { useState } from 'react';
import { safeUrl } from '../../lib/safeUrl.js';
import { Button, Card, Select, Tag, cx, TextButton, DataTable, Input, Picker } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { AREA_RULE_KINDS, isLicence, licencePrice } from '../../lib/areaRules.js';
import { dealStages, inactiveFrom, milestoneStage } from '../../lib/defaults.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { RecordModal } from '../records.jsx';
import { dayMonth, todayIso } from '../format.js';

export const METRICS = [
  { value: 'properties', label: 'Number of properties', money: false },
  { value: 'equity', label: 'Net worth (value − borrowing + cash)', money: true },
  { value: 'portfolio_value', label: 'Portfolio value', money: true },
  { value: 'monthly_rent', label: 'Rent a month', money: true },
  { value: 'monthly_cashflow', label: 'Rent less mortgages, a month', money: true },
  { value: 'debt', label: 'Borrowing (lower is better)', money: true },
  { value: 'ltv', label: 'Loan to value, % (lower is better)', money: false, suffix: '%' },
  { value: 'cash', label: 'Cash', money: true },
];
const fmt = (metric, v) => {
  const m = METRICS.find((x) => x.value === metric);
  if (v == null) return '—';
  return m?.money ? `£${Math.round(v).toLocaleString('en-GB')}` : `${Math.round(v * 10) / 10}${m?.suffix || ''}`;
};

function GoalRow({ g }) {
  return (
    <div className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{g.label}</span>
        <span className="text-sm tabular-nums">{fmt(g.metric, g.current)} <span className="text-muted">of {fmt(g.metric, g.target)}</span></span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-valuenow={g.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${g.label} progress`}>
        <div className={cx('h-full rounded-full', g.done || g.onPace ? 'bg-emerald-600' : 'bg-amber-500')} style={{ width: `${g.progress}%` }} />
      </div>
      <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>{g.done ? 'Reached' : g.onPace ? `On pace: should be ${fmt(g.metric, g.expected)} by now` : `Behind: should be ${fmt(g.metric, g.expected)} by now`}</span>
        <span>{g.done ? '' : `By ${dayMonth(g.target_on)}${g.projected ? ` · at this pace ${dayMonth(g.projected)}` : ''}`}</span>
      </div>
    </div>
  );
}


/** Finance > Goals: each goal once, with its progress. Click one to change it (F-593). */
export function Goals() {
  const session = useSession();
  const g = useLoad(() => api.get('/api/goals/progress'), 'goals-full');
  const now = useLoad(() => api.get('/api/metrics'), 'metrics');
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState(null);
  const open = async (id) => {
    setError(null);
    try { setEditing(await api.get(`/api/goals/${id}`)); } catch (e) { setError(e); }
  };
  const done = () => { setEditing(null); g.reload(); };
  return (
    <Card title="Goals" info="Click a goal to change it" actions={<Button onClick={() => setEditing({})}>Add goal</Button>}>
      <ErrorNotice error={error || g.error} onRetry={g.error ? g.reload : undefined} />
      {g.loading && !g.data ? <Loading /> : !g.data?.length ? <p className="text-sm text-muted">No goals yet. For example, 10 properties by 2030 or £2,000 a month after mortgages.</p>
        : <div className="divide-y divide-line">{g.data.map((x) => <button type="button" key={x.id} onClick={() => open(x.id)} className="block w-full text-left hover:bg-paper/60"><GoalRow g={x} /></button>)}</div>}
      {now.data && (
        <p className="mt-2 border-t border-line pt-2 text-xs text-muted">Today: {METRICS.map((m) => `${m.label.split(/,? \(/)[0]} ${fmt(m.value, now.data[m.value])}`).join(' · ')}</p>
      )}
      {editing && <RecordModal title={editing.id ? 'Edit goal' : 'Add goal'} path="goals" record={editing.id ? editing : null}
        fields={[
          { key: 'label', label: 'Goal', required: true, need: 'a name for the goal', full: true },
          { key: 'metric', label: 'Measure', type: 'select', full: true, options: METRICS.map((m) => ({ value: m.value, label: m.label })) },
          { key: 'target', label: 'Target', type: 'number', required: true, need: 'a target' },
          { key: 'start_value', more: true, label: 'Starting value', type: 'number', hint: 'Blank: today\'s value' },
          { key: 'start_on', more: true, label: 'Start date', type: 'date' },
          { key: 'target_on', label: 'By', type: 'date', required: true, need: 'a date' },
          { key: 'entity_id', more: true, label: 'Entity', type: 'select', options: [{ value: '', label: 'Household (all)' }, ...session.entities.map((e) => ({ value: e.id, label: e.name }))] },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ]}
        defaults={{ metric: 'properties', start_on: todayIso() }}
        onClose={() => setEditing(null)} onSaved={done} onDelete={done} />}
    </Card>
  );
}

/** Property > What to do: selling against keeping, year by year. */
export function SellOrHold({ p, years }) {
  const r = useLoad(() => api.get(`/api/properties/${p.id}/sell-vs-hold`, years ? { years } : {}), `${p.id}-${years}`);
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const x = r.data;
  if (x.missing) return null; // the answer above already says what to add
  const g = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
  const taxOn = (s) => `Tax on the gain of ${g(s.gain)}${s.exempt ? `, ${g(s.exempt)} of it exempt` : ''}`;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="panel p-3 sm:p-4 text-ink">
        <div className="text-xs font-medium text-muted">After {x.years} years, in today's assumptions</div>
        <div className="mt-1 font-display text-xl font-semibold text-ink"><span className="text-brand">{x.better === 'hold' ? 'Holding' : 'Selling now'}</span> comes out about {g(x.difference)} ahead</div>
      </div>
      <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
        <Card title="Sell now">
          <Table2 rows={[
            ['Value', g(x.now.value)], ['Selling costs', g(-x.now.sellingCosts)], ['Mortgage repaid', g(-x.now.debt)],
            ...(x.now.erc ? [['Early repayment charge', g(-x.now.erc)]] : []),
            [taxOn(x.now), g(-x.now.tax)], ['Cash in hand', g(x.now.cash), true],
            [`Invested for ${x.years} years at ${x.cfg.alternativeReturnPercent}%`, g(x.now.grownTo), true],
          ]} />
        </Card>
        <Card title={`Hold ${x.years} years, then sell`}>
          <Table2 rows={[
            ['Value then', g(x.hold.endValue)], ['Selling costs', g(-x.hold.sellingCosts)], ['Mortgage repaid', g(-x.now.debt)],
            [taxOn(x.hold), g(-x.hold.tax)], ['Rent after costs and tax, invested', g(x.hold.cashflowPot)],
            ['Total', g(x.hold.total), true],
          ]} />
        </Card>
      </div>
      <Card padded={false}>
        <div className="overflow-x-auto px-3 sm:px-4 py-4">
          <DataTable flush>
            <thead><tr><th>Year</th><th className="text-right">Rent</th><th className="text-right">Costs</th><th className="text-right">Interest</th><th className="text-right">Tax</th><th className="text-right">Cash after tax</th><th className="text-right">Value</th></tr></thead>
            <tbody>{x.hold.rows.map((row) => (
              <tr key={row.year} className="tabular-nums"><td>{row.year}</td><td className="text-right">{g(row.rent)}</td><td className="text-right">{g(row.costs)}</td><td className="text-right">{g(row.interest)}</td><td className="text-right">{g(row.tax)}</td><td className="text-right font-medium">{g(row.net)}</td><td className="text-right">{g(row.value)}</td></tr>
            ))}</tbody>
          </DataTable>
        </div>
      </Card>
      <p className="text-xs text-muted">
        {x.notes.join(' ')} Growth {x.cfg.houseGrowthPercent}% a year on value and {x.cfg.rentGrowthPercent}% on rent; change these in Settings › Portfolio › Sell or hold. A guide, not tax advice.
      </p>
    </div>
  );
}

function Table2({ rows }) {
  return (
    <DataTable flush><tbody>
      {rows.map(([l, v, strong]) => <tr key={l} className={cx(strong && 'font-semibold')}><td>{l}</td><td className="text-right tabular-nums">{v}</td></tr>)}
    </tbody></DataTable>
  );
}

/** "Licence needed · £772", short enough for the side of a page. The area's name, wards and dates are on hover. */
const flagWords = (r) => (isLicence(r.kind) ? [r.unsure ? 'Licence may apply' : 'Licence needed', r.fee && `£${Number(r.fee).toLocaleString('en-GB')}`].filter(Boolean).join(' · ') : r.label || r.kindLabel);

/** Licensing and Article 4 tags for a postcode. */
export function AreaFlags({ postcode }) {
  const f = useLoad(() => (postcode ? api.get('/api/area-flags', { postcode }) : Promise.resolve([])), postcode || '-');
  if (!f.data?.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {f.data.map((r, i) => (
        <Tag key={i} tone={r.tone} title={[r.kindLabel, isLicence(r.kind) && r.label, isLicence(r.kind) && licencePrice(r), r.unsure && `Only some wards: ${r.wards}`, r.notes, r.until ? `until ${r.until}` : null].filter(Boolean).join(' · ')}>
          {safeUrl(r.url) ? <a href={safeUrl(r.url)} target="_blank" rel="noreferrer noopener" className="underline">{flagWords(r)}</a> : flagWords(r)}
        </Tag>
      ))}
    </div>
  );
}

/** Settings › Portfolio: licensing and Article 4 areas. */
export function AreaRulesEditor({ rules, canEdit, onSave }) {
  const [rows, setRows] = useState(rules || []);
  const dirty = JSON.stringify(rows) !== JSON.stringify(rules || []);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Card title="Licensing and Article 4 areas" info="Per council. Postcodes can be districts, sectors or whole postcodes, split by commas. Wards narrow them, because councils draw these areas by ward: the ward is looked up from the postcode. A home inside a selective licensing area gets a licence check by itself."
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave(rows.filter((r) => r.match))}>Save areas</Button>}>
      <div className="overflow-x-auto">
        <DataTable flush>
          <thead><tr><th>Name</th><th>Postcodes</th><th>Fee (£)</th><th>Renew every (years)</th><th>Ends</th><th>Rule</th><th>Only these wards</th><th>Starts</th><th>Link</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><Input aria-label="Name" disabled={!canEdit} className="w-56" value={r.label || ''} onChange={(e) => set(i, { label: e.target.value })} /></td>
                <td><Input aria-label="Postcodes" disabled={!canEdit} className="w-40" value={r.match || ''} onChange={(e) => set(i, { match: e.target.value.toUpperCase() })} /></td>
                <td>{isLicence(r.kind || 'selective_licensing') && <Input aria-label="Fee" type="number" min="0" disabled={!canEdit} className="w-24" value={r.fee ?? ''} onChange={(e) => set(i, { fee: e.target.value === '' ? undefined : Number(e.target.value) })} />}</td>
                <td>{isLicence(r.kind || 'selective_licensing') && <Input aria-label="Years a licence lasts" type="number" min="1" max="5" placeholder="5" disabled={!canEdit} className="w-20" value={r.years ?? ''} onChange={(e) => set(i, { years: e.target.value === '' ? undefined : Number(e.target.value) })} />}</td>
                <td><Input aria-label="Ends" type="date" disabled={!canEdit} className="w-36" value={r.until || ''} onChange={(e) => set(i, { until: e.target.value || undefined })} /></td>
                <td><Picker aria-label="Rule" disabled={!canEdit} className="w-52" value={r.kind || 'selective_licensing'} onChange={(e) => set(i, { kind: e.target.value })}>{AREA_RULE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</Picker></td>
                <td><Input aria-label="Only these wards" disabled={!canEdit} className="w-56" title={r.wards || ''} value={r.wards || ''} onChange={(e) => set(i, { wards: e.target.value || undefined })} /></td>
                <td><Input aria-label="Starts" type="date" disabled={!canEdit} className="w-36" value={r.from || ''} onChange={(e) => set(i, { from: e.target.value || undefined })} /></td>
                <td><Input aria-label="Link" disabled={!canEdit} className="w-56" value={r.url || ''} onChange={(e) => set(i, { url: e.target.value })} /></td>
                <td>{canEdit && <TextButton tone="muted" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</TextButton>}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
      {canEdit && <TextButton className="mt-2" onClick={() => setRows((r) => [...r, { match: '', kind: 'selective_licensing', label: '' }])}>Add an area</TextButton>}
    </Card>
  );
}

/** Settings › Deals: deal stages between Lead and Dropped (kept in the synced Deal Finder settings). */
export function DealStagesEditor() {
  const session=useSession();
  const { settings, setSettings, deals } = useStore();
  const current = dealStages(settings).slice(1, -1);
  const [rows, setRows] = useState(current);
  const dirty = JSON.stringify(rows) !== JSON.stringify(current);
  const used = (s) => deals.filter((d) => d.stage === s).length;
  const move = (i, d) => setRows((r) => { const x = [...r]; const [it] = x.splice(i, 1); x.splice(i + d, 0, it); return x; });
  return (
    <Card title="Deal stages" info="Lead first, Dropped last"
      actions={dirty && <Button variant="primary" onClick={() => setSettings({ stages: rows.map((s) => s.trim()).filter(Boolean) })}>Save stages</Button>}>
      <ol className="space-y-1.5">
        <li className="text-sm text-muted">1. Lead</li>
        {rows.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="w-5 text-sm text-muted">{i + 2}.</span>
            <Input aria-label={`Stage ${i + 2}`} className="w-full" value={s} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? e.target.value : x)))} />
            <span className="w-20 shrink-0 text-xs text-muted">{used(s) ? `${used(s)} deal${used(s) === 1 ? '' : 's'}` : ''}</span>
            <TextButton tone="muted" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">Up</TextButton>
            <TextButton tone="muted" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down">Down</TextButton>
            <TextButton tone="muted" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>Remove</TextButton>
          </li>
        ))}
        <li className="text-sm text-muted">{rows.length + 2}. Dropped</li>
      </ol>
      {session.isAdmin && !dirty && <StageRecipeSettings stages={dealStages(settings)} />}
      <TextButton className="mt-2" onClick={() => setRows((r) => [...r, ''])}>Add a stage</TextButton>
      <div className="mt-4 max-w-xs">
        {[['accepted', 'offer acceptance'], ['completion', 'completion'], ['refinance', 'refinance']].map(([event, label]) =>
          <Select key={event} label={'Deal stage after ' + label} value={milestoneStage(settings,event)} onChange={v=>setSettings({[event+'Stage']:v})} options={[{value:'',label:'Keep current stage'},...dealStages(settings).slice(1,-1).map(s=>({value:s,label:s}))]}/>)}
        <Select label="Inactive from" info="This stage and later are hidden from Deals by default"
          value={inactiveFrom(settings)} onChange={(v) => setSettings({ inactiveFrom: v })}
          options={dealStages(settings).slice(1).map((s) => ({ value: s, label: s }))} />
      </div>
    </Card>
  );
}

/** Settings > Calendar: subscribe link. */
export function CalendarSettings() {
  const link = useLoad(() => api.get('/api/calendar/link'), 'cal');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(null);
  const rotate = async () => {
    setError(null);
    try {
      await api.post('/api/calendar/rotate', {});
      link.reload();
    } catch (e) {
      setError(e);
    }
  };
  if (link.loading) return <Loading />;
  return (
    <Card title="Calendar feed">
      <ErrorNotice error={error || link.error} />
      {link.data && (
        <>
          <div className="flex flex-wrap gap-2">
            <Input aria-label="Calendar address" readOnly className="min-w-0 flex-1 font-mono" value={link.data.url} onFocus={(e) => e.target.select()} />
            <Button onClick={async () => { await navigator.clipboard?.writeText(link.data.url); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
            <Button onClick={rotate}>New address</Button>
          </div>
          <p className="mt-2 text-xs text-muted">{link.data.events} dates. In Google Calendar: Other calendars › From URL. Keep the address private.</p>
        </>
      )}
      <p className="mt-3 border-t border-line pt-3 text-xs text-muted">
        To read Google Calendar straight from Google, connect it in <a className="font-medium text-ink underline decoration-edge underline-offset-2" href="#/settings/email?card=Direct%20Google%20Gmail%20and%20Calendar">Settings › Email</a>.
      </p>
    </Card>
  );
}
