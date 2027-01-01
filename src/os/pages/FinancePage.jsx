import FinanceVisual,{VisualSettings} from '../components/FinanceVisual.jsx';
import { PositionSummary, usePosition } from '../components/FinancePosition.jsx';
import OnToday, { ShowOnToday, useShowOnToday } from '../components/OnToday.jsx';
import ReportPart, { OnePart, PartLayout, ReportFrame, WholeOnly, useOnlyPart } from '../components/ReportPart.jsx';
import ReportEdit, { useReportFilter } from '../components/ReportEdit.jsx';
import { REPORTS, wholeReport } from '../../lib/todayCards.js';
import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { Picker, Button, Card, Notice, Tabs, Sections, Segmented, Stat, Tag, cx, Heading, DataTable, Chip, FigureRow, Answer, Modal, TextButton, Toggle } from '../../components/ui.jsx';
import { FINANCE_TABS, findSection } from '../../lib/pageSections.js';
import { groupAgencies, isLettingCompany } from '../../lib/agencies.js';
import { usePhone } from '../../lib/phone.js';
import { navigate, hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { EntityChip, EntityDot, ErrorNotice, Loading, PageHeader, RequireServer, SkeletonStats, SkeletonTable, Table, TableHeader } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { RecordModal, RecordSection } from '../records.jsx';
import { INSURANCE_FIELDS, LOAN_FIELDS, money } from '../fields.js';
import { dayMonth, dueTone, todayIso } from '../format.js';
import { DefaultDates, useFinancePeriod } from '../components/FinancePeriod.jsx';
import { gridStyle } from '../../lib/reportWidths.js';
import { CashflowReport, FreeAgentPnl, useReportWidths } from '../components/MoneyReports.jsx';
import { OVERVIEW_REPORTS, hiddenReports, toggleReport } from '../../lib/financeOverview.js';
import { Behind } from '../components/Behind.jsx';
import { CategoryList, MonthsChart, PropertyTable, SyncBar, Transactions, gbp, useBehindBooks, useBooks } from './Books.jsx';
import ReportMenu, { useReport } from '../components/ReportMenu.jsx';
import { CHART } from '../../lib/chartColours.js';

const named = (load, key) => lazy(() => load().then((m) => ({ default: m[key] })));
const AgentWatch = lazy(() => import('../components/AgentWatch.jsx'));
const StatementsList = named(() => import('./StatementsPage.jsx'), 'StatementsList');

const ProfitAndLoss = named(() => import('./ReportsPage.jsx'), 'ProfitAndLoss');
const Performance = lazy(() => import('./PerformancePage.jsx'));
const PortfolioReturns = named(() => import('./PerformancePage.jsx'), 'PortfolioReturns');
const Cashflow = named(() => import('./CashflowPage.jsx'), 'Cashflow');
const CapitalPlanner = named(() => import('./LendingPage.jsx'), 'CapitalPlanner');
const Goals = named(() => import('./PlanningPage.jsx'), 'Goals');
const Incorporation = named(() => import('./ReviewPage.jsx'), 'Incorporation');
const InvoicesPanel = named(() => import('./Invoices.jsx'), 'InvoicesPanel');
const UntiedLines = named(() => import('../components/UntiedLines.jsx'), 'UntiedLines');
const RentLedgerPanel = lazy(() => import('../components/RentLedgerPanel.jsx'));
const FinanceReports = lazy(() => import('./FinanceReports.jsx'));
const LoanScheduleModal = lazy(() => import('../components/LoanScheduleModal.jsx'));
const FinanceFallback = () => <div className="space-y-4"><SkeletonStats count={4} /><SkeletonTable rows={5} cols={4} /></div>;

const gbp2 = (n) => gbp(n, 2);
const gbp0 = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Math.round(Number(n))).toLocaleString('en-GB')}`);
const monYear = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export default function FinancePage({ tab }) {
  return (
    <RequireServer title="Finance">
      <Finance address={tab} />
    </RequireServer>
  );
}

function Finance({ address }) {
  const session = useSession();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const {period,picker,useDefault} = useFinancePeriod();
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
  const propName = (id) => props.data?.find((p) => p.id === id)?.name ?? '—';
  const writableEntities = session.entities.filter((e) => session.canWrite(e.id));
  const canAddPolicy = session.entity ? session.canWrite(session.entity.id) : writableEntities.length > 0;
  const pickEntity = !session.entity && !canAddPolicy && <Notice>Choose one owner at the bottom of the menu to add records here, or add them on a property's page.</Notice>;

  const { tab, section } = findSection(FINANCE_TABS, address);
  // One month of bank lines, from a bar on the Overview chart.
  const month = tab.id === 'transactions' && filterFrom && filterTo;
  const parts = {
    overview: () => <FinanceOverview key={key} properties={props.data||[]} filter={filter} period={period} picker={picker} onDefaultDates={useDefault} />,
    goals: () => <Goals />,
    transactions: () => <Transactions period={period} filter={filter} picker={picker} />,
    'rent-ledger': () => <RentLedgerPanel entityId={filter.entity_id || null} canWrite={session.isOwner || Boolean(session.entity && session.canWrite(session.entity.id))} />,

    loans: () => <LoansAndGuarantees filter={filter} properties={props.data || []} propName={propName} />,
    insurance: () => (
        <div className="space-y-3">
          {pickEntity}
          <RecordSection key={key} title="Insurance" path="insurance" query={{ ...filter, sort: 'renews_on' }}
            fields={(rec) => {
              const targetEntityId = rec?.entity_id || session.entity?.id || writableEntities[0]?.id;
              const entityField = !rec?.id && !session.entity && writableEntities.length > 1
                ? [{ key: 'entity_id', label: 'Entity', type: 'select', required: true, clears: 'property_id', options: writableEntities.map((e) => ({ value: e.id, label: e.name })) }]
                : [];
              const propField = {
                key: 'property_id',
                label: 'Property',
                type: 'select',
                optionsFor: (form) => [
                  { value: '', label: 'Not tied to one property' },
                  ...(props.data || []).filter((p) => p.entity_id === (form.entity_id || targetEntityId)).map((p) => ({ value: p.id, label: p.name })),
                ],
              };
              return [...entityField, propField, ...INSURANCE_FIELDS];
            }}
            defaults={session.entity ? { entity_id: session.entity.id } : writableEntities[0] ? { entity_id: writableEntities[0].id } : {}}
            customType="insurance" canWrite={canAddPolicy} canEditRow={(row) => session.canWrite(row.entity_id)} addLabel="Add policy" showCustom
            columns={[
              { key: 'insurer', label: 'Insurer' },
              { key: 'property_id', label: 'Property', render: (x) => propName(x.property_id) },
              { key: 'entity_id', label: 'Entity', render: (x) => <EntityChip id={x.entity_id} /> },
              { key: 'renews_on', label: 'Renews', render: (x) => (x.renews_on ? <Tag tone={dueTone(x.renews_on, 45)}>{dayMonth(x.renews_on)}</Tag> : '—') },
              { key: 'premium', label: 'Premium', align: 'right', render: (x) => money(x.premium) },
              { key: 'sum_insured', label: 'Sum insured', align: 'right', render: (x) => money(x.sum_insured) },
            ]} />
        </div>
    ),
    capital: () => <CapitalPlanner filter={filter} />,
    incorporation: () => <Incorporation />,
    statements: () => <StatementsList />,
    agents: () => <>{session.isOwner && <AgentWatch />}<LettingAgentsByCompany properties={props.data || []} /></>,
  };
  const headerInfo = ['transactions', 'reports', 'bank', 'statements'].includes(tab.id) ? 'Mirrored from FreeAgent' : undefined;
  return (
    <>
      {tab.id !== 'overview' && tab.id !== 'invoices' && <PageHeader title="Finance" info={headerInfo} />}
      <Suspense fallback={<FinanceFallback />}>
        {tab.id === 'reports' ? <FinanceReports reports={REPORT_PAGES} pages={tab.sections} active={section || tab.sections[0].id} period={period} picker={picker} />
          : tab.id === 'transactions' ? <Transactions key={address} period={period} filter={filter} picker={picker} review={address==='bank'} />
          : tab.id === 'suppliers' ? <>
            <Tabs label="Rent" tabs={tab.sections} active={section || (address==='suppliers'?'statements':'rent-ledger')} onChange={id=>navigate('/finance/'+id)}/>
            {parts[section || (address==='suppliers'?'statements':'rent-ledger')]()}
          </>
          : tab.id === 'borrowing' ? <>
            <Tabs label="Borrowing" tabs={tab.sections} active={section || 'loans'} onChange={(id) => navigate('/finance/' + id)} />
            {parts[section || 'loans']()}
          </>
          : tab.id === 'invoices' ? <InvoicesPanel key={filter.entity_id || 'all'} entityId={filter.entity_id || null} />
          : <Sections key={tab.id} name={`finance:${tab.id}`} sections={tab.sections} wanted={month ? null : section}>{(part) => <Suspense fallback={<FinanceFallback />}>{parts[part]()}</Suspense>}</Sections>}
      </Suspense>
    </>
  );
}

const useProjectCosts = (filter) => useLoad(() => api.get('/api/reports/project-costs', filter), `project-costs-${JSON.stringify(filter)}`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function FinanceFigures({ b, period, filter, show }) {
  const projects = useProjectCosts(filter).data?.totals;
  const loans = useLoad(() => api.get('/api/loans', filter), `loans-${JSON.stringify(filter)}`);
  const debt = (loans.data || []).reduce((t, l) => t + (Number(l.balance) || 0), 0);
  const cash = b.bank.some(a=>a.current_balance==null) ? null : b.bank.reduce((t,a)=>t+a.current_balance,0);
  const { income, costs, net } = b.totals;
  return (
    <>
      <Answer label={`Operating result · ${period.label}`} info="Before tax, revenue only" tone={net < 0 ? 'danger' : income || costs ? 'success' : 'neutral'} figure={gbp(net)}
        title={net < 0 ? 'Costs are more than the money in' : income > 0 ? `You keep ${Math.round((net / income) * 100)}p of every £1 that comes in` : 'Nothing booked yet'}
        figures={<>
          <Stat label="Money in" value={gbp(income)} onClick={() => show('income', { title: `Money in, ${period.label}` })} />
          <Stat label="Costs" value={gbp(costs)} onClick={() => show('costs', { title: `Costs, ${period.label}` })} />
          {b.bankMovement!=null && <Stat label="Net bank movement" value={gbp(b.bankMovement)} hint="Synced deposits less withdrawals, including unexplained lines" href="#/finance/transactions" />}
          <Stat label="Cash in bank" value={b.bank.length && cash!=null ? gbp(cash) : '—'} hint={b.bank.length ? `${b.bank.length} account${b.bank.length === 1 ? '' : 's'}` : 'No bank account yet'} />
          <Stat label="Borrowing" value={gbp(debt)} href="#/finance/loans" hint={`${(loans.data || []).length} loan${loans.data?.length === 1 ? '' : 's'}`} />
          <Stat label="Reserved by projects" value={projects ? gbp(projects.needed) : '—'} href="#/tasks"
            hint={projects && (projects.unpriced ? `${projects.unpriced} of ${plural(projects.count, 'project')} not priced` : plural(projects.count, 'open project'))} />
        </>} />
    </>
  );
}

/** One report drawn from the books, on the Overview and on Today. */
function BooksCard({ id, b, period, filter }) {
  const [show, behind] = useBehindBooks(b, filter);
  if (id === 'finance:figures') return <>{behind}<FinanceFigures {...{ b, period, filter, show }} /></>;
  if (id === 'finance:properties') {
    return (
      <Card padded={false}>
        <TableHeader title="Profit by property" subtitle={period.label} info="Link FreeAgent properties in Settings › Finance and FreeAgent" />
        <PropertyTable rows={b.properties} onPick={show} />
        {behind}
      </Card>
    );
  }
  if (id === 'finance:costs') return <Card title="Biggest costs" subtitle={period.label} info="By FreeAgent category"><CategoryList rows={b.categories} onPick={show} />{behind}</Card>;
  return (
    <Card title="Money in and out by month" subtitle={period.label}>
      <MonthsChart months={b.months} onPick={show} />
      {behind}
    </Card>
  );
}

const useVacancies = (filter, period, enabled=true) => useLoad(() => enabled ? api.get('/api/reports/vacancies', { ...filter, from: period.from, to: period.to }) : null, `vacancies-${enabled}-${JSON.stringify(filter)}-${period.key}`);

/** What each open project should cost, what it has cost and what it still needs. As things stand today, whatever period is picked. */
function ProjectCostsCard({ filter }) {
  const state = useProjectCosts(filter);
  const r = state.data;
  if (r && !r.projects) return null; // signed in without access to Work
  const amount = (key) => (p) => (p.unpriced ? '—' : gbp0(p[key]));
  return (
    <Card padded={false}>
      <TableHeader title="Estimated costs by project" subtitle="Open projects, as of today"
        info="Buying and holding are what is left to pay. Works is the budget, or the deal’s figure if that is higher. Still needed is the estimate less what is spent on works. It is separate from the reserve held back for each home."
        actions={r?.totals.count > 0 && <Tag tone="neutral">{gbp0(r.totals.needed)} still needed</Tag>} />
      <div className="px-3 sm:px-4"><ErrorNotice error={state.error} onRetry={state.reload} /></div>
      {state.loading && !r ? <Loading /> : r && (
        <Table rows={r.projects} empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No open projects.</p>}
          columns={[
            { key: 'name', label: 'Project', render: (p) => <a className="font-medium hover:underline" href={`#/project/${p.id}`}>{p.name}</a> },
            { key: 'entity_name', label: 'Entity', render: (p) => <span className="inline-flex items-center gap-1.5 text-xs"><EntityDot entity={{ color: p.entity_color }} />{p.entity_name}</span> },
            { key: 'buying', label: 'Buying', align: 'right', render: amount('buying') },
            { key: 'works', label: 'Works', align: 'right', render: amount('works') },
            { key: 'holding', label: 'Holding', align: 'right', render: amount('holding') },
            { key: 'estimate', label: 'Estimated cost', align: 'right', render: (p) => (p.unpriced ? <Tag tone="warning">No estimate</Tag> : <span className="font-medium">{gbp0(p.estimate)}</span>) },
            { key: 'spent', label: 'Spent', align: 'right', render: (p) => <>{gbp0(p.spent)}{p.over > 0 && <div className="text-2xs text-rose-700">{gbp0(p.over)} over</div>}</> },
            { key: 'needed', label: 'Still needed', align: 'right', render: (p) => <span className="font-medium">{amount('needed')(p)}</span> },
          ]} />
      )}
    </Card>
  );
}

function BooksReport({ id, filter, period }) {
  const books = useBooks(filter, period);
  if (books.error) return <ErrorNotice error={books.error} onRetry={books.reload} />;
  if (!books.data) return <Card title={REPORTS[id].title}><SkeletonTable rows={4} cols={3} /></Card>;
  return <BooksCard {...{ id, filter, period }} b={books.data} />;
}

function VacancyReport({ filter, period }) {
  return <VacancyReportCard state={useVacancies(filter, period)} label={period.label} />;
}

/** The longer reports, by address. Performance is on the Overview and the rest are under Reports. Each is given { filter, period, months } and uses what it needs. */
const REPORT_PAGES = { performance: Performance, pnl: ProfitAndLoss, cashflow: Cashflow, 'balance-sheet': BalanceSheet };

/** A Finance report by itself, on Today (F-397). It uses its own filters, or else the period last picked in Finance. */
export function FinanceReport({ id }) {
  const own = useReportFilter(id);
  const { filter } = own;
  const picked = useFinancePeriod();
  const period = own.period || picked.period;
  if (id === 'finance:vacancies') return <VacancyReport {...{ filter, period }} />;
  if (id === 'finance:projects') return <ProjectCostsCard filter={filter} />;
  const months = own.months || 12;
  if (id === 'finance:cashflow') return <Suspense fallback={<FinanceFallback />}><Cashflow filter={filter} months={months} /></Suspense>;
  const Report = REPORT_PAGES[wholeReport(id).slice('finance:'.length)];
  if (Report) return <Suspense fallback={<FinanceFallback />}><OnePart id={id}><Report {...{ filter, period, months }} /></OnePart></Suspense>;
  return <BooksReport {...{ id, filter, period }} />;
}

/** This year's money, report by report. An owner chooses which show, and each can be half or full width. */
function FinanceOverview({ properties,filter, period, picker, onDefaultDates }) {
  const session = useSession();
  const [property,setProperty]=useState('');
  const selectedProperty=properties.find(p=>p.id===property);
  const scope=selectedProperty?{property_id:property,entity_id:selectedProperty.entity_id}:filter;
  const books = useBooks({...scope,detail:'overview'}, period);
  const config=session.preferences?.financeVisual || {enabled:!!selectedProperty || !!books.data?.connected.length,hidden:['wealth'],order:[]};
  const visual=config.enabled;
  const [saveError,setSaveError]=useState(null);
  const save=async financeVisual=>{
    setSaveError(null);
    try {
      await session.updatePreferences({financeVisual});
      if(!financeVisual.enabled)setProperty('');
    } catch (e) {setSaveError(e);}
  };
  const vacancies = useVacancies(filter, period, !!books.data && !visual);
  const settings = useLoad(() => visual || !books.data ? {} : api.get('/api/config/settings').catch(() => ({})), 'dash-cfg-'+Boolean(books.data && !visual));
  const sized = useReportWidths();
  const [customising, setCustomising] = useState(false);
  const [order, setOrder] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('nectar.finance.overview.order') || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  });
  const [dragKey, setDragKey] = useState(null);
  const report = useReport({ title: 'Finance overview', about: period.label, disabled: !books.data });
  const current=todayIso().slice(0,7);
  const position = usePosition(scope.entity_id,scope.property_id, visual && period.to.slice(0,7)<current ? period.to.slice(0,7) : current);
  const saved = settings.data?.dashboards || (books.data?.connected.length ? {hidden:['freeagent_pnl','performance','vacancies','project_costs','cashflow']} : undefined);
  const hidden = hiddenReports(saved);
  const toggle = async (id) => {
    await api.put('/api/config/settings/dashboards', { value: toggleReport(saved, id) });
    settings.reload();
  };
  const phone = usePhone();
  const today = useShowOnToday('finance:figures');
  const noFigures = visual || !books.data || hidden.includes('kpis') || (!books.data.connected.length && !books.data.totals.income && !books.data.totals.costs);
  const header = <PageHeader title="Finance" info="Mirrored from FreeAgent" actions={!phone && !noFigures && <><ReportEdit id="finance:figures" title="Finance figures" />{!phone && <ShowOnToday id="finance:figures" />}</>}
    menu={[...report.items, !noFigures && phone && { ...today, icon: 'home' }, { label: 'Customise', onClick: () => setCustomising(true) }]} />;

  if (books.loading || (settings.loading && !settings.data)) return <>{header}<div className="space-y-4"><SkeletonStats count={4} /><SkeletonTable rows={5} cols={4} /></div></>;
  if (books.error) return <div className="space-y-3 sm:space-y-4">{header}{picker}<ErrorNotice error={books.error} onRetry={books.reload} /></div>;

  const saveOrder = (next) => {
    setOrder(next);
    try { localStorage.setItem('nectar.finance.overview.order', JSON.stringify(next)); } catch { /* ignore */ }
  };

  const b = books.data;
  const noBooks = !b.connected.length && !b.totals.income && !b.totals.costs;
  const allCards = visual ? [] : [
    !noBooks && !hidden.includes('kpis') && { key: 'kpis', id: 'finance:figures', wide: true, node: <BooksCard id="finance:figures" {...{ b, period, filter }} /> },
    !noBooks && !hidden.includes('pnl_months') && { key: 'pnl_months', id: 'finance:months', wide: false, node: <BooksCard id="finance:months" {...{ b, period, filter }} /> },
    !noBooks && !hidden.includes('rent_by_property') && { key: 'rent_by_property', id: 'finance:properties', wide: false, node: <BooksCard id="finance:properties" {...{ b, period, filter }} /> },
    !noBooks && !hidden.includes('costs_by_category') && { key: 'costs_by_category', id: 'finance:costs', wide: false, node: <BooksCard id="finance:costs" {...{ b, period, filter }} /> },
    !hidden.includes('vacancies') && { key: 'vacancies', id: 'finance:vacancies', wide: true, node: <VacancyReportCard state={vacancies} label={period.label} /> },
    session.isOwner && b.connected.length > 0 && !hidden.includes('freeagent_pnl') && { key: 'freeagent_pnl', id: 'dashboard:freeagent', wide: true, node: <FreeAgentPnl connected={b.connected} from={period.from} to={period.to} /> },
    !hidden.includes('performance') && { key: 'performance', id: 'finance:performance/overall', wide: true },
    !hidden.includes('cashflow') && { key: 'cashflow', id: 'dashboard:cashflow', wide: false, node: <CashflowReport filter={filter} months={12} /> },
    session.can('work') && !hidden.includes('project_costs') && { key: 'project_costs', id: 'finance:projects', wide: true, node: <ProjectCostsCard filter={filter} /> },
  ].filter(Boolean);

  const orderedCards = [...allCards].sort((a, z) => {
    const ia = order.indexOf(a.key);
    const iz = order.indexOf(z.key);
    if (ia === -1 && iz === -1) return 0;
    if (ia === -1) return 1;
    if (iz === -1) return -1;
    return ia - iz;
  });

  const moveCard = (fromKey, toKey) => {
    if (!fromKey || !toKey || fromKey === toKey) return;
    const keys = orderedCards.map((c) => c.key);
    const from = keys.indexOf(fromKey);
    const to = keys.indexOf(toKey);
    if (from < 0 || to < 0) return;
    keys.splice(to, 0, keys.splice(from, 1)[0]);
    saveOrder(keys);
  };

  return (
    <div ref={report.area} className="space-y-3 sm:space-y-4">
      {header}
      <SyncBar books={b} onSynced={() => { books.reload(); vacancies.reload(); position.reload(); }}>{visual && properties.length>0 && session.can('properties') && <Picker aria-label="Filter finance by property" className="max-w-40" value={property} onChange={e=>setProperty(e.target.value)}>
        <option value="">All properties</option>
        {properties.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
      </Picker>}{picker}</SyncBar>
      {visual ? <FinanceVisual filter={scope} key={JSON.stringify([scope,period.key,b.connected.map(c=>c.last_sync_at)])}
        {...{b,period,config,save,position}}/> : noBooks ? (
        <Answer label="Your money" title="Connect FreeAgent to see your profit, costs and cash" body="Your books stay in FreeAgent and are read from there."
          actions={session.isOwner && <Button href="#/settings/freeagent">Connect FreeAgent</Button>} />
      ) : <>
        {b.connected.length>0 && session.can('properties') && <PositionSummary books={b} position={position} filter={filter}/>}
        {b.connected.length>0 && !session.can('properties') && b.unexplained.count>0 &&
          <Button href="#/finance/transactions?review=1">Review {b.unexplained.count} unexplained transactions</Button>}
        {!b.connected.length && session.isOwner && <Suspense fallback={null}>
          <UntiedLines key={filter.entity_id || 'all'} entityId={filter.entity_id || null} onSaved={()=>{books.reload();vacancies.reload();}}/>
        </Suspense>}
      </>}
      {orderedCards.length > 0 && (
        <div className="report-grid report-xl">
          {orderedCards.map((c) => {
            const sz = sized(c.id, c.wide);
            return (
              <div
                key={c.key}
                draggable
                onDragStart={() => setDragKey(c.key)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => { moveCard(dragKey, c.key); setDragKey(null); }}
                onDragEnd={() => setDragKey(null)}
                style={gridStyle(sz.size)}
                className={cx('report-slot group relative min-w-0', dragKey === c.key && 'opacity-60')}
                title="Drag to reorder report"
              >
                {c.key === 'performance' ? (
                  <Suspense fallback={<SkeletonStats count={4} />}>
                    <PortfolioReturns booked={noBooks ? null : b.totals} period={period.label} filter={filter} size={sz.size} wide={sz.wide} onWide={sz.onWide} />
                  </Suspense>
                ) : <OnToday editable {...sz}>{c.node}</OnToday>}
              </div>
            );
          })}
        </div>
      )}
      {customising && (
        <Modal open title="Customise Overview" onClose={() => setCustomising(false)}>
          <ErrorNotice error={saveError}/>
          <Toggle label="Visual overview" checked={visual} onChange={()=>save({...config,enabled:!visual})}/>
          {visual ? <VisualSettings config={config} save={save}/> : session.isOwner && <fieldset>
            <legend className="mb-1 text-sm font-medium">Show</legend>
            {OVERVIEW_REPORTS.map((r) => (
              <div key={r.id} className="py-1"><Toggle label={r.label} checked={!hidden.includes(r.id)} onChange={() => toggle(r.id)} /></div>
            ))}
          </fieldset>}
          <DefaultDates className="mt-3 border-t border-line pt-3" onSaved={onDefaultDates} />
        </Modal>
      )}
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
            <Tag tone={v.totals.voidMonths> 0 ? 'warning' : 'success'}>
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
      {v?.untied > 0 && <div className="px-3 pb-3 sm:px-4"><Notice tone="warning">{gbp0(v.untied)} of income in FreeAgent isn't marked with a property, so it isn't counted as rent below. Choose the property on each line in FreeAgent, and check the links in <a className="underline" href="#/settings/freeagent">Settings › Finance and FreeAgent</a>.</Notice></div>}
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
                  {r.rentSource && <div className="text-2xs text-muted">{r.rentSource === 'tenancy' ? 'tenancy' : 'books avg'}</div>}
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
              wrap: true, className: 'min-w-[220px]',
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

/** What you own, what you owe and so your net worth, on the last day of the dates picked, or as each quarter or month ended. */
function BalanceSheet({ filter, period }) {
  const [split, setSplit] = useState('full');
  const [picked, setPicked] = useState(null); // the period open over the page
  const close = useCallback(() => setPicked(null), []);
  const fullYear = period.key.length===4;
  const only = useOnlyPart(); // on Today, the chart by quarter or by month keeps its own split
  const granularity = fullYear ? (only?.startsWith('by-') ? only.slice(3) : split) : 'full';
  const query = { ...filter, from:period.from, to:period.to, granularity };
  const bs = useLoad(() => api.get('/api/reports/balance-sheet', query), JSON.stringify(query));

  if (bs.loading && !bs.data) return <div className="space-y-4"><SkeletonStats count={4} /><SkeletonTable rows={6} cols={4} /></div>;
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
    key: p.key,
    label: p.label,
    assets: p.assets.total,
    liabilities: p.liabilities.total,
    equity: p.equity.net,
  }));

  const bar = { radius: [3, 3, 0, 0], isAnimationActive: false, cursor: 'pointer', onClick: (d) => setPicked(d.key || d.payload?.key) };
  const cellVal = (p, getter) => (p.isFuture || !p.assets ? <span className="text-muted">—</span> : gbp0(getter(p)));

  return (
    <ReportFrame menu={<ReportMenu card="finance:balance-sheet/figures" title="Balance sheet" about={`${period.label}, as at ${dayMonth(r.asAt)}`} />} filters={fullYear && <Segmented
        label="Display period split"
        value={granularity}
        onChange={setSplit}
        options={[
          { value: 'full', label: 'Full year' },
          { value: 'quarter', label: 'Split by quarter' },
          { value: 'month', label: 'Split by month' },
        ]}
      />}>
      <ReportPart id="figures"><FigureRow label="Balance sheet in figures">
        <Stat dark label="Net worth" value={gbp0(netEquity)} hint={`As at ${dayMonth(r.asAt)}`} />
        <Stat label="Total assets" value={gbp0(totalAssets)} hint={`Property ${gbp0(propVal)} · Cash ${gbp0(latest?.assets?.cash ?? 0)}`} />
        <Stat label="Total liabilities" value={gbp0(totalLiabilities)} hint="Mortgages and loans" />
        <Stat label="Portfolio LTV" value={ltv != null ? `${ltv}%` : '—'} hint={ltv != null && ltv > 75 ? 'High gearing (>75%)' : 'Liabilities ÷ property value'} />
      </FigureRow></ReportPart>

      <WholeOnly>{r.missingCash.length > 0 && (
        <Notice tone="warning">Cash balances are unknown for {r.missingCash.join(', ')} — treated as £0 until bank balances or opening cash are set.</Notice>
      )}
      {r.unvalued.length > 0 && (
        <Notice tone="warning">No valuation or purchase price recorded for {r.unvalued.join(', ')}.</Notice>
      )}</WholeOnly>

      {granularity !== 'full' && chartData.length > 1 && (
        <ReportPart id={`by-${granularity}`}><Card title="Balance sheet trajectory" subtitle={`${period.label} · ${granularity === 'quarter' ? 'by quarter' : 'by month'}`}>
          <div className="h-52 sm:h-64" role="img" aria-label="Assets, liabilities and net equity over the fiscal year">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} barGap={2} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke={CHART.grid} vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: CHART.axis }} axisLine={{ stroke: CHART.grid }} tickLine={false} />
                <YAxis tickFormatter={(v) => gbp0(v)} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} width={76} />
                <Tooltip content={<ChartTooltip formatter={(v, n) => [gbp0(v), n]} />} cursor={{ fill: CHART.hover }} />
                <Legend wrapperStyle={{ fontSize: 12, color: CHART.ink }} />
                <Bar dataKey="assets" name="Total assets" fill={CHART.in} {...bar} />
                <Bar dataKey="liabilities" name="Total liabilities" fill={CHART.out} {...bar} />
                <Bar dataKey="equity" name="Net worth" fill={CHART.ink} {...bar} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card></ReportPart>
      )}

      <ReportPart id="statement"><Card padded={false}>
        <TableHeader
          title={`Balance sheet · ${period.label}`}
          subtitle={granularity === 'full' ? `Position as at ${dayMonth(r.asAt)}` : 'Period-end snapshots (future periods shown as —)'}
        />
        <div className="overflow-x-auto">
          <DataTable>
            <thead>
              <tr>
                <th className="sticky left-0 bg-paper/95">Line item</th>
                {r.periods.map((p) => (
                  <th key={p.key} className="whitespace-nowrap text-right">
                    {p.isFuture || !p.assets ? p.label : <TextButton onClick={() => setPicked(p.key)}>{p.label}</TextButton>}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              <tr className="bg-paper/40 text-xs font-medium text-muted">
                <td className="sticky left-0 bg-paper/95 px-3 py-1.5" colSpan={r.periods.length + 1}>Assets</td>
              </tr>
              <tr>
                <td className="sticky left-0 bg-surface">Property assets (valuation / purchase price)</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.assets.propertyValue)}</td>)}
              </tr>
              <tr className="text-xs text-muted">
                <td className="sticky left-0 bg-surface pl-6">Memo: cost basis + capital spend</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.assets.propertyCost)}</td>)}
              </tr>
              <tr>
                <td className="sticky left-0 bg-surface">Cash at bank</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.assets.cash)}</td>)}
              </tr>
              <tr className="bg-paper/40 font-semibold">
                <td className="sticky left-0 bg-paper/95">Total assets</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.assets.total)}</td>)}
              </tr>

              <tr className="bg-paper/40 text-xs font-medium text-muted">
                <td className="sticky left-0 bg-paper/95 px-3 py-1.5" colSpan={r.periods.length + 1}>Liabilities</td>
              </tr>
              <tr>
                <td className="sticky left-0 bg-surface">Mortgages & property loans</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.liabilities.mortgages)}</td>)}
              </tr>
              <tr>
                <td className="sticky left-0 bg-surface">Other loans</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.liabilities.otherLoans)}</td>)}
              </tr>
              <tr className="bg-paper/40 font-semibold">
                <td className="sticky left-0 bg-paper/95">Total liabilities</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.liabilities.total)}</td>)}
              </tr>

              <tr className="bg-brand-soft/50 font-semibold text-ink">
                <td className="sticky left-0 bg-brand-soft">Net worth (Assets − Liabilities)</td>
                {r.periods.map((p) => (
                  <td key={p.key} className={cx('whitespace-nowrap text-right', !p.isFuture && p.equity?.net < 0 && 'text-rose-700')}>
                    {cellVal(p, (x) => x.equity.net)}
                  </td>
                ))}
              </tr>
              <tr className="text-xs text-muted">
                <td className="sticky left-0 bg-surface pl-6">Memo: unrealised revaluation over cost</td>
                {r.periods.map((p) => <td key={p.key} className="whitespace-nowrap text-right">{cellVal(p, (x) => x.equity.revaluation)}</td>)}
              </tr>
            </tbody>
          </DataTable>
        </div>
      </Card></ReportPart>

      {r.entities.length > 0 && (
        <ReportPart id="entities"><Card padded={false}>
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
              { key: 'eq', label: 'Net worth', align: 'right', render: (e) => <strong>{gbp0(e.periods.filter((p) => !p.isFuture && p.equity).at(-1)?.equity.net)}</strong> },
            ]}
          />
        </Card></ReportPart>
      )}

      <PartLayout className="grid gap-3 sm:gap-4">
        <ReportPart id="properties"><Card padded={false}>
          <TableHeader title="Property assets" subtitle={`Owned as at ${dayMonth(r.asAt)}`} />
          <Table
            rows={r.entities.flatMap((e) => e.properties.map((p) => ({ ...p, entity: e })))}
            rowKey={(p) => p.property_id}
            empty={<p className="px-3 pb-5 text-sm text-muted sm:px-4">No properties.</p>}
            columns={[
              { key: 'name', label: 'Property', render: (p) => <a className="flex items-center gap-2 hover:underline" href={`#/property/${p.property_id}/value`}><EntityDot entity={p.entity} />{p.name}</a> },
              { key: 'value', label: 'Valuation', align: 'right', render: (p) => <div>{gbp0(p.value)}<div className="text-2xs text-muted">{p.valueSource || '—'}</div></div> },
              { key: 'cost', label: 'Cost basis', align: 'right', render: (p) => gbp0(p.cost) },
              { key: 'gain', label: 'Gain', align: 'right', render: (p) => <span className="text-muted">{gbp0(p.gain)}</span> },
              { key: 'debt', label: 'Borrowing', align: 'right', render: (p) => gbp0(p.debt) },
              { key: 'ltv', label: 'LTV', align: 'right', render: (p) => (p.ltv != null ? <span className={cx(p.ltv > 75 && 'font-medium text-amber-700')}>{p.ltv}%</span> : '—') },
              { key: 'equity', label: 'Equity', align: 'right', render: (p) => <strong>{gbp0(p.equity)}</strong> },
            ]}
          />
        </Card></ReportPart>
        <ReportPart id="loans"><Card padded={false}>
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
        </Card></ReportPart>
      </PartLayout>
      {r.persons.length > 0 && (
        <ReportPart id="people"><Card padded={false}>
          <TableHeader title="By person" info="Company money before the tax on taking it out" />
          <Table rows={r.persons} rowKey={(p) => p.person_id}
            columns={[
              { key: 'name', label: 'Person', render: (p) => <div><div className="font-medium">{p.name}</div><div className="text-xs text-muted">{p.parts.map((x) => `${x.name} ${Math.round(x.share * 1000) / 10}%`).join(' · ')}</div></div> },
              { key: 'equity', label: 'Net worth', align: 'right', render: (p) => <strong>{gbp0(p.equity)}</strong> },
            ]} />
        </Card></ReportPart>
      )}
      {picked && <PeriodBehind r={r} period={picked} onClose={close} />}
      <WholeOnly><p className="text-xs text-muted">Past cash works back from today's balance. Loans show today's recorded balance.</p></WholeOnly>
    </ReportFrame>
  );
}

/** What one quarter or month of the balance sheet is made of, owner by owner. */
function PeriodBehind({ r, period, onClose }) {
  const rows = r.entities.map((e) => ({ id: e.entity_id, entity: e, ...e.periods.find((p) => p.key === period) }));
  const about = r.periods.find((p) => p.key === period);
  const total = { id: 'total', ...about };
  const figure = (key, label, of) => ({ key, label, align: 'right', render: (x) => (x.id === 'total' ? <strong>{gbp0(of(x))}</strong> : gbp0(of(x))) });
  return (
    <Behind title={`Balance sheet, ${about.label}`} about={`As at ${dayMonth(about.asAt)}`} onClose={onClose}>
      <Table rows={rows.length > 1 ? [...rows, total] : rows} columns={[
        { key: 'name', label: 'Entity', render: (x) => (x.entity ? <span className="flex items-center gap-2"><EntityDot entity={x.entity} />{x.entity.name}</span> : <strong>Together</strong>) },
        figure('property', 'Property', (x) => x.assets.propertyValue), figure('cash', 'Cash', (x) => x.assets.cash),
        figure('mortgages', 'Property loans', (x) => x.liabilities.mortgages), figure('other', 'Other loans', (x) => x.liabilities.otherLoans),
        figure('net', 'Net worth', (x) => x.equity.net),
      ]} />
    </Behind>
  );
}

/** F-48 + F-49: Loans table (with direct Edit modal + Add) merged with Personal Guarantees summary & exposure. */
function LoansAndGuarantees({ filter, properties, propName }) {
  const session = useSession();
  const key = JSON.stringify(filter);
  const loans = useLoad(() => api.get('/api/loans', { ...filter, sort: 'fixed_until' }), `loans-tab-${key}`);
  const people = useLoad(() => api.get('/api/people'), 'people-list');
  const [editing, setEditing] = useState(null);
  const [loanSearch, setLoanSearch] = useState('');
  const [scheduleLoan, setScheduleLoan] = useState(null);

  const writableEntities = session.entities.filter((e) => session.canWrite(e.id));
  const canAdd = session.entity ? session.canWrite(session.entity.id) : writableEntities.length > 0;

  if (loans.loading) return <div className="space-y-4"><SkeletonStats count={3} /><SkeletonTable rows={5} cols={4} /></div>;
  if (loans.error) return <ErrorNotice error={loans.error} onRetry={loans.reload} />;

  const peopleById = new Map((people.data || []).map((p) => [p.id, p.name]));
  const guarantorName = (who) => peopleById.get(who) || who;

  const allLoans = loans.data || [];
  const loanTerm = loanSearch.trim().toLowerCase();
  const filteredLoans = loanTerm
    ? allLoans.filter((l) => [l.lender, l.product, propName(l.property_id), session.entityById[l.entity_id]?.name].some((v) => String(v || '').toLowerCase().includes(loanTerm)))
    : allLoans;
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
    <div className="space-y-3 sm:space-y-4">
      <ListFrame>
        <ListBar first={false}
          search={{ label: 'Search loans', value: loanSearch, onChange: setLoanSearch }}
          onClear={() => setLoanSearch('')}
          facts={`${filteredLoans.length} loan${filteredLoans.length === 1 ? '' : 's'} · ${money(totalDebt)}`}
        >
          <div className="flex shrink-0 items-center gap-1.5">
            <Button href={`#/lender-pack${session.entity ? `?entity=${encodeURIComponent(session.entity.id)}` : ''}`}>Lender pack</Button>
            {canAdd && <Button onClick={() => setEditing({})}>Add loan</Button>}
          </div>
        </ListBar>
        <ListTable
          name="loans"
          label="Loans"
          rows={filteredLoans}
          onRowClick={(l) => session.canWrite(l.entity_id) && setEditing(l)}
          phone={(l) => ({ title: l.lender, sub: [propName(l.property_id), l.rate != null ? `${l.rate}%` : null].filter(Boolean).join(' · '), right: money(l.balance) })}
          empty={<p className="px-3 py-6 text-center text-sm text-muted sm:px-5">{loanTerm ? 'No loans match.' : 'No loans recorded yet.'}</p>}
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
            { key: 'balance', label: 'Balance', align: 'right', format: 'money', total: 'sum', value: (l) => Number(l.balance) || 0, render: (l) => money(l.balance) },
            {
              key: 'rate',
              label: 'Rate',
              align: 'right',
              render: (l) => (
                <div>
                  <div>{l.rate != null ? `${l.rate}%` : '—'}</div>
                  {(l.rate_type || l.revert_rate != null) && (
                    <div className="text-2xs text-muted">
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
                  {l.monthly_payment != null && <div className="text-2xs text-muted">{money(l.monthly_payment)}/mo</div>}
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
              render: (l) => (
                <div className="inline-flex items-center justify-end gap-1.5">
                  <Button
                    onClick={(e) => {
                      e.stopPropagation();
                      setScheduleLoan(l);
                    }}
                  >
                    Schedule
                  </Button>
                  {session.canWrite(l.entity_id) && (
                    <Button
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditing(l);
                      }}
                    >
                      Edit
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </ListFrame>

      <div className="space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Heading as="h2" info="Exposure per person across all guaranteed loans. Edit a loan above to change its guarantors.">Personal guarantees</Heading>
          </div>
        </div>
        <FigureRow label="Personal guarantees">
          {guaranteeStats.map((p) => (
            <Stat
              key={p.name}
              label={p.name}
              value={money(p.total)}
              hint={`${p.loans.length} loan${p.loans.length === 1 ? '' : 's'} guaranteed`}
            />
          ))}
          {!guaranteeStats.length && <Stat label="Personal guarantees" value="None" hint="No loan has a guarantor recorded" />}
        </FigureRow>
        <Card padded={false}>
          <TableHeader title="Guaranteed loans" info="Each guarantor can owe the whole balance" />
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
                  <Button onClick={() => setEditing(l)}>Edit</Button>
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
      {scheduleLoan && (
        <Suspense fallback={null}>
          <LoanScheduleModal loan={scheduleLoan} onClose={() => setScheduleLoan(null)} />
        </Suspense>
      )}
    </div>
  );
}

/** Finance > Letting agents: one card for each agency, with everything it manages together (F-50, F-430). */
function LettingAgentsByCompany({ properties }) {
  const session = useSession();
  const companiesRes = useLoad(() => api.get('/api/companies', { limit: 1000, fields: 'summary' }), 'companies-list');
  const contactsRes = useLoad(() => api.get('/api/contacts', { limit: 5000, fields: 'summary' }), 'contacts-all');
  const scorecardRes = useLoad(
    () => (session.isOwner ? api.get('/api/reports/agent-scorecard', { months: 12 }) : Promise.resolve(null)),
    `agent-scorecard-${session.isOwner}`,
  );

  const groups = useMemo(() => {
    const companies = companiesRes.data || [];
    const scores = scorecardRes.data?.agents || [];
    const used = new Set([...properties.map((p) => p.letting_agent_id), ...scores.map((a) => a.contact_id)].filter(Boolean));
    const agencies = groupAgencies((contactsRes.data || []).filter((c) => c.kind === 'Letting agent' || used.has(c.id)), companies).map((g) => {
      const ids = new Set(g.members.map((c) => c.id));
      return { ...g, managed: properties.filter((p) => ids.has(p.letting_agent_id)), score: scores.find((a) => ids.has(a.contact_id)) || null };
    });
    // Letting companies with nobody saved at them yet.
    const shown = new Set(agencies.map((g) => g.company?.id));
    const empty = companies.filter((co) => !shown.has(co.id) && isLettingCompany(co))
      .map((co) => ({ key: co.id, name: co.name, company: co, domain: '', members: [], managed: [], score: null }));
    return [...agencies, ...empty].sort((a, b) => b.managed.length - a.managed.length || a.name.localeCompare(b.name));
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
  return <div className="space-y-3 sm:space-y-4">{groups.map((g) => <AgencyCard key={g.key} g={g} />)}</div>;
}

const FREE_MAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'btinternet.com', 'sky.com', 'aol.com']);

function AgencyCard({ g }) {
  const session = useSession();
  const sc = g.score;
  const pct = (n) => (n == null ? '—' : `${n}%`);
  const tone = (s) => (s >= 80 ? 'bg-emerald-100 text-emerald-800' : s >= 50 ? 'bg-amber-100 text-amber-800' : 'bg-rose-100 text-rose-800');
  const email = g.company?.email || g.lead?.email;
  const phone = g.company?.phone || g.lead?.phone;
  const site = g.company?.website;
  const [selectedPropertyId, setSelectedPropertyId] = useState('');
  const [showEmails, setShowEmails] = useState(false);
  const rawDomain = String(g.domain || email || '').toLowerCase().split(/[,;\s]+/)[0].split('@').pop() || '';
  const domain = rawDomain && !FREE_MAIL_DOMAINS.has(rawDomain) ? rawDomain : '';
  const primaryContactId = g.lead?.id || g.members[0]?.id || '';
  const mail = session.isOwner && session.can('email');
  const canLoadEmails = mail && showEmails && (domain || primaryContactId);
  const emailsRes = useLoad(
    () => (canLoadEmails
      ? api.get('/api/email', {
          ...(domain ? { domain } : { contact_id: primaryContactId }),
          ...(selectedPropertyId ? { property_id: selectedPropertyId } : {}),
          limit: 50,
        })
      : Promise.resolve([])),
    `agency-emails:${g.key}:${domain}:${primaryContactId}:${selectedPropertyId}:${showEmails}`,
  );
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Heading as="h2" size="title">{g.company ? <a href={`#/company/${g.company.id}`} className="hover:underline">{g.name}</a> : g.name}</Heading>
            <Tag tone={g.managed.length ? 'accent' : 'neutral'}>{g.managed.length} propert{g.managed.length === 1 ? 'y' : 'ies'}</Tag>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {phone && <a href={`tel:${phone}`} className="hover:underline">{phone}</a>}
            {email && <a href={`mailto:${email}`} className="text-ink hover:underline">{email}</a>}
            {site && <a href={site.startsWith('http') ? site : `https://${site}`} target="_blank" rel="noreferrer" className="text-ink hover:underline">{site}</a>}
            {g.company?.address && <span>{g.company.address}</span>}
          </div>
        </div>
        {sc && (
          <span className={cx('flex h-11 w-11 items-center justify-center rounded-full font-display text-base font-semibold', tone(sc.score))} title="Score out of 100, last 12 months">{sc.score}</span>
        )}
      </div>
      {g.managed.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-medium text-muted">Manages</span>
          {g.managed.map((p) => (
            <a key={p.id} href={`#/property/${p.id}`} className="inline-flex items-center rounded-md border border-line bg-paper px-2 py-0.5 font-medium text-ink hover:border-brand hover:text-brand">{p.name}</a>
          ))}
        </div>
      )}
      {sc && (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 rounded-lg border border-line bg-paper/40 p-2.5 text-xs sm:grid-cols-4">
            <div><dt className="text-muted">Rent collected</dt><dd className="tabular-nums font-medium">{gbp0(sc.rentCollected)} of {gbp0(sc.rentExpected)} ({pct(sc.collectionPercent)})</dd></div>
            <div><dt className="text-muted">Fees</dt><dd className="tabular-nums font-medium">{gbp0(sc.fees)} · {pct(sc.feePercent)}{sc.agreedFeePercent ? ` (agreed ${sc.agreedFeePercent}%)` : ''}</dd></div>
            <div><dt className="text-muted">Repairs</dt><dd className="tabular-nums font-medium">{gbp0(sc.repairs)} · {sc.repairCount} job{sc.repairCount === 1 ? '' : 's'}{sc.overLimitRepairs ? `, ${sc.overLimitRepairs} over limit` : ''}</dd></div>
            <div><dt className="text-muted">Certificates and statements</dt><dd className="font-medium">{sc.certificatesOverdue} overdue · {sc.statements} statement{sc.statements === 1 ? '' : 's'}</dd></div>
          </dl>
          {sc.reasons?.length > 0 && (
            <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-muted">
              {sc.reasons.map((x) => <li key={x}>{x}</li>)}
            </ul>
          )}
        </>
      )}
      {g.members.length > 0 && (
        <p className="mt-2 text-xs text-muted">People there: {g.members.map((c, i) => <span key={c.id}>{i > 0 && ', '}<a href={`#/contact/${c.id}`} className="text-ink hover:underline">{c.name}</a></span>)}</p>
      )}
      {mail && (domain || primaryContactId) && (
        <div className="mt-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button onClick={() => setShowEmails((v) => !v)}>
              {showEmails ? 'Hide emails' : 'Show emails'}
            </Button>
            {showEmails && g.managed.length > 0 && (
              <div className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto">
                <Chip active={selectedPropertyId === ''} onClick={() => setSelectedPropertyId('')}>All properties</Chip>
                {g.managed.map((p) => (
                  <Chip key={p.id} active={selectedPropertyId === p.id} onClick={() => setSelectedPropertyId(p.id)}>{p.name}</Chip>
                ))}
              </div>
            )}
          </div>
          {showEmails && (
            <div className="mt-2">
              <ErrorNotice error={emailsRes.error} onRetry={emailsRes.reload} />
              {emailsRes.loading ? <Loading /> : (emailsRes.data || []).length === 0 ? (
                <p className="text-xs text-muted">No emails found for this selection.</p>
              ) : (
                <ul className="max-h-72 divide-y divide-line overflow-y-auto">
                  {emailsRes.data.map((e) => (
                    <li key={e.id}>
                      <a href={`#/email/${e.id}`} className="block py-2 text-sm hover:bg-paper">
                        <div className="flex justify-between gap-2">
                          <span className="truncate font-medium">{e.subject || '(no subject)'}</span>
                          <span className="shrink-0 text-xs text-muted">{e.received_at ? dayMonth(e.received_at) : ''}</span>
                        </div>
                        <div className="truncate text-xs text-muted">
                          {e.direction === 'out' ? 'To them' : e.from_name || e.from_address}{e.property_name ? ` · ${e.property_name}` : ''}
                        </div>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
