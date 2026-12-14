import { Notice, Tabs, Tag } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { EntityChip, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';
import { Card } from '../../components/ui.jsx';
import { RecordSection } from '../records.jsx';
import { INSURANCE_FIELDS, LOAN_FIELDS, ledgerFields, money } from '../fields.js';
import { dayMonth, daysUntil, dueTone, todayIso } from '../format.js';
import { Stat, taxYear } from './PropertyPage.jsx';
import { StatementsList } from './StatementsPage.jsx';
import { BankReconciliation } from './FreeAgentPage.jsx';
import { NetWorth, ProfitAndLoss } from './ReportsPage.jsx';
import { Cashflow } from './CashflowPage.jsx';
import { CapitalPlanner } from './LendingPage.jsx';
import { AgentScorecard } from './AssistantPage.jsx';
import { Goals } from './PlanningPage.jsx';
import { Incorporation } from './ReviewPage.jsx';
import { ClassifyCosts } from './ImportPage.jsx';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'pnl', label: 'Profit and loss' },
  { id: 'cashflow', label: 'Cashflow' },
  { id: 'networth', label: 'Net worth' },
  { id: 'capital', label: 'Capital planner' },
  { id: 'goals', label: 'Goals' },
  { id: 'incorporation', label: 'Incorporation' },
  { id: 'classify', label: 'Capital or revenue' },
  { id: 'loans', label: 'Loans' },
  { id: 'guarantees', label: 'Guarantees' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'ledger', label: 'Money in and out' },
  { id: 'statements', label: 'Agent statements' },
  { id: 'agents', label: 'Letting agents' },
  { id: 'bank', label: 'Bank' },
];

export default function FinancePage({ tab = 'overview' }) {
  return (
    <RequireServer title="Finance">
      <Finance tab={TABS.some((t) => t.id === tab) ? tab : 'overview'} />
    </RequireServer>
  );
}

function Finance({ tab }) {
  const session = useSession();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const props = useLoad(() => api.get('/api/properties', { ...filter, sort: 'name' }), key);
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const projects = useLoad(() => api.get('/api/projects', { ...filter, sort: 'name' }), `p${key}`);
  const projectField = { key: 'project_id', label: 'Project', type: 'select', options: [{ value: '', label: 'No project' }, ...(projects.data || []).map((x) => ({ value: x.id, label: x.name }))] };
  const single = session.entity && session.canWrite(session.entity.id);
  const propertyField = { key: 'property_id', label: 'Property', type: 'select', options: [{ value: '', label: 'Not tied to one property' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))] };
  const propName = (id) => props.data?.find((p) => p.id === id)?.name ?? '—';
  const pickEntity = !session.entity && <Notice>Choose one entity in the switcher (top right) to add records here, or add them on a property's page.</Notice>;

  return (
    <>
      <PageHeader title="Finance" subtitle="Loans, guarantees, insurance and money per entity, agent statements, and bank matching from FreeAgent." />
      <div className="mb-5"><Tabs tabs={TABS} active={tab} onChange={(t) => navigate(`/finance/${t}`)} /></div>
      {tab === 'overview' && <Overview filter={filter} propName={propName} />}
      {tab === 'statements' && <StatementsList />}
      {tab === 'bank' && <BankReconciliation />}
      {tab === 'pnl' && <ProfitAndLoss filter={filter} />}
      {tab === 'cashflow' && <Cashflow filter={filter} />}
      {tab === 'networth' && <NetWorth filter={filter} />}
      {tab === 'capital' && <CapitalPlanner filter={filter} />}
      {tab === 'agents' && <AgentScorecard />}
      {tab === 'goals' && <Goals />}
      {tab === 'incorporation' && <Incorporation />}
      {tab === 'classify' && <ClassifyCosts />}
      {tab === 'guarantees' && <Guarantees filter={filter} propName={propName} />}
      {tab === 'loans' && (
        <div className="space-y-3">
          {pickEntity}
          <RecordSection key={key} title="Loans" path="loans" query={{ ...filter, sort: 'fixed_until' }} fields={[propertyField, ...LOAN_FIELDS]}
            defaults={session.entity ? { entity_id: session.entity.id } : {}} customType="loan" canWrite={!!single} addLabel="Add loan" showCustom
            columns={[
              { key: 'lender', label: 'Lender', render: (l) => <div><div className="font-medium">{l.lender}</div><div className="text-xs text-muted">{l.product}</div></div> },
              { key: 'property_id', label: 'Property', render: (l) => propName(l.property_id) },
              { key: 'entity_id', label: 'Entity', render: (l) => <EntityChip id={l.entity_id} /> },
              { key: 'balance', label: 'Balance', align: 'right', render: (l) => money(l.balance) },
              { key: 'rate', label: 'Rate', align: 'right', render: (l) => (l.rate != null ? `${l.rate}%` : '—') },
              { key: 'fixed_until', label: 'Fixed until', render: (l) => (l.fixed_until ? <Tag tone={dueTone(l.fixed_until, 183)}>{dayMonth(l.fixed_until)}</Tag> : '—') },
            ]} />
        </div>
      )}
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
      {tab === 'ledger' && (
        <div className="space-y-3">
          {pickEntity}
          <RecordSection key={key} title="Money in and out" path="ledger" query={{ ...filter, sort: 'date', dir: 'desc' }}
            fields={[propertyField, projectField, ...ledgerFields(lists.data?.cost_categories || [])]} defaults={session.entity ? { entity_id: session.entity.id } : {}}
            customType="ledger" canWrite={!!single} addLabel="Add line"
            columns={[
              { key: 'date', label: 'Date', render: (l) => dayMonth(l.date) },
              { key: 'property_id', label: 'Property', render: (l) => propName(l.property_id) },
              { key: 'category', label: 'Category' },
              { key: 'description', label: 'Description' },
              { key: 'entity_id', label: 'Entity', render: (l) => <EntityChip id={l.entity_id} /> },
              { key: 'amount', label: 'Amount', align: 'right', render: (l) => <span className={l.amount < 0 ? 'text-rose-700' : 'text-teal'}>{money(l.amount)}</span> },
            ]} />
        </div>
      )}
    </>
  );
}

function Overview({ filter, propName }) {
  const key = JSON.stringify(filter);
  const year = taxYear(todayIso());
  const data = useLoad(async () => {
    const [loans, insurance, ledger] = await Promise.all([
      api.get('/api/loans', filter),
      api.get('/api/insurance', filter),
      api.get('/api/ledger', { ...filter, limit: 5000 }),
    ]);
    return { loans, insurance, ledger };
  }, key);
  if (data.loading) return <Loading />;
  if (data.error) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { loans, insurance, ledger } = data.data;
  const debt = loans.reduce((t, l) => t + (l.balance || 0), 0);
  const fixEnding = loans.filter((l) => l.fixed_until && daysUntil(l.fixed_until) <= 183).sort((a, b) => a.fixed_until.localeCompare(b.fixed_until));
  const renewing = insurance.filter((i) => i.renews_on && daysUntil(i.renews_on) <= 60);
  const underInsured = insurance.filter((i) => i.rebuild_cost && i.sum_insured && i.rebuild_cost > i.sum_insured);
  const yearLines = ledger.filter((l) => l.date >= year.start && l.date <= year.end);
  const byProperty = {};
  for (const l of yearLines) {
    const k = l.property_id || 'none';
    byProperty[k] ||= { property_id: l.property_id, income: 0, costs: 0, capital: 0 };
    if (l.capital_or_revenue === 'capital') byProperty[k].capital -= l.amount;
    else if (l.amount >= 0) byProperty[k].income += l.amount;
    else byProperty[k].costs -= l.amount;
  }
  const rows = Object.values(byProperty).map((r) => ({ ...r, id: r.property_id || 'none', net: r.income - r.costs }));
  const totals = rows.reduce((t, r) => ({ income: t.income + r.income, costs: t.costs + r.costs }), { income: 0, costs: 0 });

  return (
    <div className="space-y-5">
      {fixEnding.map((l) => (
        <div key={l.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-ink px-5 py-4 text-white">
          <span><span className="mr-2 rounded-full bg-lime px-2 py-0.5 text-xs font-bold text-ink">{daysUntil(l.fixed_until) < 0 ? 'Fix ended' : 'Fix ending'}</span>
            {l.lender} on {propName(l.property_id)}: fixed rate ends {dayMonth(l.fixed_until)}. Ask your broker about a product transfer or remortgage.</span>
        </div>
      ))}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat dark label={`Income ${year.label}`} value={money(totals.income)} hint="From money in and out" />
        <Stat label={`Running costs ${year.label}`} value={money(totals.costs)} />
        <Stat label="Borrowing" value={money(debt)} hint={`${loans.length} loan${loans.length === 1 ? '' : 's'}`} />
        <Stat label="Renewals in 60 days" value={String(renewing.length)} hint={underInsured.length ? `${underInsured.length} policy under-insured` : 'Insurance'} />
      </div>
      <Card padded={false}>
        <TableHeader title={`Profit by property, ${year.label}`} subtitle="Revenue only. Capital spend adds to each property's base cost for capital gains." />
        <Table rows={rows} empty={<p className="px-5 pb-5 text-sm text-muted">No money recorded this tax year yet.</p>}
          columns={[
            { key: 'property', label: 'Property', render: (r) => (r.property_id ? propName(r.property_id) : 'Entity-level') },
            { key: 'income', label: 'Income', align: 'right', render: (r) => money(r.income) },
            { key: 'costs', label: 'Costs', align: 'right', render: (r) => money(r.costs) },
            { key: 'net', label: 'Profit', align: 'right', render: (r) => <span className={r.net < 0 ? 'text-rose-700' : 'font-semibold'}>{money(r.net)}</span> },
            { key: 'capital', label: 'Capital spend', align: 'right', render: (r) => money(r.capital) },
          ]} />
      </Card>
    </div>
  );
}

// Personal guarantees: who is personally on the hook for which loans, across every entity.
function Guarantees({ filter, propName }) {
  const loans = useLoad(() => api.get('/api/loans', { ...filter, sort: 'lender' }), JSON.stringify(filter));
  if (loans.loading) return <Loading />;
  if (loans.error) return <ErrorNotice error={loans.error} onRetry={loans.reload} />;
  const guaranteed = loans.data.filter((l) => l.personal_guarantee_by?.length);
  const people = {};
  for (const l of guaranteed) {
    for (const who of l.personal_guarantee_by) {
      people[who] ||= { name: who, total: 0, loans: [] };
      people[who].total += Number(l.balance) || 0;
      people[who].loans.push(l);
    }
  }
  const list = Object.values(people).sort((a, b) => b.total - a.total);
  return (
    <div className="space-y-5">
      <Notice>Lenders to limited companies usually ask the directors to guarantee the loan personally. Record who signed on each loan (Loans tab) and they all appear here.</Notice>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {list.map((p) => <Stat key={p.name} label={p.name} value={money(p.total)} hint={`${p.loans.length} loan${p.loans.length === 1 ? '' : 's'} guaranteed`} />)}
        {!list.length && <Stat label="Personal guarantees" value="None" hint="No loan has a guarantor recorded" />}
      </div>
      <Card padded={false}>
        <TableHeader title="Guaranteed loans" subtitle="Each guarantor can be liable for the whole balance, not just a share" />
        <Table rows={guaranteed} empty={<p className="px-5 pb-5 text-sm text-muted">No guarantees recorded.</p>}
          columns={[
            { key: 'lender', label: 'Lender', render: (l) => <div><div className="font-medium">{l.lender}</div><div className="text-xs text-muted">{l.product}</div></div> },
            { key: 'property_id', label: 'Property', render: (l) => propName(l.property_id) },
            { key: 'entity_id', label: 'Borrower', render: (l) => <EntityChip id={l.entity_id} /> },
            { key: 'by', label: 'Guaranteed by', render: (l) => l.personal_guarantee_by.join(', ') },
            { key: 'balance', label: 'Balance', align: 'right', render: (l) => money(l.balance) },
            { key: 'term_end', label: 'Term ends', render: (l) => dayMonth(l.term_end) },
          ]} />
      </Card>
    </div>
  );
}
