import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, Button, Notice, NumberInput, Segmented, Stat, Tabs, Tag, TextArea, Toggle, cx } from '../../components/ui.jsx';
import { useStore } from '../../state/store.jsx';
import { useSession, entityFilter } from '../session.jsx';
import { api, openFile, useLoad } from '../api.js';
import { Insights, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';
import { money } from '../fields.js';
import { DEFAULT_GROWTH_PLAN, projectGrowthScenarios } from '../../lib/investor.js';
import { TranscriptModal } from '../components/CallsInbox.jsx';
import PurchasePlanner from './PurchasePlanner.jsx';
import { hashQuery } from '../../router.js';
import { milestoneStage, isInactiveDeal } from '../../lib/defaults.js';
import { NewProjectModal } from './ProjectsPage.jsx';
import { RefurbHistoryCard } from './ReviewPage.jsx';

const link = 'font-medium text-teal hover:underline';
const line = 'flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm last:border-0';
const cash = (n) => (n == null ? 'Unknown' : money(n));
const date = (at) => new Date(at).toLocaleDateString('en-GB');

export function Journey({ p, activity }) {
  const session = useSession();
  const [adding, setAdding] = useState(false);
  const [callId,setCallId] = useState(null);
  const history = useLoad(() => api.get('/api/investor/history/' + p.id), p.id);
  if (history.loading) return <Loading />;
  if (history.error) return <ErrorNotice error={history.error} />;
  const { deals, projects, next, events, priorChecks = [] } = history.data;
  return (
    <Card
      className="mb-4"
      title={activity ? 'Recent activity' : 'Investment'}
      actions={<Button onClick={() => setAdding(true)}>Start project</Button>}
    >
      <div className="flex flex-wrap gap-4 text-sm">
        <a className={link} href={'#/entity/' + p.entity_id}>
          {session.entityById[p.entity_id]?.name}
        </a>
        {deals.map((d) => (
          <a key={d.id} className={link} href={'#/deal/' + d.id}>
            Appraisal · {d.stage}
          </a>
        ))}
        {projects.map((j) => (
          <a key={j.id} className={link} href={'#/project/' + j.id}>
            {j.name} ↗
          </a>
        ))}
        <a className={link} href={'#/property/' + p.id + '/money'}>
          Transactions
        </a>
        <a className={link} href={'#/property/' + p.id + '/tenancy'}>
          Letting
        </a>
      </div>
      {history.data.team.map((c) => (
        <a className={line} key={c.id + c.role} href={'#/contact/' + c.id}>
          {c.role}
          <span className={link}>{c.name} ↗</span>
        </a>
      ))}
      {next && (
        <a className={line} href={'#' + next.path}>
          <strong className={link}>Next · {next.name} →</strong>
          <span>{[next.assignee, next.due_on && date(next.due_on)].filter(Boolean).join(' · ')}</span>
        </a>
      )}
      {priorChecks.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-amber-800">
            Earlier purchase checks still open · {priorChecks.length}
          </summary>
          <p className="my-2 text-xs text-muted">Review these tasks before marking them complete.</p>
          {priorChecks.map((task) => (
            <a key={task.id} className={line} href={'#' + task.path}>
              <span className={link}>{task.name} →</span>
              <span>{[task.assignee, task.due_on && date(task.due_on)].filter(Boolean).join(' · ')}</span>
            </a>
          ))}
        </details>
      )}
      {adding && (
        <NewProjectModal
          entities={[session.entityById[p.entity_id]]}
          defaultEntity={p.entity_id}
          defaults={{ name: p.name, property_id: p.id }}
          onClose={() => setAdding(false)}
          onSaved={(j) => {
            window.location.hash = '/project/' + j.id;
          }}
        />
      )}
      {activity &&
        events.map((e, i) => (
          <div className={line} key={i}>
            {e.path?.startsWith('call/') ? (
              <button className={link} onClick={()=>setCallId(e.path.slice(5))}>{e.title}</button>
            ) : e.path?.startsWith('file/') ? (
              <button className={link} onClick={() => openFile('/api/attachments/' + e.path)}>
                {e.title}
              </button>
            ) : e.path ? (
              <a className={link} href={'#' + e.path}>
                {e.title}
              </a>
            ) : (
              <span>{e.title}</span>
            )}
            <span className="text-muted">{date(e.at)}</span>
          </div>
        ))}
      {callId && <TranscriptModal callId={callId} onClose={()=>setCallId(null)} onChanged={history.reload}/>}
      {activity && !events.length && <p>No activity recorded.</p>}
    </Card>
  );
}

export default function Investor() {
  const session = useSession();
  return (
    <RequireServer title="Capital & growth">
      {session.isOwner ? (
        <>
          <PageHeader title="Capital & growth" eyebrow="Investment planning" switcher={false} />
          <Business key={hashQuery().deal || 'planner'} />
        </>
      ) : (
        <Notice>Only owners can see investment planning.</Notice>
      )}
    </RequireServer>
  );
}

// Reports read saved data. Leaving a deal immediately after an edit can beat
// its debounced autosave. Reuse the store's queue before requesting a report.
export function useDealReport(path, query = {}) {
  const { server, syncNow } = useStore();
  const connected = Boolean(server.lastSync);
  return useLoad(async () => {
    if (connected) await syncNow(false);
    return api.get(path, query);
  }, JSON.stringify([path, query, connected]));
}

export function Business({ compact = false }) {
  const session = useSession();
  const query = hashQuery();
  const result = useDealReport('/api/investor', compact ? entityFilter(session) : {});
  const netWorth = useLoad(() => (!compact ? api.get('/api/reports/net-worth') : Promise.resolve(null)), `growth-nw-${compact}`);
  const { deals, settings, setSettings } = useStore();
  const [draft, setProfile] = useState(null);
  const [growthTab, setGrowthTab] = useState(() => (query.deal || query.buyer ? 'purchases' : 'planner'));
  const profile = draft ?? settings.investorProfile ?? '';
  if (result.loading) return compact ? null : <Loading />;
  if (result.error) return <ErrorNotice error={result.error} onRetry={result.reload} />;
  const { week, health, forecasts, projects, waiting, goals, people } = result.data;
  const over = projects.filter((p) => p.budget != null && p.spent > p.budget);
  const leads = result.data.deals.filter((d) => !d.propertyId && !d.projectId && !isInactiveDeal(d, settings));
  const opportunities = leads
    .filter((d) => !d.missing.length && d.checks.every((c) => c.pass))
    .sort((a, b) => b.score - a.score);
  const agents = new Map();
  for (const d of result.data.deals.filter((d) => d.agent)) agents.set(d.agent, [...(agents.get(d.agent) || []), d]);

  return (
    <div className="space-y-4">
      {compact && (
        <Card
          title="Business briefing"
          subtitle="Cash after reserves and estimated outstanding project costs"
          actions={
            <a className={link} href="#/growth">
              Model a purchase →
            </a>
          }
        >
          {forecasts.map((f) => (
            <div key={f.entity_id} className={line}>
              <a href={'#/entity/' + f.entity_id} className={link}>
                {f.name}
              </a>
              <span>{cash(f.committed)} committed</span>
              <strong className={f.available < 0 ? 'text-rose-700' : ''}>{cash(f.available)} available</strong>
            </div>
          ))}
          {forecasts
            .filter((f) => f.incomplete.length > 0)
            .map((f) => (
              <Notice key={f.entity_id} tone="warning">
                Available cash is unknown. Check costs for {f.incomplete.join(', ')}.
              </Notice>
            ))}
          {!forecasts.length && <p>Add an owning entity in Portfolio to plan purchases.</p>}
          {health
            .filter((h) => h.rent != null && h.rent < h.target)
            .map((h) => (
              <a key={h.id} className={line} href={'#/property/' + h.id + '/tenancy'}>
                {h.name} · Agreed rent {cash(h.target - h.rent)}/mo below appraisal
              </a>
            ))}
          {over.map((p) => (
            <a key={p.id} className={line} href={'#/project/' + p.id}>
              {p.name}
              <strong className="text-rose-700">{cash(p.spent - p.budget)} over budget</strong>
            </a>
          ))}
          {result.data.deals
            .filter(
              (d) =>
                !d.projectId &&
                !d.propertyId &&
                d.stage !== 'Dropped' &&
                d.stage === milestoneStage(settings, 'accepted'),
            )
            .map((d) => (
              <a
                className={line}
                key={d.id}
                href={
                  '#/deal/' +
                  d.id +
                  (d.needsAppraisal ? '/brr' : '?purchase=1' +
                    (session.entity ? '&buyer=' + encodeURIComponent(session.entity.id) : ''))
                }
              >
                {d.address} · {d.needsAppraisal ? 'Finish appraisal' : 'Start purchase'} <span>Not yet reserved</span>
              </a>
            ))}
          {opportunities.slice(0, 3).map((d) => (
            <a className={line} href={'#/deal/' + d.id} key={d.id}>
              {d.address} · Meets buy box <span>{cash(d.monthly)}/mo estimated</span>
            </a>
          ))}
          {deals
            .filter(
              (d) =>
                d.rejectedAtPrice && d.askingPrice > 0 && d.askingPrice < d.rejectedAtPrice && d.stage === 'Dropped',
            )
            .map((d) => (
              <a key={d.id} className={line} href={'#/deal/' + d.id}>
                Revisit {d.address} · down {cash(d.rejectedAtPrice - d.askingPrice)}
              </a>
            ))}
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-semibold">
              Last seven days · {week.reduce((n, w) => n + w.completed, 0)} tasks completed
            </summary>
            {week.map((w) => (
              <a key={w.id} className={line} href={'#/project/' + w.id}>
                {w.name}
                <span>
                  {w.completed} complete · {w.overdue} overdue · {w.next || 'No due date'}
                </span>
              </a>
            ))}
          </details>
          <Insights entity_id={session.entity?.id} />
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-semibold">
              Waiting on others · {waiting.length} possible follow-ups
            </summary>
            <p className="mt-2 text-xs text-muted">
              No later message recorded in the same mailbox and thread. Check for replies elsewhere.
              {' '}<a className={link} href="#/settings/email">Follow-up delay · {result.data.followUpDays || 0} days</a>
            </p>
            {waiting.map((e) => (
              <a className={line} key={e.id} href={'#/email/' + e.id}>
                <span className="min-w-0 break-words">
                  <strong>{e.subject || 'Open email'}</strong>
                  <span className="block text-xs text-muted">
                    {[e.property_name, e.to_addresses.join(', '), e.days === 0 ? 'Sent today' : e.days + (e.days === 1 ? ' day ago' : ' days ago')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className={link}>{e.has_draft ? 'Review draft' : 'Review thread'} →</span>
              </a>
            ))}
          </details>
        </Card>
      )}
      {!compact && (
        <>
          <Tabs
            active={growthTab}
            onChange={setGrowthTab}
            tabs={[
              { id: 'planner', label: 'Multi-year planner' },
              { id: 'purchases', label: '12-month purchase plan' },
              { id: 'portfolio', label: 'Portfolio & delivery' },
            ]}
          />
          {growthTab === 'planner' && (
            <MultiYearPlanner forecasts={forecasts} netWorth={netWorth.data} />
          )}
          {growthTab === 'purchases' && (
            <PurchasePlanner
              forecasts={forecasts}
              projects={projects}
              goals={goals}
              preferred={session.entity?.id}
              onBuyer={session.setEntityId}
            />
          )}
          {growthTab === 'portfolio' && (
            <div className="space-y-4">
              <Card
                title="Property health"
                subtitle="Recorded exceptions only. Missing compliance records may need a separate review."
              >
                {health.map((h) => (
                  <div key={h.id} className={line}>
                    <a className={link} href={'#/property/' + h.id}>
                      {h.name}
                    </a>
                    <a href={'#/property/' + h.id + '/compliance'} className={h.issues ? 'text-rose-700' : ''}>
                      {h.issues} overdue or missing
                    </a>
                    <a href={'#/property/' + h.id + '/tenancy'}>{h.tenants ? 'Tenanted' : 'No active tenancy'}</a>
                    <a href={'#/property/' + h.id + '/loans'}>{h.expires ? 'Fixed to ' + h.expires : 'Check loans'}</a>
                  </div>
                ))}
              </Card>
              <Card
                title="Working preferences for Hermes"
                subtitle="Describe locations, finance constraints, preferred suppliers and lessons to apply alongside your buy box."
              >
                <TextArea value={profile} onChange={setProfile} label="Investment profile" />
                <Button
                  disabled={profile === (settings.investorProfile || '')}
                  onClick={() => setSettings({ investorProfile: profile })}
                >
                  Save profile
                </Button>
              </Card>
              <Card
                title="People & delivery"
                subtitle="Lateness includes overdue open tasks and tasks completed after their due date."
              >
                {people.map((c) => (
                  <a className={line} key={c.id} href={'#/contact/' + c.id}>
                    {c.name}
                    <span>
                      {c.finished} of {c.assigned} complete · {c.late} late
                    </span>
                  </a>
                ))}
                {!people.length && <p>Assign project tasks to contacts to compare delivery.</p>}
                {[...agents].map(([name, group]) => (
                  <div className={line} key={name}>
                    {name}
                    <span>
                      {group.length} leads · {group.filter((d) => d.propertyId).length} in portfolio
                    </span>
                  </div>
                ))}
              </Card>
              <Card title="Lessons for the next purchase">
                {projects
                  .filter((p) => p.lessons)
                  .map((p) => (
                    <a key={p.id} href={'#/project/' + p.id} className={line}>
                      <strong>{p.name}</strong>
                      {p.lessons}
                    </a>
                  ))}
                {!projects.some((p) => p.lessons) && (
                  <p className="text-sm text-muted">Record what you would do differently in a project review.</p>
                )}
              </Card>
              <RefurbHistoryCard />
            </div>
          )}
        </>
      )}
    </div>
  );
}

const gbp0 = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(Number(n))).toLocaleString('en-GB')}`);
const HORIZONS = [5, 10, 15, 20, 25];
const COLOR_PROP = '#0B7A5E';
const COLOR_INDEX = '#0F1A16';
const COLOR_CASH = '#5B6660';

function MultiYearPlanner({ forecasts, netWorth }) {
  const portfolioCash = useMemo(() => {
    const avail = forecasts.reduce((s, f) => s + (f.available > 0 ? f.available : 0), 0);
    if (avail > 0) return Math.round(avail);
    const bank = netWorth?.household?.cash || 0;
    return bank > 0 ? Math.round(bank) : 0;
  }, [forecasts, netWorth]);

  const existingSummary = useMemo(() => ({
    value: Math.round(netWorth?.household?.value || 0),
    debt: Math.round(netWorth?.household?.debt || 0),
    annualNetRent: Math.round(forecasts.reduce((s, f) => s + (f.base?.totals?.net || 0), 0)),
  }), [forecasts, netWorth]);

  const [form, setForm] = useState(() => ({
    ...DEFAULT_GROWTH_PLAN,
    startingCash: portfolioCash > 0 ? portfolioCash : DEFAULT_GROWTH_PLAN.startingCash,
  }));
  const [reportTab, setReportTab] = useState('overview');

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const projection = useMemo(
    () =>
      projectGrowthScenarios({
        ...form,
        existingPropertyValue: existingSummary.value,
        existingDebt: existingSummary.debt,
        existingAnnualNetRent: existingSummary.annualNetRent,
      }),
    [form, existingSummary],
  );

  const { rows, final, bestByNetWorth } = projection;
  const hasExisting = existingSummary.value > 0 || existingSummary.debt > 0;
  const propLeadOverCash = final.propertyNetWorth - final.cashNetWorth;
  const propLeadOverIndex = final.propertyNetWorth - final.indexNetWorth;

  return (
    <div className="space-y-4">
      <Card
        title="Multi-year wealth & income planner"
        subtitle="Compare adding BRR/BTL properties against holding cash or investing in an index fund"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              label="Planning horizon"
              value={String(form.horizonYears)}
              onChange={(v) => set({ horizonYears: Number(v) })}
              options={HORIZONS.map((y) => ({ value: String(y), label: `${y} yrs` }))}
            />
          </div>
        )}
      >
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-3 rounded-lg bg-paper/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Starting capital & savings</h3>
              {portfolioCash > 0 && form.startingCash !== portfolioCash && (
                <button
                  type="button"
                  className="text-xs font-medium text-teal underline"
                  onClick={() => set({ startingCash: portfolioCash })}
                >
                  Use portfolio cash ({gbp0(portfolioCash)})
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <NumberInput
                label="Initial capital"
                kind="money"
                min={0}
                value={form.startingCash}
                onChange={(v) => set({ startingCash: v })}
              />
              <NumberInput
                label="Annual addition"
                kind="money"
                min={0}
                value={form.annualContribution}
                onChange={(v) => set({ annualContribution: v })}
              />
            </div>
            <div className="space-y-2 pt-1">
              <Toggle
                checked={form.reinvestCashflow}
                onChange={(v) => set({ reinvestCashflow: v })}
                label="Reinvest cashflow & returns"
                hint="Compound net rent, index returns and interest back into growth"
              />
              {hasExisting && (
                <Toggle
                  checked={form.includeExisting}
                  onChange={(v) => set({ includeExisting: v })}
                  label="Include existing portfolio"
                  hint={`Adds ${gbp0(existingSummary.value)} value less ${gbp0(existingSummary.debt)} debt`}
                />
              )}
            </div>
          </div>

          <div className="space-y-3 rounded-lg bg-paper/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Adding properties (BRR / BTL)</h3>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => set({ propertyValue: 160000, cashPerDeal: 25000, ltvPercent: 75 })}
                  className="rounded border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-ink hover:border-teal"
                >
                  BRR preset
                </button>
                <button
                  type="button"
                  onClick={() => set({ propertyValue: 180000, cashPerDeal: 52000, ltvPercent: 75 })}
                  className="rounded border border-line bg-white px-2 py-0.5 text-[11px] font-medium text-ink hover:border-teal"
                >
                  BTL preset
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-2">
              <NumberInput label="Property value / ARV" kind="money" min={10000} value={form.propertyValue} onChange={(v) => set({ propertyValue: v })} />
              <NumberInput label="Cash left in / deal" kind="money" min={1000} value={form.cashPerDeal} onChange={(v) => set({ cashPerDeal: v })} />
              <NumberInput label="Property growth / yr" kind="number" suffix="%" min={-10} max={25} value={form.propertyGrowthPercent} onChange={(v) => set({ propertyGrowthPercent: v })} />
              <NumberInput label="Gross rental yield" kind="number" suffix="%" min={0} max={30} value={form.rentalYieldPercent} onChange={(v) => set({ rentalYieldPercent: v })} />
              <NumberInput label="Mortgage LTV" kind="number" suffix="%" min={0} max={90} value={form.ltvPercent} onChange={(v) => set({ ltvPercent: v })} />
              <NumberInput label="Mortgage rate" kind="number" suffix="%" min={0} max={20} value={form.mortgageRatePercent} onChange={(v) => set({ mortgageRatePercent: v })} />
              <NumberInput label="Operating costs" kind="number" suffix="%" min={0} max={80} value={form.operatingCostPercent} onChange={(v) => set({ operatingCostPercent: v })} />
              <NumberInput label="Rent growth / yr" kind="number" suffix="%" min={-5} max={20} value={form.rentGrowthPercent} onChange={(v) => set({ rentGrowthPercent: v })} />
            </div>
          </div>

          <div className="space-y-3 rounded-lg bg-paper/70 p-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Index fund & Cash benchmarks</h3>
            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-1">
              <NumberInput
                label="Index fund annual return"
                kind="number"
                suffix="%"
                min={-10}
                max={25}
                hint="Expected average total annual return"
                value={form.indexReturnPercent}
                onChange={(v) => set({ indexReturnPercent: v })}
              />
              <NumberInput
                label="Index fund income / withdrawal rate"
                kind="number"
                suffix="%"
                min={0}
                max={15}
                hint="Used for annual passive income comparison"
                value={form.indexYieldPercent}
                onChange={(v) => set({ indexYieldPercent: v })}
              />
              <NumberInput
                label="Cash savings interest rate"
                kind="number"
                suffix="%"
                min={0}
                max={15}
                value={form.cashInterestPercent}
                onChange={(v) => set({ cashInterestPercent: v })}
              />
            </div>
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat
          dark={bestByNetWorth.id === 'property'}
          label={`Properties · Yr ${form.horizonYears}`}
          value={gbp0(final.propertyNetWorth)}
          hint={`${final.propertiesAdded} added · ${gbp0(final.propertyIncome)}/yr income`}
        />
        <Stat
          dark={bestByNetWorth.id === 'index'}
          label={`Index fund · Yr ${form.horizonYears}`}
          value={gbp0(final.indexNetWorth)}
          hint={`${gbp0(final.indexIncome)}/yr income at ${form.indexYieldPercent}%`}
        />
        <Stat
          dark={bestByNetWorth.id === 'cash'}
          label={`Holding cash · Yr ${form.horizonYears}`}
          value={gbp0(final.cashNetWorth)}
          hint={`${gbp0(final.cashIncome)}/yr interest at ${form.cashInterestPercent}%`}
        />
        <Stat
          label="Property advantage"
          tone={propLeadOverCash >= 0 ? 'success' : 'danger'}
          value={`${propLeadOverCash >= 0 ? '+' : ''}${gbp0(propLeadOverCash)}`}
          hint={`vs cash · ${propLeadOverIndex >= 0 ? '+' : ''}${gbp0(propLeadOverIndex)} vs index`}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label="Growth report view"
          value={reportTab}
          onChange={setReportTab}
          options={[
            { value: 'overview', label: 'Charts overview' },
            { value: 'networth', label: 'Net worth trajectory' },
            { value: 'income', label: 'Passive income' },
            { value: 'table', label: 'Year-by-year table' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
          <Tag tone="accent">Best net worth: {bestByNetWorth.label}</Tag>
          <span>Total contributed: {gbp0(final.contributed)}</span>
        </div>
      </div>

      {(reportTab === 'overview' || reportTab === 'networth') && (
        <Card
          title="Net worth trajectory"
          subtitle={`Year 0 to Year ${form.horizonYears} · ${form.reinvestCashflow ? 'reinvesting cashflow & returns' : 'paying out income'}`}
        >
          <NetWorthTrajectoryChart rows={rows} tall={reportTab === 'networth'} />
        </Card>
      )}

      {(reportTab === 'overview' || reportTab === 'income') && (
        <Card
          title="Annual passive income comparison"
          subtitle={`Before tax · Property net rental cashflow vs Index fund (${form.indexYieldPercent}%) vs Cash (${form.cashInterestPercent}%)`}
        >
          <PassiveIncomeChart rows={rows} tall={reportTab === 'income'} />
        </Card>
      )}

      {(reportTab === 'overview' || reportTab === 'table') && (
        <Card padded={false}>
          <TableHeader
            title="Year-by-year breakdown"
            subtitle={`Comparing Adding properties (BRR/BTL), Index fund, and Holding cash over ${form.horizonYears} years`}
          />
          <Table
            rows={rows}
            rowKey={(r) => String(r.year)}
            columns={[
              { key: 'year', label: 'Year', render: (r) => <span className="font-medium">{r.year === 0 ? `Now (${r.calendarYear})` : `Yr ${r.year} (${r.calendarYear})`}</span> },
              { key: 'contributed', label: 'Capital in', align: 'right', render: (r) => gbp0(r.contributed) },
              { key: 'propertiesAdded', label: 'Properties', align: 'right', render: (r) => r.propertiesAdded },
              { key: 'propertyAssetValue', label: 'Prop. value', align: 'right', render: (r) => gbp0(r.propertyAssetValue) },
              { key: 'propertyDebt', label: 'Mortgages', align: 'right', render: (r) => gbp0(r.propertyDebt) },
              { key: 'propertyNetWorth', label: 'Prop. equity', align: 'right', render: (r) => <strong className="text-teal">{gbp0(r.propertyNetWorth)}</strong> },
              { key: 'propertyIncome', label: 'Prop. inc/yr', align: 'right', render: (r) => gbp0(r.propertyIncome) },
              { key: 'indexNetWorth', label: 'Index fund', align: 'right', render: (r) => <strong>{gbp0(r.indexNetWorth)}</strong> },
              { key: 'indexIncome', label: 'Index inc/yr', align: 'right', render: (r) => gbp0(r.indexIncome) },
              { key: 'cashNetWorth', label: 'Holding cash', align: 'right', render: (r) => gbp0(r.cashNetWorth) },
              { key: 'cashIncome', label: 'Cash int/yr', align: 'right', render: (r) => gbp0(r.cashIncome) },
            ]}
          />
        </Card>
      )}

      <p className="text-xs text-muted">
        Illustrative scenario planner before personal income tax, CGT, or corporation tax. Property purchase costs are modelled via your cash left in per deal.
      </p>
    </div>
  );
}

function NetWorthTrajectoryChart({ rows, tall = false }) {
  return (
    <div className={tall ? 'h-64 sm:h-80' : 'h-56 sm:h-72'} role="img" aria-label="Multi-year net worth comparison chart">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
          <defs>
            <linearGradient id="growthPropFill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={COLOR_PROP} stopOpacity={0.18} />
              <stop offset="100%" stopColor={COLOR_PROP} stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#E7E5DD" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
          <YAxis tickFormatter={(v) => gbp0(v)} tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={false} tickLine={false} width={78} />
          <Tooltip formatter={(v, n) => [gbp0(v), n]} contentStyle={{ borderRadius: 8, borderColor: '#E7E5DD', fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area isAnimationActive={false} type="monotone" dataKey="propertyNetWorth" name="Adding properties (BRR/BTL)" stroke={COLOR_PROP} strokeWidth={2.5} fill="url(#growthPropFill)" />
          <Line isAnimationActive={false} type="monotone" dataKey="indexNetWorth" name="Index fund" stroke={COLOR_INDEX} strokeWidth={2.2} dot={false} />
          <Line isAnimationActive={false} type="monotone" dataKey="cashNetWorth" name="Holding cash" stroke={COLOR_CASH} strokeWidth={2} strokeDasharray="5 4" dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function PassiveIncomeChart({ rows, tall = false }) {
  const data = rows.slice(1);
  return (
    <div className={tall ? 'h-64 sm:h-80' : 'h-56 sm:h-72'} role="img" aria-label="Annual passive income comparison chart">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={2} margin={{ top: 8, right: 16, bottom: 0, left: 8 }}>
          <CartesianGrid stroke="#E7E5DD" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
          <YAxis tickFormatter={(v) => gbp0(v)} tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={false} tickLine={false} width={72} />
          <Tooltip formatter={(v, n) => [gbp0(v), n]} contentStyle={{ borderRadius: 8, borderColor: '#E7E5DD', fontSize: 12 }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar isAnimationActive={false} dataKey="propertyIncome" name="Property net rent/yr" fill={COLOR_PROP} radius={[3, 3, 0, 0]} />
          <Bar isAnimationActive={false} dataKey="indexIncome" name="Index fund income/yr" fill={COLOR_INDEX} radius={[3, 3, 0, 0]} />
          <Bar isAnimationActive={false} dataKey="cashIncome" name="Cash interest/yr" fill={COLOR_CASH} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

