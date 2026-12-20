import { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, Notice, Segmented, Select, Stat, Tag, cx } from '../../components/ui.jsx';
import { hashQuery, navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { EntityChip, EntityDot, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';
import { RecordModal, RecordSection } from '../records.jsx';
import { INSURANCE_FIELDS, LOAN_FIELDS, money } from '../fields.js';
import { dayMonth, dueTone, todayIso } from '../format.js';
import { StatementsList } from './StatementsPage.jsx';
import { BankReconciliation } from './FreeAgentPage.jsx';
import { NetWorth, ProfitAndLoss } from './ReportsPage.jsx';
import { Cashflow } from './CashflowPage.jsx';
import { CapitalPlanner } from './LendingPage.jsx';
import { Goals } from './PlanningPage.jsx';
import { Incorporation } from './ReviewPage.jsx';
import { InvoicesPanel } from './Invoices.jsx';
import { COSTS, CategoryList, INCOME, KpiTile, PropertyTable, SyncBar, Transactions, gbp, taxYears, useBooks } from './Books.jsx';

const MAIN_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'pnl', label: 'Profit and loss' },
  { id: 'balance-sheet', label: 'Balance sheet' },
  { id: 'cashflow', label: 'Cashflow' },
  { id: 'networth', label: 'Net worth' },
  { id: 'goals', label: 'Goals' },
  { id: 'loans', label: 'Loans & guarantees' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'statements', label: 'Agent statements' },
  { id: 'agents', label: 'Letting agents' },
  { id: 'bank', label: 'Bank' },
];

const OTHER_REPORT_TABS = [
  { id: 'capital', label: 'Equity release' },
  { id: 'incorporation', label: 'Incorporation' },
];

const VALID_TABS = new Set([...MAIN_TABS.map((t) => t.id), ...OTHER_REPORT_TABS.map((t) => t.id)]);
const ALIAS_TABS = { ledger: 'transactions', guarantees: 'loans' };

const gbp2 = (n) => gbp(n, 2);
const gbp0 = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(Number(n))).toLocaleString('en-GB')}`);
const monYear = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export default function FinancePage({ tab = 'overview' }) {
  const mapped = ALIAS_TABS[tab] || tab;
  return (
    <RequireServer title="Finance">
      <Finance tab={VALID_TABS.has(mapped) ? mapped : 'overview'} />
    </RequireServer>
  );
}

function OtherReportsDropdown({ activeTab, onSelect }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const activeItem = OTHER_REPORT_TABS.find((t) => t.id === activeTab);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          '-mb-px flex items-center gap-1 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition',
          activeItem ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink',
        )}
      >
        {activeItem ? `Other reports: ${activeItem.label}` : 'Other reports'} <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-40 mt-1 min-w-[190px] rounded-lg border border-line bg-white py-1 text-sm shadow-lg"
        >
          {OTHER_REPORT_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); onSelect(item.id); }}
              className={cx(
                'flex w-full items-center justify-between px-3 py-1.5 text-left hover:bg-paper',
                activeTab === item.id ? 'font-semibold text-teal' : 'text-ink',
              )}
            >
              <span>{item.label}</span>
              {activeTab === item.id && <span aria-hidden="true" className="text-xs">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function monthRange(ym) {
  const [y, m] = String(ym || '').split('-').map(Number);
  if (!y || !m) return null;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    from: `${ym}-01`,
    to: `${ym}-${String(lastDay).padStart(2, '0')}`,
  };
}

function formatFilterPeriod(from, to) {
  if (from && to && from.slice(0, 7) === to.slice(0, 7)) {
    const d = new Date(`${from.slice(0, 7)}-01T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    }
  }
  return [from && dayMonth(from), to && dayMonth(to)].filter(Boolean).join(' – ');
}

function ClickableMonthsChart({ months, onSelectMonth }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const data = useMemo(
    () => (months || []).map((m) => ({
      ...m,
      label: new Date(`${m.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' }),
    })),
    [months],
  );
  const trigger = (ym) => {
    if (ym && onSelectMonth) onSelectMonth(ym);
  };
  return (
    <div className="h-48 cursor-pointer sm:h-[260px]" role="img" aria-label="Money in and out by month (click a month to open transactions)">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={data}
          barGap={2}
          barCategoryGap="18%"
          margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
          onMouseMove={(state) => {
            if (typeof state?.activeTooltipIndex === 'number') setHoverIdx(state.activeTooltipIndex);
          }}
          onMouseLeave={() => setHoverIdx(null)}
          onClick={(state) => {
            const ym = state?.activePayload?.[0]?.payload?.month;
            if (ym) trigger(ym);
          }}
        >
          <CartesianGrid stroke="#E7E5DD" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
          <YAxis tickFormatter={(v) => gbp(v)} tick={{ fontSize: 12, fill: '#5B6660' }} axisLine={false} tickLine={false} width={72} />
          <Tooltip
            formatter={(v, n) => [gbp2(v), n]}
            labelFormatter={(label, payload) => {
              const ym = payload?.[0]?.payload?.month;
              return ym ? `${monYear(ym)} (click to view transactions)` : label;
            }}
            cursor={{ fill: '#EAE8DF' }}
            contentStyle={{ borderRadius: 8, borderColor: '#E7E5DD', fontSize: 12 }}
          />
          <Legend iconType="square" iconSize={10} wrapperStyle={{ fontSize: 12, color: '#0F1A16' }} />
          <Bar
            dataKey="income"
            name="Money in"
            fill={INCOME}
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
            cursor="pointer"
            onClick={(bar) => trigger(bar?.month || bar?.payload?.month)}
          >
            {data.map((entry, idx) => (
              <Cell
                key={entry.month}
                fill={INCOME}
                fillOpacity={hoverIdx === null || hoverIdx === idx ? 1 : 0.6}
                className="cursor-pointer"
              />
            ))}
          </Bar>
          <Bar
            dataKey="costs"
            name="Costs"
            fill={COSTS}
            radius={[4, 4, 0, 0]}
            isAnimationActive={false}
            cursor="pointer"
            onClick={(bar) => trigger(bar?.month || bar?.payload?.month)}
          >
            {data.map((entry, idx) => (
              <Cell
                key={entry.month}
                fill={COSTS}
                fillOpacity={hoverIdx === null || hoverIdx === idx ? 1 : 0.6}
                className="cursor-pointer"
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function MonthBankTransactions({ filter, from, to, onClear }) {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const key = `${JSON.stringify(filter)}-${from}-${to}-${status}-${term}`;
  const lines = useLoad(
    () => api.get('/api/reports/bank-lines', { ...filter, from, to, status: status || undefined, q: term || undefined, limit: 5000 }),
    `bank-month-${key}`,
  );
  const rows = lines.data || [];
  const inSum = rows.filter((r) => Number(r.amount) > 0).reduce((t, r) => t + Number(r.amount), 0);
  const outSum = rows.filter((r) => Number(r.amount) < 0).reduce((t, r) => t - Number(r.amount), 0);
  const label = formatFilterPeriod(from, to);

  return (
    <Card padded={false}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2.5 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <Tag tone="accent">Filtered: {label}</Tag>
          <span className="text-xs text-muted">{from} to {to}</span>
        </div>
        <Button size="sm" variant="ghost" onClick={onClear}>Clear</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 sm:px-4">
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search description or category"
          aria-label="Search filtered transactions"
          className="h-8 min-w-0 w-full rounded-lg border border-line bg-white px-2.5 text-sm focus:border-teal focus:outline-none sm:min-w-[220px] sm:flex-1"
        />
        <Select
          value={status}
          onChange={setStatus}
          aria-label="Status"
          options={[
            { value: '', label: 'All lines' },
            { value: 'explained', label: 'Explained' },
            { value: 'unexplained', label: 'To explain in FreeAgent' },
          ]}
        />
      </div>
      <div className="px-3 sm:px-4"><ErrorNotice error={lines.error} onRetry={lines.reload} /></div>
      {lines.loading ? <Loading /> : (
        <Table
          rows={rows}
          empty={<p className="p-6 text-center text-sm text-muted">No bank transactions in FreeAgent for {label}.</p>}
          columns={[
            { key: 'dated_on', label: 'Date', render: (t) => <span className="whitespace-nowrap">{dayMonth(t.dated_on)}</span> },
            { wrap: true, className: 'min-w-[200px]', key: 'description', label: 'Description', render: (t) => <div className="min-w-[180px]"><div>{t.description || '—'}</div><div className="text-xs text-muted">{t.account_name}</div></div> },
            { key: 'category', label: 'Category', render: (t) => t.category || <span className="text-muted">—</span> },
            { key: 'entity', label: 'Entity', render: (t) => <EntityChip id={t.entity_id} /> },
            {
              key: 'status',
              label: 'In FreeAgent',
              render: (t) => (Number(t.unexplained_amount) ? (
                <a href={t.subdomain ? `https://${t.subdomain}.freeagent.com/bank_accounts` : 'https://login.freeagent.com'} target="_blank" rel="noreferrer"><Tag tone="warning">To explain ↗</Tag></a>
              ) : <Tag tone="success">Explained</Tag>),
            },
            { key: 'amount', label: 'Amount', align: 'right', render: (t) => <span className={cx('tabular-nums', Number(t.amount) < 0 ? 'text-ink' : 'text-teal')}>{gbp2(t.amount)}</span> },
          ]}
        />
      )}
      <div className="flex flex-wrap justify-between gap-2 border-t border-line px-3 py-2 text-xs text-muted sm:px-4">
        <span>{rows.length} lines · in {gbp2(inSum)} · out {gbp2(outSum)}</span>
        <span>Showing {label}</span>
      </div>
    </Card>
  );
}

function Finance({ tab }) {
  const session = useSession();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const [overviewYear, setOverviewYear] = useState(taxYears()[0].value);
  const [hash, setHash] = useState(() => (typeof window !== 'undefined' ? window.location.hash : ''));
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const query = useMemo(() => hashQuery(), [hash]); // eslint-disable-line react-hooks/exhaustive-deps
  const filterFrom = /^\d{4}-\d{2}-\d{2}$/.test(query.from || '') ? query.from : null;
  const filterTo = /^\d{4}-\d{2}-\d{2}$/.test(query.to || '') ? query.to : null;
  const props = useLoad(() => api.get('/api/properties', { ...filter, sort: 'name' }), key);
  const single = session.entity && session.canWrite(session.entity.id);
  const propertyField = {
    key: 'property_id',
    label: 'Property',
    type: 'select',
    options: [{ value: '', label: 'Not tied to one property' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))],
  };
  const propName = (id) => props.data?.find((p) => p.id === id)?.name ?? '—';
  const pickEntity = !session.entity && <Notice>Choose one entity in the switcher (top right) to add records here, or add them on a property's page.</Notice>;

  return (
    <>
      <PageHeader
        title="Finance"
        subtitle="Mirrored from FreeAgent"
        actions={(
          <div className="flex flex-wrap items-center gap-3">
            {tab === 'overview' && (
              <label className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <span>Tax year</span>
                <select
                  aria-label="Tax year"
                  value={overviewYear}
                  onChange={(e) => setOverviewYear(e.target.value)}
                  className="h-8 rounded-md border border-line bg-white px-2.5 text-sm font-medium text-ink focus:border-teal focus:outline-none"
                >
                  {taxYears().map((y) => (
                    <option key={y.value} value={y.value}>{y.label}</option>
                  ))}
                </select>
              </label>
            )}
            {session.isOwner && <a href="#/growth" className="text-sm text-teal hover:underline">Model a purchase →</a>}
          </div>
        )}
      />
      <div className="mb-4 flex items-center border-b border-line">
        <nav className="no-scrollbar -mb-px flex min-w-0 flex-1 gap-0.5 overflow-x-auto" aria-label="Sections">
          {MAIN_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => navigate(`/finance/${t.id}`)}
              aria-current={tab === t.id ? 'page' : undefined}
              className={cx(
                'whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition',
                tab === t.id ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink',
              )}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <OtherReportsDropdown activeTab={tab} onSelect={(t) => navigate(`/finance/${t}`)} />
      </div>

      {tab === 'overview' && <FinanceOverview filter={filter} year={overviewYear} />}
      {tab === 'transactions' && (
        filterFrom && filterTo
          ? <MonthBankTransactions filter={filter} from={filterFrom} to={filterTo} onClear={() => navigate('/finance/transactions')} />
          : <Transactions filter={filter} />
      )}
      {tab === 'statements' && <StatementsList />}
      {tab === 'invoices' && <InvoicesPanel key={filter.entity_id || 'all'} entityId={filter.entity_id || null} />}
      {tab === 'bank' && (
        <div className="space-y-4">
          {filterFrom && filterTo && (
            <MonthBankTransactions filter={filter} from={filterFrom} to={filterTo} onClear={() => navigate('/finance/bank')} />
          )}
          <BankReconciliation />
        </div>
      )}
      {tab === 'pnl' && <ProfitAndLoss filter={filter} />}
      {tab === 'balance-sheet' && <BalanceSheet filter={filter} />}
      {tab === 'cashflow' && <Cashflow filter={filter} />}
      {tab === 'networth' && <NetWorth filter={filter} />}
      {tab === 'capital' && <CapitalPlanner filter={filter} />}
      {tab === 'agents' && <LettingAgentsByCompany properties={props.data || []} />}
      {tab === 'goals' && <Goals />}
      {tab === 'incorporation' && <Incorporation />}
      {tab === 'loans' && <LoansAndGuarantees filter={filter} properties={props.data || []} propName={propName} />}
      {tab === 'insurance' && (
        <div className="space-y-3">
          {pickEntity}
          <RecordSection key={key} title="Insurance" path="insurance" query={{ ...filter, sort: 'renews_on' }} fields={[propertyField, ...INSURANCE_FIELDS]}
            defaults={session.entity ? { entity_id: session.entity.id } : {}} customType="insurance" canWrite={!!single} addLabel="Add policy" showCustom
            columns={[
              { key: 'insurer', label: 'Insurer' },
              { key: 'property_id', label: 'Property', render: (x) => propName(x.property_id) },
              { key: 'entity_id', label: 'Entity', render: (x) => <EntityChip id={x.entity_id} /> },
              { key: 'renews_on', label: 'Renews', render: (x) => (x.renews_on ? <Tag tone={dueTone(x.renews_on, 45)}>{dayMonth(x.renews_on)}</Tag> : '—') },
              { key: 'premium', label: 'Premium', align: 'right', render: (x) => money(x.premium) },
              { key: 'sum_insured', label: 'Sum insured', align: 'right', render: (x) => money(x.sum_insured) },
            ]} />
        </div>
      )}
    </>
  );
}

/** F-43 + F-58: Overview with compact header year selector and Vacancy report. */
function FinanceOverview({ filter, year }) {
  const books = useBooks(filter, year);
  const loans = useLoad(() => api.get('/api/loans', filter), `loans-${JSON.stringify(filter)}`);
  const vacancies = useLoad(() => api.get('/api/reports/vacancies', { ...filter, tax_year: year }), `vacancies-${JSON.stringify(filter)}-${year}`);

  if (books.loading) return <Loading />;
  if (books.error) return <ErrorNotice error={books.error} onRetry={books.reload} />;

  const b = books.data;
  const debt = (loans.data || []).reduce((t, l) => t + (Number(l.balance) || 0), 0);
  const cash = b.bank.reduce((t, a) => t + (a.current_balance || 0), 0);

  return (
    <div className="space-y-3 sm:space-y-4">
      <SyncBar books={b} onSynced={() => { books.reload(); vacancies.reload(); }} />
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <KpiTile label={`Money in ${b.label}`} value={gbp(b.totals.income)} />
        <KpiTile label="Costs" value={gbp(b.totals.costs)} />
        <KpiTile label="Profit" value={gbp(b.totals.net)} tone={b.totals.net < 0 ? 'danger' : 'neutral'} hint="Before tax, revenue only" />
        <KpiTile label="Cash in bank" value={b.bank.length ? gbp(cash) : '—'} hint={debt ? `Borrowing ${gbp(debt)}` : `${b.bank.length} account${b.bank.length === 1 ? '' : 's'}`} />
      </div>
      {b.unexplained.count > 0 && (
        <Notice tone="warning">{b.unexplained.count} bank line{b.unexplained.count === 1 ? '' : 's'} ({gbp2(b.unexplained.total)}) not yet explained in FreeAgent, so not in these figures. Explain them in FreeAgent, then Fetch now.</Notice>
      )}
      <Card title="Money in and out by month" subtitle={`${b.label} tax year · Click any month to view transactions`}>
        <ClickableMonthsChart
          months={b.months}
          onSelectMonth={(ym) => {
            const range = monthRange(ym);
            if (range) navigate(`/finance/bank?from=${range.from}&to=${range.to}`);
          }}
        />
      </Card>
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-3">
        <Card padded={false} className="lg:col-span-2">
          <TableHeader title="Profit by property" subtitle="Link FreeAgent properties in Settings › FreeAgent" />
          <PropertyTable rows={b.properties} />
        </Card>
        <Card title="Biggest costs" subtitle="By FreeAgent category"><CategoryList rows={b.categories} /></Card>
      </div>
      <VacancyReportCard state={vacancies} label={b.label} />
    </div>
  );
}

function VacancyReportCard({ state, label }) {
  const v = state.data;
  const occTone = (rate) => {
    if (rate == null) return 'neutral';
    if (rate >= 95) return 'success';
    if (rate >= 80) return 'warning';
    return 'danger';
  };
  return (
    <Card padded={false}>
      <TableHeader
        title="Vacancy report"
        subtitle={v?.evaluatedTo
          ? `Gaps in rental income vs expected rent · ${label} (evaluated to ${dayMonth(v.evaluatedTo)})`
          : `Gaps in rental income vs expected rent · ${label}`}
        actions={v && (
          <div className="flex flex-wrap items-center gap-1.5">
            {v.totals.occupancyRate != null && (
              <Tag tone={occTone(v.totals.occupancyRate)}>Occupancy {v.totals.occupancyRate}%</Tag>
            )}
            <Tag tone={v.totals.voidMonths > 0 ? 'warning' : 'success'}>
              {v.totals.voidMonths} void month{v.totals.voidMonths === 1 ? '' : 's'}
            </Tag>
            {v.totals.estimatedLostRent > 0 && (
              <Tag tone="danger">Est. lost rent {gbp0(v.totals.estimatedLostRent)}</Tag>
            )}
          </div>
        )}
      />
      <div className="px-3 sm:px-4">
        <ErrorNotice error={state.error} onRetry={state.reload} />
      </div>
      {state.loading && !v ? <Loading /> : v && (
        <Table
          rows={v.properties}
          rowKey={(r) => r.property_id}
          empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No properties to evaluate in this period.</p>}
          columns={[
            {
              key: 'name',
              label: 'Property',
              render: (r) => (
                <div>
                  <a className="font-medium hover:underline" href={`#/property/${r.property_id}/tenancy`}>{r.name}</a>
                  {r.note && <div className="text-xs text-muted">{r.note}</div>}
                </div>
              ),
            },
            {
              key: 'entity_name',
              label: 'Entity',
              render: (r) => <span className="inline-flex items-center gap-1.5 text-xs"><EntityDot entity={{ color: r.entity_color }} />{r.entity_name}</span>,
            },
            {
              key: 'expectedMonthlyRent',
              label: 'Expected / mo',
              align: 'right',
              render: (r) => (
                <div>
                  <div>{gbp0(r.expectedMonthlyRent)}</div>
                  {r.rentSource && <div className="text-[11px] text-muted">{r.rentSource === 'tenancy' ? 'tenancy' : 'books avg'}</div>}
                </div>
              ),
            },
            {
              key: 'activeMonths',
              label: 'Active mo',
              align: 'right',
              render: (r) => r.activeMonths,
            },
            {
              key: 'voidMonths',
              label: 'Void months',
              wrap: true,
              render: (r) => (
                r.voidMonths === 0
                  ? <span className="text-muted">0</span>
                  : (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-medium text-amber-800">{r.voidMonths}</span>
                      {r.voidMonthLabels.slice(0, 6).map((ym) => (
                        <Tag key={ym} tone="warning">{monYear(ym)}</Tag>
                      ))}
                      {r.voidMonthLabels.length > 6 && <span className="text-xs text-muted">+{r.voidMonthLabels.length - 6} more</span>}
                    </div>
                  )
              ),
            },
            {
              key: 'occupancyRate',
              label: 'Occupancy',
              align: 'right',
              render: (r) => (r.occupancyRate == null ? '—' : <Tag tone={occTone(r.occupancyRate)}>{r.occupancyRate}%</Tag>),
            },
            {
              key: 'estimatedLostRent',
              label: 'Est. lost rent',
              align: 'right',
              render: (r) => (
                <span className={r.estimatedLostRent > 0 ? 'font-medium text-rose-700' : 'text-muted'}>
                  {r.estimatedLostRent == null ? '—' : gbp0(r.estimatedLostRent)}
                </span>
              ),
            },
            {
              key: 'rentCollected',
              label: 'Collected',
              align: 'right',
              render: (r) => gbp0(r.rentCollected),
            },
          ]}
        />
      )}
    </Card>
  );
}

/** F-52: Balance sheet for the fiscal year with Full year / Split by quarter / Split by month toggle. */
function BalanceSheet({ filter }) {
  const currentStart = () => {
    const t = todayIso();
    return t.slice(5) >= '04-06' ? Number(t.slice(0, 4)) : Number(t.slice(0, 4)) - 1;
  };
  const [year, setYear] = useState(currentStart());
  const [granularity, setGranularity] = useState('full');
  const years = [currentStart(), currentStart() - 1, currentStart() - 2, currentStart() - 3];
  const query = { ...filter, tax_year: year, granularity };
  const bs = useLoad(() => api.get('/api/reports/balance-sheet', query), JSON.stringify(query));

  if (bs.loading && !bs.data) return <Loading />;
  if (bs.error) return <ErrorNotice error={bs.error} onRetry={bs.reload} />;
  const r = bs.data;
  const activePeriods = r.periods.filter((p) => !p.isFuture && p.assets);
  const latest = activePeriods.at(-1) || r.periods[0];
  const totalAssets = latest?.assets?.total ?? 0;
  const totalLiabilities = latest?.liabilities?.total ?? 0;
  const netEquity = latest?.equity?.net ?? 0;
  const propVal = latest?.assets?.propertyValue ?? 0;
  const ltv = propVal > 0 ? Math.round((totalLiabilities / propVal) * 1000) / 10 : null;

  const chartData = activePeriods.map((p) => ({
    label: p.label,
    assets: p.assets.total,
    liabilities: p.liabilities.total,
    equity: p.equity.net,
  }));

  const cellVal = (p, getter) => (p.isFuture || !p.assets ? <span className="text-muted">—</span> : gbp0(getter(p)));

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Fiscal year">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              aria-pressed={y === year}
              onClick={() => setYear(y)}
              className={cx(
                'rounded-full border px-3 py-1 text-sm',
                y === year ? 'border-ink bg-ink text-white' : 'border-line bg-white text-muted hover:text-ink',
              )}
            >
              {`${y}/${String(y + 1).slice(2)}`}
            </button>
          ))}
        </div>
        <Segmented
          label="Display period split"
          value={granularity}
          onChange={setGranularity}
          options={[
            { value: 'full', label: 'Full year' },
            { value: 'quarter', label: 'Split by quarter' },
            { value: 'month', label: 'Split by month' },
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        <Stat dark label="Net equity" value={gbp0(netEquity)} hint={`As at ${dayMonth(r.asAt)}`} />
        <Stat label="Total assets" value={gbp0(totalAssets)} hint={`Property ${gbp0(propVal)} · Cash ${gbp0(latest?.assets?.cash ?? 0)}`} />
        <Stat label="Total liabilities" value={gbp0(totalLiabilities)} hint="Mortgages and loans" />
        <Stat label="Portfolio LTV" value={ltv != null ? `${ltv}%` : '—'} hint={ltv != null && ltv > 75 ? 'High gearing (>75%)' : 'Liabilities ÷ property value'} />
      </div>

      {r.missingCash.length > 0 && (
        <Notice tone="warning">Cash balances are unknown for {r.missingCash.join(', ')} — treated as £0 until bank balances or opening cash are set.</Notice>
      )}
      {r.unvalued.length > 0 && (
        <Notice tone="warning">No valuation or purchase price recorded for {r.unvalued.join(', ')}.</Notice>
      )}

      {granularity !== 'full' && chartData.length > 1 && (
        <Card title="Balance sheet trajectory" subtitle={`${r.taxYear} · ${granularity === 'quarter' ? 'by quarter' : 'by month'}`}>
          <div className="h-52 sm:h-64" role="img" aria-label="Assets, liabilities and net equity over the fiscal year">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} barGap={2} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#E7E5DD" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5B6660' }} axisLine={{ stroke: '#E7E5DD' }} tickLine={false} />
                <YAxis tickFormatter={(v) => gbp0(v)} tick={{ fontSize: 11, fill: '#5B6660' }} axisLine={false} tickLine={false} width={76} />
                <Tooltip formatter={(v, n) => [gbp0(v), n]} contentStyle={{ borderRadius: 8, borderColor: '#E7E5DD', fontSize: 12 }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="assets" name="Total assets" fill="#0B7A5E" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="liabilities" name="Total liabilities" fill="#C2410C" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="equity" name="Net equity" fill="#0F1A16" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      <Card padded={false}>
        <TableHeader
          title={`Balance sheet · ${r.taxYear}`}
          subtitle={granularity === 'full' ? `Position as at ${dayMonth(r.asAt)}` : 'Period-end snapshots (future periods shown as —)'}
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-paper/60 text-left text-[11px] font-semibold uppercase tracking-wide text-muted">
                <th className="sticky left-0 bg-paper/95 px-3 py-2 font-medium">Line item</th>
                {r.periods.map((p) => (
                  <th key={p.key} className="whitespace-nowrap px-3 py-2 text-right font-medium">
                    {p.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              <tr className="border-b border-line bg-paper/40 text-xs font-semibold uppercase tracking-wide text-muted">
                <td className="sticky left-0 bg-paper/95 px-3 py-1.5" colSpan={r.periods.length + 1}>Assets</td>
              </tr>
              <tr className="border-b border-line">
                <td className="sticky left-0 bg-white px-3 py-2">Property assets (valuation / purchase price)</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-2 text-right">{cellVal(p, (x) => x.assets.propertyValue)}</td>)}
              </tr>
              <tr className="border-b border-line text-xs text-muted">
                <td className="sticky left-0 bg-white px-3 py-1.5 pl-6">Memo: cost basis + capital spend</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-1.5 text-right">{cellVal(p, (x) => x.assets.propertyCost)}</td>)}
              </tr>
              <tr className="border-b border-line">
                <td className="sticky left-0 bg-white px-3 py-2">Cash at bank</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-2 text-right">{cellVal(p, (x) => x.assets.cash)}</td>)}
              </tr>
              <tr className="border-b border-line bg-paper/30 font-semibold">
                <td className="sticky left-0 bg-paper/95 px-3 py-2">Total assets</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-2 text-right">{cellVal(p, (x) => x.assets.total)}</td>)}
              </tr>

              <tr className="border-b border-line bg-paper/40 text-xs font-semibold uppercase tracking-wide text-muted">
                <td className="sticky left-0 bg-paper/95 px-3 py-1.5" colSpan={r.periods.length + 1}>Liabilities</td>
              </tr>
              <tr className="border-b border-line">
                <td className="sticky left-0 bg-white px-3 py-2">Mortgages & property loans</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-2 text-right">{cellVal(p, (x) => x.liabilities.mortgages)}</td>)}
              </tr>
              <tr className="border-b border-line">
                <td className="sticky left-0 bg-white px-3 py-2">Other loans</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-2 text-right">{cellVal(p, (x) => x.liabilities.otherLoans)}</td>)}
              </tr>
              <tr className="border-b border-line bg-paper/30 font-semibold">
                <td className="sticky left-0 bg-paper/95 px-3 py-2">Total liabilities</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-2 text-right">{cellVal(p, (x) => x.liabilities.total)}</td>)}
              </tr>

              <tr className="border-b border-line bg-teal-soft/50 font-semibold text-ink">
                <td className="sticky left-0 bg-teal-soft px-3 py-2.5">Net equity (Assets − Liabilities)</td>
                {r.periods.map((p) => (
                  <td key={p.key} className={cx('whitespace-nowrap px-3 py-2.5 text-right', !p.isFuture && p.equity?.net < 0 && 'text-rose-700')}>
                    {cellVal(p, (x) => x.equity.net)}
                  </td>
                ))}
              </tr>
              <tr className="text-xs text-muted">
                <td className="sticky left-0 bg-white px-3 py-1.5 pl-6">Memo: unrealised revaluation over cost</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap px-3 py-1.5 text-right">{cellVal(p, (x) => x.equity.revaluation)}</td>)}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {r.entities.length > 0 && (
        <Card padded={false}>
          <TableHeader title="By entity" subtitle={`Snapshot as at ${dayMonth(r.asAt)}`} />
          <Table
            rows={r.entities}
            rowKey={(e) => e.entity_id}
            columns={[
              { key: 'name', label: 'Entity', render: (e) => <span className="flex items-center gap-2"><EntityDot entity={e} />{e.name}</span> },
              { key: 'prop', label: 'Property value', align: 'right', render: (e) => gbp0(e.periods.filter((p) => !p.isFuture && p.assets).at(-1)?.assets.propertyValue) },
              { key: 'cash', label: 'Cash', align: 'right', render: (e) => e.cashKnown ? gbp0(e.periods.filter((p) => !p.isFuture && p.assets).at(-1)?.assets.cash) : 'Unknown' },
              { key: 'assets', label: 'Total assets', align: 'right', render: (e) => gbp0(e.periods.filter((p) => !p.isFuture && p.assets).at(-1)?.assets.total) },
              { key: 'liab', label: 'Liabilities', align: 'right', render: (e) => gbp0(e.periods.filter((p) => !p.isFuture && p.liabilities).at(-1)?.liabilities.total) },
              { key: 'eq', label: 'Net equity', align: 'right', render: (e) => <strong>{gbp0(e.periods.filter((p) => !p.isFuture && p.equity).at(-1)?.equity.net)}</strong> },
            ]}
          />
        </Card>
      )}

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Card padded={false}>
          <TableHeader title="Property assets" subtitle={`Owned as at ${dayMonth(r.asAt)}`} />
          <Table
            rows={r.entities.flatMap((e) => e.properties.map((p) => ({ ...p, entity: e })))}
            rowKey={(p) => p.property_id}
            empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No properties.</p>}
            columns={[
              { key: 'name', label: 'Property', render: (p) => <a className="flex items-center gap-2 hover:underline" href={`#/property/${p.property_id}/value`}><EntityDot entity={p.entity} />{p.name}</a> },
              { key: 'value', label: 'Valuation', align: 'right', render: (p) => <div>{gbp0(p.value)}<div className="text-[11px] text-muted">{p.valueSource || '—'}</div></div> },
              { key: 'cost', label: 'Cost basis', align: 'right', render: (p) => gbp0(p.cost) },
              { key: 'debt', label: 'Mortgage', align: 'right', render: (p) => gbp0(p.debt) },
              { key: 'equity', label: 'Equity', align: 'right', render: (p) => <strong>{gbp0(p.equity)}</strong> },
            ]}
          />
        </Card>
        <Card padded={false}>
          <TableHeader title="Loans & liabilities" subtitle={`Active balances as at ${dayMonth(r.asAt)}`} />
          <Table
            rows={r.entities.flatMap((e) => e.loans.map((l) => ({ ...l, entity: e })))}
            rowKey={(l) => l.id}
            empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No active loans recorded.</p>}
            columns={[
              { key: 'lender', label: 'Lender', render: (l) => <div><div className="font-medium">{l.lender}</div><div className="text-xs text-muted">{l.property_name || l.entity.name}</div></div> },
              { key: 'type', label: 'Repayment', render: (l) => l.repayment_type === 'repayment' ? 'Repayment' : 'Interest only' },
              { key: 'rate', label: 'Rate', align: 'right', render: (l) => (l.rate != null ? `${l.rate}%` : '—') },
              { key: 'balance', label: 'Balance', align: 'right', render: (l) => <strong>{gbp0(l.balance)}</strong> },
            ]}
          />
        </Card>
      </div>
      <p className="text-xs text-muted">Historical cash reverses FreeAgent bank transactions (or ledger movements) from today's balance; loan balances reflect current recorded balances.</p>
    </div>
  );
}

/** F-48 + F-49: Loans table (with direct Edit modal + Add) merged with Personal Guarantees summary & exposure. */
function LoansAndGuarantees({ filter, properties, propName }) {
  const session = useSession();
  const key = JSON.stringify(filter);
  const loans = useLoad(() => api.get('/api/loans', { ...filter, sort: 'fixed_until' }), `loans-tab-${key}`);
  const people = useLoad(() => api.get('/api/people'), 'people-list');
  const [editing, setEditing] = useState(null);

  const writableEntities = session.entities.filter((e) => session.canWrite(e.id));
  const canAdd = session.entity ? session.canWrite(session.entity.id) : writableEntities.length > 0;

  if (loans.loading) return <Loading />;
  if (loans.error) return <ErrorNotice error={loans.error} onRetry={loans.reload} />;

  const peopleById = new Map((people.data || []).map((p) => [p.id, p.name]));
  const guarantorName = (who) => peopleById.get(who) || who;

  const allLoans = loans.data || [];
  const totalDebt = allLoans.reduce((s, l) => s + (Number(l.balance) || 0), 0);

  // Personal guarantees summary across scoped loans
  const guaranteed = allLoans.filter((l) => l.personal_guarantee_by?.length);
  const byPerson = {};
  for (const l of guaranteed) {
    for (const raw of l.personal_guarantee_by) {
      const who = guarantorName(raw);
      byPerson[who] ||= { name: who, total: 0, loans: [] };
      byPerson[who].total += Number(l.balance) || 0;
      byPerson[who].loans.push(l);
    }
  }
  const guaranteeStats = Object.values(byPerson).sort((a, b) => b.total - a.total);

  const modalEntityId = editing?.entity_id || session.entity?.id || writableEntities[0]?.id || '';
  const modalFields = (record) => {
    const targetEntityId = record?.entity_id || session.entity?.id;
    const propOptions = [
      { value: '', label: 'Not tied to one property' },
      ...properties
        .filter((p) => !targetEntityId || p.entity_id === targetEntityId)
        .map((p) => ({ value: p.id, label: p.name })),
    ];
    const entityField = !record?.id && !session.entity && writableEntities.length > 1
      ? [{
          key: 'entity_id',
          label: 'Entity',
          type: 'select',
          required: true,
          options: writableEntities.map((e) => ({ value: e.id, label: e.name })),
        }]
      : [];
    return [
      ...entityField,
      { key: 'property_id', label: 'Property', type: 'select', options: propOptions },
      ...LOAN_FIELDS,
    ];
  };

  const done = () => {
    setEditing(null);
    loans.reload();
  };

  return (
    <div className="space-y-4">
      {!session.entity && writableEntities.length > 0 && (
        <Notice>Showing loans across all entities. Click Edit on any loan to update balances, rates, fixed dates, or guarantors.</Notice>
      )}
      <Card padded={false}>
        <TableHeader
          title="Loans"
          subtitle={`${allLoans.length} loan${allLoans.length === 1 ? '' : 's'} · total borrowing ${money(totalDebt)}`}
          actions={canAdd && <Button variant="primary" onClick={() => setEditing({})}>Add loan</Button>}
        />
        <Table
          rows={allLoans}
          onRowClick={(l) => session.canWrite(l.entity_id) && setEditing(l)}
          empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No loans recorded yet.</p>}
          columns={[
            {
              key: 'lender',
              label: 'Lender',
              render: (l) => (
                <div>
                  <div className="font-medium">{l.lender}</div>
                  {l.product && <div className="text-xs text-muted">{l.product}</div>}
                </div>
              ),
            },
            { key: 'property_id', label: 'Property', render: (l) => propName(l.property_id) },
            { key: 'entity_id', label: 'Entity', render: (l) => <EntityChip id={l.entity_id} /> },
            { key: 'balance', label: 'Balance', align: 'right', render: (l) => money(l.balance) },
            {
              key: 'rate',
              label: 'Rate',
              align: 'right',
              render: (l) => (
                <div>
                  <div>{l.rate != null ? `${l.rate}%` : '—'}</div>
                  {(l.rate_type || l.revert_rate != null) && (
                    <div className="text-[11px] text-muted">
                      {[l.rate_type, l.revert_rate != null ? `→ ${l.revert_rate}%` : null].filter(Boolean).join(' ')}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'repayment_type',
              label: 'Repayment',
              render: (l) => (
                <div>
                  <div>{l.repayment_type === 'repayment' ? 'Repayment' : 'Interest only'}</div>
                  {l.monthly_payment != null && <div className="text-[11px] text-muted">{money(l.monthly_payment)}/mo</div>}
                </div>
              ),
            },
            {
              key: 'fixed_until',
              label: 'Fixed until',
              render: (l) => (l.fixed_until ? <Tag tone={dueTone(l.fixed_until, 183)}>{dayMonth(l.fixed_until)}</Tag> : '—'),
            },
            {
              key: 'term_end',
              label: 'Term ends',
              render: (l) => (l.term_end ? dayMonth(l.term_end) : '—'),
            },
            {
              key: 'actions',
              label: '',
              align: 'right',
              render: (l) => session.canWrite(l.entity_id) && (
                <Button
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditing(l);
                  }}
                >
                  Edit
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <div className="space-y-3 pt-1">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold text-ink">Personal guarantees</h2>
            <p className="text-xs text-muted">Exposure per person across all guaranteed loans. Edit a loan above to update guarantors.</p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          {guaranteeStats.map((p) => (
            <Stat
              key={p.name}
              label={p.name}
              value={money(p.total)}
              hint={`${p.loans.length} loan${p.loans.length === 1 ? '' : 's'} guaranteed`}
            />
          ))}
          {!guaranteeStats.length && <Stat label="Personal guarantees" value="None" hint="No loan has a guarantor recorded" />}
        </div>
        <Card padded={false}>
          <TableHeader title="Guaranteed loans" subtitle="Each guarantor can owe the whole balance" />
          <Table
            rows={guaranteed}
            empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No guarantees recorded.</p>}
            columns={[
              { key: 'lender', label: 'Lender', render: (l) => <div><div className="font-medium">{l.lender}</div><div className="text-xs text-muted">{l.product}</div></div> },
              { key: 'property_id', label: 'Property', render: (l) => propName(l.property_id) },
              { key: 'entity_id', label: 'Borrower', render: (l) => <EntityChip id={l.entity_id} /> },
              { key: 'by', label: 'Guaranteed by', render: (l) => l.personal_guarantee_by.map(guarantorName).join(', ') },
              { key: 'balance', label: 'Balance', align: 'right', render: (l) => money(l.balance) },
              { key: 'term_end', label: 'Term ends', render: (l) => dayMonth(l.term_end) },
              {
                key: 'actions',
                label: '',
                align: 'right',
                render: (l) => session.canWrite(l.entity_id) && (
                  <Button size="sm" onClick={() => setEditing(l)}>Edit</Button>
                ),
              },
            ]}
          />
        </Card>
      </div>

      {editing && (
        <RecordModal
          title={editing.id ? `Edit loan · ${editing.lender}` : 'Add loan'}
          path="loans"
          record={editing.id ? editing : null}
          fields={modalFields(editing)}
          defaults={{ entity_id: modalEntityId }}
          customType="loan"
          onClose={() => setEditing(null)}
          onSaved={done}
          onDelete={done}
        />
      )}
    </div>
  );
}

const FREE_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk',
  'live.com', 'live.co.uk', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'btinternet.com', 'aol.com',
]);

function domainOf(str) {
  if (!str) return '';
  const s = String(str).trim().toLowerCase();
  if (s.includes('@')) {
    const d = s.split(/[,;\s]+/)[0].split('@')[1] || '';
    return FREE_MAIL.has(d) ? '' : d.replace(/^www\./, '');
  }
  try {
    const host = new URL(s.startsWith('http') ? s : `https://${s}`).hostname.toLowerCase().replace(/^www\./, '');
    return FREE_MAIL.has(host) ? '' : host;
  } catch {
    return '';
  }
}

/** F-50: Letting agents grouped by company, listing connected contacts and their managed properties. */
function LettingAgentsByCompany({ properties }) {
  const session = useSession();
  const companiesRes = useLoad(() => api.get('/api/companies', { limit: 1000 }), 'companies-list');
  const contactsRes = useLoad(() => api.get('/api/contacts', { limit: 5000 }), 'contacts-all');
  const scorecardRes = useLoad(
    () => (session.isOwner ? api.get('/api/reports/agent-scorecard', { months: 12 }) : Promise.resolve(null)),
    `agent-scorecard-${session.isOwner}`,
  );

  const groups = useMemo(() => {
    const companies = companiesRes.data || [];
    const contacts = contactsRes.data || [];
    const scorecardAgents = scorecardRes.data?.agents || [];

    const scoreByContact = new Map(scorecardAgents.map((a) => [a.contact_id, a]));
    const assignedIds = new Set(properties.map((p) => p.letting_agent_id).filter(Boolean));
    const contactById = new Map(contacts.map((c) => [c.id, c]));

    // Include contacts who are Letting agents, assigned to a property, or present in the scorecard.
    const agentContacts = [];
    const seenContacts = new Set();
    for (const c of contacts) {
      if (c.kind === 'Letting agent' || assignedIds.has(c.id) || scoreByContact.has(c.id)) {
        agentContacts.push(c);
        seenContacts.add(c.id);
      }
    }
    for (const sc of scorecardAgents) {
      if (!seenContacts.has(sc.contact_id)) {
        const c = contactById.get(sc.contact_id) || { id: sc.contact_id, name: sc.name, company: sc.company, kind: 'Letting agent' };
        agentContacts.push(c);
        seenContacts.add(c.id);
      }
    }

    const companyById = new Map(companies.map((co) => [co.id, co]));
    const companyByName = new Map(companies.map((co) => [co.name.trim().toLowerCase(), co]));
    const companyByDomain = new Map();
    for (const co of companies) {
      const d1 = domainOf(co.website);
      const d2 = domainOf(co.email);
      if (d1) companyByDomain.set(d1, co);
      if (d2) companyByDomain.set(d2, co);
    }

    // Also group contacts sharing a non-free email domain if no formal company record matches
    const contactGroupByDomain = new Map();
    const bucketMap = new Map();
    const ensureBucket = (key, meta) => {
      if (!bucketMap.has(key)) bucketMap.set(key, { key, ...meta, contacts: [] });
      return bucketMap.get(key);
    };

    // Seed explicit letting-agent companies from /api/companies
    for (const co of companies) {
      const isLetting = /letting/i.test(co.kind || '') || (co.tags || []).some((t) => /letting/i.test(t));
      if (isLetting) {
        ensureBucket(`co:${co.id}`, {
          name: co.name,
          company: co,
          domain: domainOf(co.website) || domainOf(co.email) || '',
        });
      }
    }

    for (const c of agentContacts) {
      const dom = domainOf(c.email);
      let co = (c.company_id && companyById.get(c.company_id))
        || (c.company && companyByName.get(c.company.trim().toLowerCase()))
        || (dom && companyByDomain.get(dom))
        || null;

      let key;
      let name;
      if (co) {
        key = `co:${co.id}`;
        name = co.name;
      } else if (c.company?.trim()) {
        key = `name:${c.company.trim().toLowerCase()}`;
        name = c.company.trim();
        if (dom && !contactGroupByDomain.has(dom)) contactGroupByDomain.set(dom, { key, name });
      } else if (dom && contactGroupByDomain.has(dom)) {
        const hit = contactGroupByDomain.get(dom);
        key = hit.key;
        name = hit.name;
      } else if (dom) {
        key = `dom:${dom}`;
        name = dom;
        contactGroupByDomain.set(dom, { key, name });
      } else {
        key = 'ungrouped';
        name = 'Independent / no company';
      }

      const bucket = ensureBucket(key, { name, company: co, domain: dom || '' });
      bucket.contacts.push({
        ...c,
        managedProperties: properties.filter((p) => p.letting_agent_id === c.id),
        scorecard: scoreByContact.get(c.id) || null,
      });
    }

    // Sort companies: named companies first (alphabetically), ungrouped last.
    return [...bucketMap.values()]
      .filter((g) => g.contacts.length > 0 || g.company)
      .map((g) => {
        const allPropIds = new Set(g.contacts.flatMap((c) => c.managedProperties.map((p) => p.id)));
        const scores = g.contacts.map((c) => c.scorecard?.score).filter((s) => s != null);
        const avgScore = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
        return {
          ...g,
          propertyCount: allPropIds.size,
          avgScore,
          contacts: g.contacts.sort((a, b) => a.name.localeCompare(b.name)),
        };
      })
      .sort((a, b) => {
        if (a.key === 'ungrouped') return 1;
        if (b.key === 'ungrouped') return -1;
        return a.name.localeCompare(b.name);
      });
  }, [companiesRes.data, contactsRes.data, scorecardRes.data, properties]);

  if (companiesRes.loading || contactsRes.loading) return <Loading />;
  if (companiesRes.error || contactsRes.error) {
    return <ErrorNotice error={companiesRes.error || contactsRes.error} onRetry={() => { companiesRes.reload(); contactsRes.reload(); }} />;
  }

  if (!groups.length) {
    return (
      <Notice>
        No letting agents yet. Add letting agent companies or contacts in <a className="underline" href="#/contacts">Contacts</a> and assign them on each property in Portfolio.
      </Notice>
    );
  }

  const pct = (n) => (n == null ? '—' : `${n}%`);
  const scoreBadgeClass = (s) => (s >= 80 ? 'bg-lime text-ink' : s >= 50 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800');

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Letting agents grouped by company, showing connected contacts, managed properties and 12-month statement performance.
      </p>
      {groups.map((g) => (
        <Card key={g.key}>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-bold text-ink">{g.name}</h2>
                {g.company?.kind && <Tag>{g.company.kind}</Tag>}
                <Tag tone="neutral">{g.contacts.length} contact{g.contacts.length === 1 ? '' : 's'}</Tag>
                <Tag tone={g.propertyCount ? 'accent' : 'neutral'}>{g.propertyCount} propert{g.propertyCount === 1 ? 'y' : 'ies'}</Tag>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                {g.company?.phone && <a href={`tel:${g.company.phone}`} className="hover:underline">{g.company.phone}</a>}
                {g.company?.email && <a href={`mailto:${g.company.email}`} className="text-teal hover:underline">{g.company.email}</a>}
                {g.company?.website && (
                  <a href={g.company.website.startsWith('http') ? g.company.website : `https://${g.company.website}`} target="_blank" rel="noreferrer" className="text-teal hover:underline">
                    {g.company.website}
                  </a>
                )}
                {!g.company && g.domain && <span>{g.domain}</span>}
                {g.company?.address && <span>{g.company.address}</span>}
              </div>
            </div>
            {g.avgScore != null && (
              <span
                className={cx('flex h-11 w-11 items-center justify-center rounded-full font-display text-base font-bold', scoreBadgeClass(g.avgScore))}
                title="Average scorecard out of 100"
              >
                {g.avgScore}
              </span>
            )}
          </div>

          <div className="divide-y divide-line">
            {g.contacts.length === 0 && (
              <p className="pt-3 text-sm text-muted">No letting agent contacts linked to this company yet.</p>
            )}
            {g.contacts.map((c) => {
              const sc = c.scorecard;
              return (
                <div key={c.id} className="py-3 first:pt-3 last:pb-0">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={`#/contact/${c.id}`} className="text-sm font-semibold text-teal hover:underline">{c.name}</a>
                        {c.kind && <span className="text-xs text-muted">{c.kind}</span>}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                        {c.email && <a href={`mailto:${c.email}`} className="hover:underline">{c.email}</a>}
                        {c.phone && <a href={`tel:${c.phone}`} className="hover:underline">{c.phone}</a>}
                      </div>
                    </div>
                    {sc && (
                      <span
                        className={cx('flex h-9 w-9 items-center justify-center rounded-full font-display text-sm font-bold', scoreBadgeClass(sc.score))}
                        title="Contact scorecard out of 100"
                      >
                        {sc.score}
                      </span>
                    )}
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="font-medium text-muted">Managed properties:</span>
                    {c.managedProperties.length > 0 ? (
                      c.managedProperties.map((p) => (
                        <a
                          key={p.id}
                          href={`#/property/${p.id}`}
                          className="inline-flex items-center rounded-md border border-line bg-paper px-2 py-0.5 font-medium text-ink hover:border-teal hover:text-teal"
                        >
                          {p.name}
                        </a>
                      ))
                    ) : sc?.properties?.length ? (
                      sc.properties.map((name) => <Tag key={name}>{name}</Tag>)
                    ) : (
                      <span className="text-muted">None assigned</span>
                    )}
                  </div>

                  {sc && (
                    <>
                      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg bg-paper/70 p-2.5 text-xs sm:grid-cols-4">
                        <div><dt className="text-muted">Rent collected</dt><dd className="tabular-nums font-medium">{gbp0(sc.rentCollected)} of {gbp0(sc.rentExpected)} ({pct(sc.collectionPercent)})</dd></div>
                        <div><dt className="text-muted">Fees</dt><dd className="tabular-nums font-medium">{gbp0(sc.fees)} · {pct(sc.feePercent)}{sc.agreedFeePercent ? ` (agreed ${sc.agreedFeePercent}%)` : ''}</dd></div>
                        <div><dt className="text-muted">Repairs</dt><dd className="tabular-nums font-medium">{gbp0(sc.repairs)} · {sc.repairCount} jobs{sc.overLimitRepairs ? `, ${sc.overLimitRepairs} over limit` : ''}</dd></div>
                        <div><dt className="text-muted">Certificates & statements</dt><dd className="font-medium">{sc.certificatesOverdue} overdue · {sc.statements} stmt{sc.statements === 1 ? '' : 's'}</dd></div>
                      </dl>
                      {sc.reasons?.length > 0 && (
                        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted">
                          {sc.reasons.map((x) => <li key={x}>{x}</li>)}
                        </ul>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      ))}
    </div>
  );
}
