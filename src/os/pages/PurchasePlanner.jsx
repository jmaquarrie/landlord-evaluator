import { useMemo, useState } from 'react';
import { todayIso } from '../format.js';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Button, Card, Info, NumberInput, Notice, Select, Stat, TextInput, cx, TextButton, Heading, DataTable, Input, Picker, FigureRow } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { canModel, earliestStart, projectReleases, scenario, simulate } from '../../lib/investor.js';
import { uid } from '../../lib/format.js';
import { money } from '../fields.js';
import { milestoneStage } from '../../lib/defaults.js';
import { hashQuery } from '../../router.js';
import { CHART } from '../../lib/chartColours.js';

const link = 'font-medium text-ink hover:underline';
const cash = (n) => (n == null ? 'Unknown' : money(Math.round(n)));
const period = (iso) =>
  iso === 'now'
    ? 'Now'
    : new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const labelFor = { rent: 'rent', arv: 'end value', purchasePrice: 'price', refurbCost: 'works', monthsToRefi: 'refinance timing' };
const toggle = (ids, id) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

function BalanceChart({ plan, baseline, changed }) {
  if (plan.opening == null)
    return (
      <Notice tone="warning">
        The cash forecast needs an opening balance and all project estimates. You can still compare purchase costs
        below.
      </Notice>
    );
  const rows = [
    { name: 'Now', trial: plan.opening, base: baseline.opening },
    ...plan.months.map((r, i) => ({ name: period(r.month), trial: r.headroom, base: baseline.months[i].headroom })),
  ];
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <Heading>Cash above reserve</Heading>
        <span className="text-xs text-muted">12 months · before tax</span>
      </div>
      <div
        className="mt-2 h-48 w-full text-xs sm:h-56"
        role="img"
        aria-label={'Estimated cash above reserve. Lowest ' + cash(plan.low) + ' · ' + period(plan.lowAt)}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={rows} margin={{ left: 0, right: 15, top: 12, bottom: 0 }}>
            <defs>
              <linearGradient id="planCashFill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={CHART.out} stopOpacity={0.17} />
                <stop offset="100%" stopColor={CHART.out} stopOpacity={0.015} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke={CHART.grid} strokeDasharray="3 3" />
            <XAxis
              dataKey="name"
              tickLine={false}
              axisLine={false}
              minTickGap={24}
              tickFormatter={(v) => v.slice(0, 3)}
            />
            <YAxis
              width={58}
              tickLine={false}
              axisLine={false}
              domain={['auto', 'auto']}
              tickFormatter={(v) => (Math.abs(v) >= 1000 ? money(Math.round(v / 100) / 10) + 'k' : cash(v))}
            />
            <ReferenceLine y={0} stroke={CHART.ink} strokeDasharray="4 4" ifOverflow="extendDomain" />
            <Tooltip content={<ChartTooltip formatter={(value) => cash(value)} />} />
            {changed && (
              <Line
                name="Base"
                dataKey="base"
                type="linear"
                stroke={CHART.axis}
                strokeDasharray="5 3"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            )}
            <Area
              name={changed ? 'Stress case' : 'Headroom'}
              type="linear"
              dataKey="trial"
              stroke={CHART.in}
              strokeWidth={2.5}
              fill="url(#planCashFill)"
              dot={{ r: 3, fill: CHART.surface }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div
        className={cx(
          'rounded-md px-3 py-2 text-sm',
          plan.low < 0 ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-700',
        )}
      >
        {plan.firstShort ? (
          <>
            First below reserve · <strong>{period(plan.firstShort)}</strong>. Largest gap{' '}
            <strong>{cash(-plan.low)}</strong>.
          </>
        ) : (
          <>
            Lowest balance above reserve · <strong>{cash(plan.low)}</strong> ({period(plan.lowAt)})
          </>
        )}
        {changed && (
          <div className="mt-1 text-xs">
            Dashed line shows the base case. Its lowest headroom is {cash(baseline.low)}.
          </div>
        )}
      </div>
    </div>
  );
}

function MonthTable({ plan }) {
  const labels = ['Period', 'Committed to new deals', 'Portfolio net', 'New rental net', 'Refinance', 'Above reserve'];
  return (
    <details className="mt-3 text-sm">
      <summary>View monthly figures</summary>
      <div className="mt-2 overflow-x-auto">
        <DataTable className="text-right tabular-nums">
          <caption className="pb-2 text-left text-muted">
            Cumulative figures at each month end, before tax. Negative refinance means cash needed to repay borrowing.
          </caption>
          <thead>
            <tr>
              {labels.map((l) => (
                <th key={l} className="first:text-left">
                  {l}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {plan.months.map((r) => (
              <tr key={r.month}>
                <th scope="row" className="whitespace-nowrap text-left font-normal">
                  {period(r.month)}
                </th>
                {[r.reserved, r.existing, r.income, r.returned + r.planned].map((v, i) => (
                  <td key={i}>
                    {money(v)}
                  </td>
                ))}
                <td className={cx('font-semibold', r.headroom < 0 && 'text-rose-700')}>
                  {r.headroom == null ? 'Unknown' : money(r.headroom)}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </div>
    </details>
  );
}

function Funds({ f, projects, releaseIds, pickRelease }) {
  const releases = projectReleases(projects, f);
  const own = projects.filter((p) => p.entity_id === f.entity_id && p.active);
  return (
    <details className="panel-inset text-sm">
      <summary className="p-3 sm:p-4">
        Funding details · {cash(f.committed)} committed · {f.opportunities.length} refinance{' '}
        {f.opportunities.length === 1 ? 'option' : 'options'}
      </summary>
      <div className="space-y-3 border-t border-line p-3 sm:p-4">
        <p>
          {f.cashKnown
            ? `Available today: ${money(f.startCash)} cash − ${money(f.reserveTarget)} reserve − ${money(f.committed)} committed = ${cash(f.available)}`
            : `Opening cash unknown · Reserve ${money(f.reserveTarget)} · Committed ${money(f.committed)}`}{' '}
          · <span className="text-muted">{f.cashSource}</span>
        </p>
        {own.map((p) => (
          <a key={p.id} href={'#/project/' + p.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className={link}>{p.name}</span>
            <span>
              {p.unpriced
                ? 'Check the budget'
                : [
                    p.purchase && money(p.purchase) + ' purchase',
                    p.works && money(p.works) + ' works',
                    p.carry && money(p.carry) + ' holding costs',
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'No remaining estimate'}
            </span>
          </a>
        ))}
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-muted">How works are calculated</span>
          <Info>Works include the higher of the budget or original estimate with contingency, less allocated spend. Confirm the completion date and check any unallocated payments.</Info>
        </div>
        {releases.length > 0 && (
          <>
            <div className="flex items-center gap-1.5">
              <Heading size="label">Include scheduled project refinancing</Heading>
              <Info>Optional estimates from the original appraisals and current task dates. Stress controls below apply to new deals only. These figures don’t change recorded borrowing.</Info>
            </div>
            {releases.map((r) => (
              <label key={r.id} className="flex items-center gap-2">
                <input type="checkbox" checked={releaseIds.includes(r.id)} onChange={() => pickRelease(r.id)} />
                {r.name} · {money(r.amount)} estimated {period(r.due)}
              </label>
            ))}
          </>
        )}
        {f.opportunities.length > 0 && <Heading size="label">Potential releases outside this forecast</Heading>}
        {f.opportunities.map((o) => (
          <a key={o.property_id} href={'#/property/' + o.property_id + '/loans'} className="block">
            <span className={link}>
              {o.name} · {money(o.release)}
            </span>
            <span className="ml-2 text-xs text-muted">{o.notes.join(' · ')}</span>
          </a>
        ))}
        <div className="flex flex-wrap gap-4">
          <a className={link} href="#/finance/capital">
            Compare refinance options
          </a>
          <a className={link} href={'#/lender-pack?entity=' + encodeURIComponent(f.entity_id)}>
            Prepare lender pack
          </a>
        </div>
      </div>
    </details>
  );
}

function PlanLibrary({ f, plan, options, restore, ids, stress }) {
  const { settings, setSettings, server } = useStore();
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  const all = settings.purchasePlans || [];
  const mine = all.filter((p) => p.entity_id === f.entity_id);
  const save = () => {
    setSettings({
      purchasePlans: [
        {
          id: uid(),
          entity_id: f.entity_id,
          name: name.trim(),
          saved: todayIso(),
          ids,
          starts: options.starts,
          stress,
          project_ids: options.releases.map((p) => p.id),
          low: plan.low,
          monthly: plan.monthly,
        },
        ...all,
      ],
    });
    setName('');
    setOpen(false);
  };
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap gap-2">
        {mine.length > 0 && (
          <Picker
            aria-label="Open saved plan"
            className="min-w-0 max-w-full"
            value=""
            onChange={(e) => {
              const p = mine.find((x) => x.id === e.target.value);
              if (p) restore(p);
            }}
          >
            <option value="">Saved plans ({mine.length})</option>
            {mine.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.saved}
              </option>
            ))}
          </Picker>
        )}
        <Button disabled={!ids.length} onClick={() => setOpen(!open)}>
          {open ? 'Cancel' : 'Save plan'}
        </Button>
        {!!ids.length && <Button onClick={() => window.dispatchEvent(new Event('nectar:plan-review'))}>Ask about plan</Button>}
        <Button onClick={() => window.print()}>
          Print
        </Button>
      </div>
      {open && (
        <div className="flex flex-wrap items-end gap-2">
          <TextInput
            className="min-w-0 flex-1"
            label="Plan name"
            value={name}
            maxLength={90}
            placeholder="Two purchases this year"
            onChange={setName}
          />
          <Button variant="primary" disabled={!name.trim() || !ids.length || server.status === 'error'} onClick={save}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

function GoalPace({ goal, selected, total }) {
  const gap = Math.max(0, goal.target - goal.current);
  const contribution = selected.reduce((n, s) => n + s.inputs.rent - s.y1.debtService / 12, 0);
  const count = contribution > 0 ? Math.ceil((gap * selected.length) / contribution) : null;
  return (
    <div className="border-t border-line pt-3 text-sm">
      <div className="flex flex-wrap justify-between gap-2">
        <a className={link} href="#/finance/goals">
          {goal.label}
        </a>
        <span>
          {cash(goal.current)} of {cash(goal.target)}/mo · {goal.target_on}
        </span>
      </div>
      <div className="my-2 h-2 overflow-hidden rounded-full bg-paper">
        <div
          className="h-full rounded-full bg-brand"
          style={{ width: Math.max(0, Math.min(100, (100 * (goal.current + contribution)) / goal.target)) + '%' }}
        />
      </div>
      {gap === 0 ? (
        'Target reached.'
      ) : count != null ? (
        <>
          After letting, these purchases add about {cash(contribution)}/mo.{' '}
          {contribution >= gap ? (
            'This would meet the income target.'
          ) : (
            <>
              Around {count} similar properties in total would need {cash((count * total) / selected.length)} before
              recycling.{' '}
              {goal.daysLeft > 0
                ? 'That means one every ' + Math.max(1, Math.round(goal.daysLeft / count)) + ' days.'
                : 'Review the target date.'}
            </>
          )}
        </>
      ) : (
        <>Gap of {cash(gap)}/mo. Select positive cashflow deals to estimate the pace needed.</>
      )}
      <p className="mt-1 text-xs text-muted">
        This goal measures rent less debt payments. The monthly net figure above also includes expenses and estimated
        tax.
      </p>
    </div>
  );
}

export default function PurchasePlanner({ forecasts, projects, goals, preferred, onBuyer }) {
  const query = hashQuery();
  const [buyer, choose] = useState(query.buyer || preferred || '');
  const f = forecasts.find((x) => x.entity_id === buyer) || forecasts[0];
  if (!f)
    return (
      <Card title="Choose a buyer">
        <a className={link} href="#/portfolio">
          Add an owning entity in Portfolio
        </a>
      </Card>
    );
  return (
    <div className="space-y-3 sm:space-y-4">
      {forecasts.length > 1 && (
        <div
          className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(230px,1fr))] sm:gap-4"
          role="group"
          aria-label="Model purchases by buyer"
        >
          {forecasts.map((b) => (
            <button
              key={b.entity_id}
              type="button"
              onClick={() => {
                const q = new URLSearchParams({ buyer: b.entity_id, ...(query.deal ? { deal: query.deal } : {}) });
                window.history.replaceState(null, '', '#/growth?' + q);
                choose(b.entity_id);
                onBuyer?.(b.entity_id);
              }}
              aria-pressed={f.entity_id === b.entity_id}
              className={cx(
                'rounded-lg border p-3 text-left transition',
                f.entity_id === b.entity_id ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:border-brand',
              )}
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <span className={cx('h-2 w-2 rounded-full', f.entity_id === b.entity_id ? 'bg-brand' : 'bg-line')} />
                {b.name}
              </span>
              <span className="mt-1 block text-xs text-muted">
                {cash(b.available)} available · {cash(b.committed)} committed
              </span>
            </button>
          ))}
        </div>
      )}
      <BuyerPlan key={f.entity_id} f={f} projects={projects} goals={goals} suggested={query.deal} />
    </div>
  );
}

function BuyerPlan({ f, projects, goals, suggested }) {
  const { deals, assumptions, buyBox, settings } = useStore();
  const [ids, pick] = useState(suggested ? [suggested] : []);
  const [starts, schedule] = useState({});
  const [releaseIds, include] = useState([]);
  const [stress, setStress] = useState({});
  const [saved, showSaved] = useState(null);
  const [search, filter] = useState('');
  const [expanded, showAll] = useState(false);
  const changed = Object.values(stress).some(Boolean);
  const leads = useMemo(() => deals.filter((d) => canModel(d, settings, f.entity_id)), [deals, settings, f.entity_id]);
  const base = useMemo(
    () =>
      leads
        .map((d) => scenario(d, assumptions, buyBox, {}, f.buyer))
        .sort((a, b) => Number(a.missing.length > 0) - Number(b.missing.length > 0) || b.score - a.score),
    [leads, assumptions, buyBox, f.buyer],
  );
  const selectedBase = base.filter((d) => ids.includes(d.id) && !d.missing.length);
  const selected = changed
    ? selectedBase.map((d) =>
        scenario(
          leads.find((l) => l.id === d.id),
          assumptions,
          buyBox,
          stress,
          f.buyer,
        ),
      )
    : selectedBase;
  const validIds = selected.map((s) => s.id);
  const releases = projectReleases(projects, f).filter((p) => releaseIds.includes(p.id));
  const options = { starts: Object.fromEntries(validIds.map((id) => [id, starts[id] || 0])), releases };
  const plan = simulate(f, selected, stress, options);
  const baseline = changed ? simulate(f, selectedBase, {}, options) : plan;
  const choices = base.filter(
    (d) => !validIds.includes(d.id) && (!search || d.address?.toLowerCase().includes(search.toLowerCase())),
  );
  const restore = (p) => {
    pick(p.ids);
    setStress(p.stress);
    include(p.project_ids);
    schedule(p.starts);
    showSaved(p);
    filter('');
  };
  const skipped = ids.length - validIds.length + releaseIds.length - releases.length;
  const months = [
    { value: '0', label: 'Now' },
    ...f.base.rows.slice(0, -1).map((r, i) => ({ value: String(i + 1), label: 'End ' + period(r.month) })),
  ];
  const later = selected.filter((s) => (starts[s.id] || 0) + s.brr.months > f.base.rows.length);
  const warnings = [...f.missing, ...f.incomplete.map((name) => 'Project estimate missing for ' + name)];
  const scenarioContext = {
    entity_id: f.entity_id,
    ids: validIds,
    starts: options.starts,
    project_ids: releases.map((r) => r.id),
    stress,
  };
  return (
    <div className="space-y-3 sm:space-y-4" data-purchase-plan={JSON.stringify(scenarioContext)}>
      <Card
        title={f.name}
        subtitle={'12-month estimate · ' + f.cashSource}
        actions={<PlanLibrary f={f} plan={plan} options={options} restore={restore} ids={validIds} stress={stress} />}
      >
        <div className="space-y-3 sm:space-y-4">
        <FigureRow label="Cash for this plan">
          <Stat
            dark
            label="Available today"
            value={cash(f.available)}
            hint={f.cashKnown ? `${cash(f.startCash)} cash − ${cash(f.reserveTarget)} reserve − ${cash(f.committed)} projects` : cash(f.reserveTarget) + ' reserve'}
            info={f.cashKnown
              ? `Opening cash (${money(f.startCash)}) − reserve (${money(f.reserveTarget)}) − committed to projects (${money(f.committed)}) = ${cash(f.available)}`
              : 'Opening cash − reserve − committed project costs'}
          />
          <Stat label="Required now" value={cash(plan.now)} hint={cash(plan.upfront) + ' all starts'} />
          <Stat
            label="Lowest headroom"
            tone={plan.low < 0 ? 'danger' : 'neutral'}
            value={cash(plan.low)}
            hint={plan.lowAt ? period(plan.lowAt) : 'Check inputs'}
          />
          <Stat label="Extra monthly net" value={cash(plan.monthly)} hint="After tax, once let" />
        </FigureRow>
        {saved && (
          <div className="rounded-md bg-paper p-3 text-sm">
            <strong>{saved.name}</strong> · Saved {saved.saved}. Recalculated with current balances and deals.
            <p>
              Original low {cash(saved.low)} · original extra net {cash(saved.monthly)}/mo
            </p>
          </div>
        )}
        {skipped > 0 && (
          <Notice tone="warning">
            {skipped} saved or linked items no longer qualify. Check the buyer, deal inputs and purchase status.
          </Notice>
        )}
        {warnings.length > 0 && (
          <details className="rounded-md bg-amber-50 p-3 text-sm text-amber-900" open={f.available == null}>
            <summary>
              Check {warnings.length} forecast {warnings.length === 1 ? 'input' : 'inputs'}
            </summary>
            {warnings.map((m, i) => (
              <p className="mt-1" key={i}>
                {m}
              </p>
            ))}
            <a className={link} href="#/finance/cashflow">
              Review existing cashflow
            </a>
          </details>
        )}
        <div className="grid min-w-0 gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <section className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Heading>Purchase order · {selected.length} selected</Heading>
                <Info>Select a deal to test its start date. Each earliest date keeps the others fixed and checks reserves through refinance within the next 12 months. Costs are set aside at each start and estimated refinance proceeds arrive at month end before the next purchase. No cash moves between buyers.</Info>
              </div>
              {!!ids.length && (
                <TextButton onClick={() => restoreEmpty()}>
                  Clear plan
                </TextButton>
              )}
            </div>
            {selected.map((d) => {
              const first = earliestStart(f, selected, d, stress, options);
              const timing = first.month
                ? 'Earliest start · ' + (first.offset === 0 ? 'now' : 'end ' + period(first.month))
                : first.reason === 'unknown'
                  ? 'Timing needs a balance and budgets'
                  : first.reason === 'outside'
                    ? 'Refinance beyond this year'
                    : 'No fully funded start within this forecast';
              const change = (n) => schedule({ ...starts, [d.id]: Number(n) });
              return (
                <div key={d.id} className="mt-2 rounded-lg border border-brand/30 bg-brand-soft/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-sm font-semibold">
                      <input type="checkbox" checked onChange={() => pick(toggle(ids, d.id))} />
                      {d.address || 'Untitled deal'}
                    </label>
                    <a className={cx(link, 'text-xs')} href={'#/deal/' + encodeURIComponent(d.id)}>
                      Open
                    </a>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm">
                      {cash(d.brr.cashIn)} upfront
                      <div className="text-xs text-muted">
                        {cash(d.brr.released)} at refinance · {cash(d.monthly)}/mo net
                      </div>
                    </div>
                    <Select
                      aria-label={'Start ' + d.address}
                      value={String(starts[d.id] || 0)}
                      onChange={change}
                      options={months}
                    />
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                    <span>{timing}</span>
                    {first.month && first.offset !== (starts[d.id] || 0) && (
                      <TextButton onClick={() => change(first.offset)}>Use date</TextButton>
                    )}
                    {d.stage === milestoneStage(settings, 'accepted') && (
                      <a
                        className={link}
                        href={
                          '#/deal/' + encodeURIComponent(d.id) + '?purchase=1&buyer=' + encodeURIComponent(f.entity_id)
                        }
                      >
                        Start purchase
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
            {base.length > 5 && (
              <Input
                type="search"
                aria-label="Find a deal"
                placeholder="Find a deal"
                className="my-2 w-full"
                value={search}
                onChange={(e) => filter(e.target.value)}
              />
            )}
            {choices.slice(0, expanded ? undefined : 5).map((d) => (
              <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2.5">
                <label className="flex min-w-0 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={false}
                    disabled={!!d.missing.length}
                    onChange={() => pick(toggle(ids, d.id))}
                  />
                  <span className="min-w-0 break-words">
                    {d.address || 'Untitled deal'}
                    <span className="block text-xs text-muted">{d.stage}</span>
                  </span>
                </label>
                <a className={cx(link, 'text-right text-xs')} href={'#/deal/' + encodeURIComponent(d.id)}>
                  {d.missing.length
                    ? 'Complete ' + d.missing.map((k) => labelFor[k]).join(', ')
                    : cash(d.brr.cashIn) + ' upfront · ' + cash(d.monthly) + '/mo'}{' '}
                </a>
              </div>
            ))}
            {choices.length > 5 && (
              <button className={cx(link, 'mt-2 text-xs')} onClick={() => showAll(!expanded)}>
                {expanded ? 'Show fewer' : 'Show all ' + choices.length + ' deals'}
              </button>
            )}
            {!base.length && (
              <a className={cx(link, 'mt-3 block text-sm')} href="#/deals">
                Add a deal to model a purchase
              </a>
            )}
          </section>
          <BalanceChart plan={plan} baseline={baseline} changed={changed} />
        </div>
        {later.length > 0 && (
          <Notice tone="warning">
            Refinance falls outside this forecast for {later.map((d) => d.address).join(', ')}. Check funding beyond
            month 12.
          </Notice>
        )}
        <MonthTable plan={plan} />
        <p className="text-xs text-muted">
          Starting a purchase from a deal changes the live project list.
        </p>
        <div className="space-y-3">
          {goals
            .filter((g) => g.metric === 'monthly_cashflow' && (!g.entity_id || g.entity_id === f.entity_id))
            .map((g) => (
              <GoalPace key={g.id} goal={g} selected={selected} total={plan.upfront} />
            ))}
        </div>
        </div>
      </Card>
      <Funds f={f} projects={projects} releaseIds={releaseIds} pickRelease={(id) => include(toggle(releaseIds, id))} />
      <Card
        title="Stress test"
        info="Adjust the selected purchases and compare them with the saved deal assumptions."
        actions={
          changed && (
            <Button onClick={() => setStress({})}>
              Reset stress
            </Button>
          )
        }
      >
        <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
          {[
            ['delay', 'Delay (months)'],
            ['works', 'Extra works (%)'],
            ['value', 'Value fall (%)'],
            ['rate', 'Rate rise (points)'],
            ['void', 'Void (months)'],
          ].map(([key, label]) => (
            <NumberInput
              key={key}
              label={label}
              min={0}
              max={key === 'value' ? 100 : undefined}
              value={stress[key] || 0}
              onChange={(v) => {
                const n = Math.max(0, Math.min(key === 'value' ? 100 : Infinity, Number(v) || 0));
                setStress({ ...stress, [key]: ['delay', 'void'].includes(key) ? Math.round(n) : n });
              }}
            />
          ))}
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!!stress.portfolio}
            onChange={(e) => setStress({ ...stress, portfolio: e.target.checked })}
          />
          Apply the saved portfolio stress as well
        </label>
        {changed && (
          <div className="mt-3 grid gap-2 border-t border-line pt-3 text-sm sm:grid-cols-3">
            <span>
              Required at starts{' '}
              <strong>
                {cash(baseline.upfront)} → {cash(plan.upfront)}
              </strong>
            </span>
            <span>
              Lowest headroom{' '}
              <strong>
                {cash(baseline.low)} → {cash(plan.low)}
              </strong>
            </span>
            <span>
              Monthly net{' '}
              <strong>
                {cash(baseline.monthly)} → {cash(plan.monthly)}
              </strong>
            </span>
          </div>
        )}
        {f.buyer.type === 'individual' && (!f.buyer.owners.length || f.buyer.owners.some((o) => o.income == null)) && (
          <p className="mt-2 text-xs text-amber-800">
            Check shares and income. Missing shares use saved deal assumptions and missing income uses zero.
          </p>
        )}
      </Card>
    </div>
  );

  function restoreEmpty() {
    pick([]);
    schedule({});
    include([]);
    setStress({});
    showSaved(null);
    filter('');
  }
}
