// Goals and pace (Finance > Goals, Today card), sell vs hold (property tab), area rule flags and
// editor, calendar feed link, deal stages editor. Server: server/src/routes/planning.js.
import { useState } from 'react';
import { Button, Card, Notice, Select, Tag, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { AREA_RULE_KINDS } from '../../lib/areaRules.js';
import { dealStages, inactiveFrom, milestoneStage } from '../../lib/defaults.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { RecordSection } from '../records.jsx';
import { dayMonth } from '../format.js';

export const METRICS = [
  { value: 'properties', label: 'Number of properties', money: false },
  { value: 'equity', label: 'Equity (value − borrowing + cash)', money: true },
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
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium">{g.label}</span>
        <span className="text-sm tabular-nums">{fmt(g.metric, g.current)} <span className="text-muted">of {fmt(g.metric, g.target)}</span></span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-paper" role="progressbar" aria-valuenow={g.progress} aria-valuemin={0} aria-valuemax={100} aria-label={`${g.label} progress`}>
        <div className={cx('h-full rounded-full', g.done ? 'bg-teal' : g.onPace ? 'bg-teal' : 'bg-orange-600')} style={{ width: `${g.progress}%` }} />
      </div>
      <div className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted">
        <span>{g.done ? 'Reached' : g.onPace ? `On pace: should be ${fmt(g.metric, g.expected)} by now` : `Behind: should be ${fmt(g.metric, g.expected)} by now`}</span>
        <span>{g.done ? '' : `By ${dayMonth(g.target_on)}${g.projected ? ` · at this pace ${dayMonth(g.projected)}` : ''}`}</span>
      </div>
    </div>
  );
}

/** Today: compact goals list. */
export function GoalsCard() {
  const g = useLoad(() => api.get('/api/goals/progress'), 'goals');
  if (g.loading || g.error || !g.data?.length) return null;
  return (
    <Card title="Goals" actions={<a href="#/finance/goals" className="text-sm text-teal underline">Edit</a>}>
      <div className="divide-y divide-line">{g.data.slice(0, 4).map((x) => <GoalRow key={x.id} g={x} />)}</div>
    </Card>
  );
}

/** Finance > Goals. */
export function Goals() {
  const session = useSession();
  const g = useLoad(() => api.get('/api/goals/progress'), 'goals-full');
  const now = useLoad(() => api.get('/api/metrics'), 'metrics');
  return (
    <div className="space-y-3 sm:space-y-4">
      <Card title="Progress" subtitle="Above the line is on pace">
        <ErrorNotice error={g.error} onRetry={g.reload} />
        {g.loading ? <Loading /> : !g.data?.length ? <p className="text-sm text-muted">No goals yet. Add one below, for example 10 properties by 2030 or £2,000 a month after mortgages.</p>
          : <div className="divide-y divide-line">{g.data.map((x) => <GoalRow key={x.id} g={x} />)}</div>}
      </Card>
      {now.data && (
        <p className="text-sm text-muted">Today: {METRICS.map((m) => `${m.label.split(/,? \(/)[0]} ${fmt(m.value, now.data[m.value])}`).join(' · ')}</p>
      )}
      <RecordSection title="Goals" path="goals" addLabel="Add a goal" onChange={g.reload}
        fields={[
          { key: 'label', label: 'Goal' },
          { key: 'metric', label: 'Measure', type: 'select', options: METRICS.map((m) => ({ value: m.value, label: m.label })) },
          { key: 'target', label: 'Target', type: 'number' },
          { key: 'start_value', label: 'Starting value', type: 'number', hint: 'Blank: today\'s value' },
          { key: 'start_on', label: 'Start date', type: 'date' },
          { key: 'target_on', label: 'Target date', type: 'date' },
          { key: 'entity_id', label: 'Entity', type: 'select', options: [{ value: '', label: 'Household (all)' }, ...session.entities.map((e) => ({ value: e.id, label: e.name }))] },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ]}
        defaults={{ metric: 'properties', start_on: new Date().toISOString().slice(0, 10) }}
        columns={[
          { key: 'label', label: 'Goal' },
          { key: 'metric', label: 'Measure', render: (r) => METRICS.find((m) => m.value === r.metric)?.label },
          { key: 'target', label: 'Target', align: 'right', render: (r) => fmt(r.metric, Number(r.target)) },
          { key: 'target_on', label: 'By' },
        ]} />
    </div>
  );
}

/** Property > Sell or hold. */
export function SellOrHold({ p }) {
  const [years, setYears] = useState(10);
  const r = useLoad(() => api.get(`/api/properties/${p.id}/sell-vs-hold`, { years }), `${p.id}-${years}`);
  if (r.loading && !r.data) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} onRetry={r.reload} />;
  const x = r.data;
  if (x.missing) return <Notice>To compare, add {x.missing.join(', ')}.</Notice>;
  const g = (n) => `${n < 0 ? '−' : ''}£${Math.abs(Math.round(n)).toLocaleString('en-GB')}`;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Compare over</span>
        {[5, 10, 15, 20].map((y) => (
          <button key={y} type="button" onClick={() => setYears(y)} aria-pressed={years === y}
            className={cx('rounded-full px-3 py-1 font-medium', years === y ? 'bg-ink text-white' : 'bg-white ring-1 ring-line')}>{y} years</button>
        ))}
      </div>
      <div className="rounded-xl border border-line bg-white p-3 sm:p-4 text-ink shadow-card">
        <div className="text-xs font-medium text-muted">After {x.years} years, in today's assumptions</div>
        <div className="mt-1 font-display text-2xl font-bold text-ink"><span className="text-teal">{x.better === 'hold' ? 'Holding' : 'Selling now'}</span> comes out about {g(x.difference)} ahead</div>
      </div>
      <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
        <Card title="Sell now">
          <Table2 rows={[
            ['Value', g(x.now.value)], ['Selling costs', g(-x.now.sellingCosts)], ['Mortgage repaid', g(-x.now.debt)],
            ...(x.now.erc ? [['Early repayment charge', g(-x.now.erc)]] : []),
            [`Tax on the gain of ${g(x.now.gain)}`, g(-x.now.tax)], ['Cash in hand', g(x.now.cash), true],
            [`Invested for ${x.years} years at ${x.cfg.alternativeReturnPercent}%`, g(x.now.grownTo), true],
          ]} />
        </Card>
        <Card title={`Hold ${x.years} years, then sell`}>
          <Table2 rows={[
            ['Value then', g(x.hold.endValue)], ['Selling costs', g(-x.hold.sellingCosts)], ['Mortgage repaid', g(-x.now.debt)],
            [`Tax on the gain of ${g(x.hold.gain)}`, g(-x.hold.tax)], ['Rent after costs and tax, invested', g(x.hold.cashflowPot)],
            ['Total', g(x.hold.total), true],
          ]} />
        </Card>
      </div>
      <Card padded={false}>
        <div className="overflow-x-auto px-3 sm:px-4 py-4">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Year</th><th className="text-right font-medium">Rent</th><th className="text-right font-medium">Costs</th><th className="text-right font-medium">Interest</th><th className="text-right font-medium">Tax</th><th className="text-right font-medium">Cash after tax</th><th className="text-right font-medium">Value</th></tr></thead>
            <tbody>{x.hold.rows.map((row) => (
              <tr key={row.year} className="border-t border-line tabular-nums"><td className="py-1.5">{row.year}</td><td className="text-right">{g(row.rent)}</td><td className="text-right">{g(row.costs)}</td><td className="text-right">{g(row.interest)}</td><td className="text-right">{g(row.tax)}</td><td className="text-right font-medium">{g(row.net)}</td><td className="text-right">{g(row.value)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </Card>
      <Notice>
        {x.notes.join(' ')} Growth {x.cfg.houseGrowthPercent}% a year on value and {x.cfg.rentGrowthPercent}% on rent; change these in Settings › Rules › Sell or hold. A guide, not tax advice.
      </Notice>
    </div>
  );
}

function Table2({ rows }) {
  return (
    <table className="w-full text-sm"><tbody>
      {rows.map(([l, v, strong]) => <tr key={l} className={cx('border-t border-line first:border-t-0', strong && 'font-semibold')}><td className="py-1.5">{l}</td><td className="text-right tabular-nums">{v}</td></tr>)}
    </tbody></table>
  );
}

/** Licensing and Article 4 tags for a postcode. */
export function AreaFlags({ postcode }) {
  const f = useLoad(() => (postcode ? api.get('/api/area-flags', { postcode }) : Promise.resolve([])), postcode || '-');
  if (!f.data?.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {f.data.map((r, i) => (
        <Tag key={i} tone={r.tone} title={[r.kindLabel, r.notes, r.until ? `until ${r.until}` : null].filter(Boolean).join(' · ')}>
          {r.url ? <a href={r.url} target="_blank" rel="noreferrer noopener" className="underline">{r.label || r.kindLabel}</a> : r.label || r.kindLabel}
        </Tag>
      ))}
    </div>
  );
}

/** Settings > Rules: licensing and Article 4 areas. */
export function AreaRulesEditor({ rules, canEdit, onSave }) {
  const [rows, setRows] = useState(rules || []);
  const dirty = JSON.stringify(rows) !== JSON.stringify(rules || []);
  const set = (i, patch) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const input = 'h-8 w-full rounded-md border border-line bg-white px-2 text-sm';
  return (
    <Card title="Licensing and Article 4 areas" subtitle="Per council, by district, sector or postcode"
      actions={canEdit && dirty && <Button variant="primary" onClick={() => onSave(rows.filter((r) => r.match))}>Save areas</Button>}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Postcode area</th><th className="font-medium">Rule</th><th className="font-medium">Name</th><th className="font-medium">Ends</th><th className="font-medium">Link</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1.5 pr-2"><input aria-label="Postcode area" disabled={!canEdit} className={input} value={r.match || ''} onChange={(e) => set(i, { match: e.target.value.toUpperCase() })} /></td>
                <td className="pr-2"><select aria-label="Rule" disabled={!canEdit} className={input} value={r.kind || 'selective_licensing'} onChange={(e) => set(i, { kind: e.target.value })}>{AREA_RULE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select></td>
                <td className="pr-2"><input aria-label="Name" disabled={!canEdit} className={input} value={r.label || ''} onChange={(e) => set(i, { label: e.target.value })} /></td>
                <td className="pr-2"><input aria-label="Ends" type="date" disabled={!canEdit} className={input} value={r.until || ''} onChange={(e) => set(i, { until: e.target.value || undefined })} /></td>
                <td className="pr-2"><input aria-label="Link" disabled={!canEdit} className={input} value={r.url || ''} onChange={(e) => set(i, { url: e.target.value })} /></td>
                <td>{canEdit && <button type="button" className="text-xs text-muted underline" onClick={() => setRows((x) => x.filter((_, j) => j !== i))}>Remove</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && <button type="button" className="mt-2 text-sm font-medium text-teal underline" onClick={() => setRows((r) => [...r, { match: '', kind: 'selective_licensing', label: '' }])}>Add an area</button>}
    </Card>
  );
}

/** Settings > Rules: deal stages between Lead and Dropped (kept in the synced Deal Finder settings). */
export function DealStagesEditor() {
  const { settings, setSettings, deals } = useStore();
  const current = dealStages(settings).slice(1, -1);
  const [rows, setRows] = useState(current);
  const dirty = JSON.stringify(rows) !== JSON.stringify(current);
  const used = (s) => deals.filter((d) => d.stage === s).length;
  const move = (i, d) => setRows((r) => { const x = [...r]; const [it] = x.splice(i, 1); x.splice(i + d, 0, it); return x; });
  const input = 'h-8 w-full rounded-md border border-line bg-white px-2 text-sm';
  return (
    <Card title="Deal stages" subtitle="Lead first, Dropped last"
      actions={dirty && <Button variant="primary" onClick={() => setSettings({ stages: rows.map((s) => s.trim()).filter(Boolean) })}>Save stages</Button>}>
      <ol className="space-y-1.5">
        <li className="text-sm text-muted">1. Lead</li>
        {rows.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="w-5 text-sm text-muted">{i + 2}.</span>
            <input aria-label={`Stage ${i + 2}`} className={input} value={s} onChange={(e) => setRows((r) => r.map((x, j) => (j === i ? e.target.value : x)))} />
            <span className="w-20 shrink-0 text-xs text-muted">{used(s) ? `${used(s)} deal${used(s) === 1 ? '' : 's'}` : ''}</span>
            <button type="button" className="text-xs text-muted underline disabled:opacity-30" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">Up</button>
            <button type="button" className="text-xs text-muted underline disabled:opacity-30" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label="Move down">Down</button>
            <button type="button" className="text-xs text-muted underline" onClick={() => setRows((r) => r.filter((_, j) => j !== i))}>Remove</button>
          </li>
        ))}
        <li className="text-sm text-muted">{rows.length + 2}. Dropped</li>
      </ol>
      <button type="button" className="mt-2 text-sm font-medium text-teal underline" onClick={() => setRows((r) => [...r, ''])}>Add a stage</button>
      <div className="mt-4 max-w-xs">
        {[['accepted', 'offer acceptance'], ['completion', 'completion'], ['refinance', 'refinance']].map(([event, label]) =>
          <Select key={event} label={'Deal stage after ' + label} value={milestoneStage(settings,event)} onChange={v=>setSettings({[event+'Stage']:v})} options={[{value:'',label:'Keep current stage'},...dealStages(settings).slice(1,-1).map(s=>({value:s,label:s}))]}/>)}
        <Select label="Inactive from" hint="This stage and later are hidden from Deals by default"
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
    <Card title="Calendar feed" subtitle="Every due date, in your own calendar">
      <ErrorNotice error={error || link.error} />
      {link.data && (
        <>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Calendar address" readOnly className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-paper px-3 font-mono text-xs" value={link.data.url} onFocus={(e) => e.target.select()} />
            <Button onClick={async () => { await navigator.clipboard?.writeText(link.data.url); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</Button>
            <Button onClick={rotate}>New address</Button>
          </div>
          <p className="mt-2 text-xs text-muted">{link.data.events} dates. In Google Calendar: Other calendars › From URL. Keep the address private.</p>
        </>
      )}
    </Card>
  );
}
