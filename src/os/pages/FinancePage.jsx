import { Notice, Tabs, Tag } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { EntityChip, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';
import { Card } from '../../components/ui.jsx';
import { RecordSection } from '../records.jsx';
import { INSURANCE_FIELDS, LOAN_FIELDS, money } from '../fields.js';
import { dayMonth, dueTone } from '../format.js';
import { Stat } from './PropertyPage.jsx';
import { StatementsList } from './StatementsPage.jsx';
import { BankReconciliation } from './FreeAgentPage.jsx';
import { NetWorth, ProfitAndLoss } from './ReportsPage.jsx';
import { Cashflow } from './CashflowPage.jsx';
import { CapitalPlanner } from './LendingPage.jsx';
import { AgentScorecard } from './AssistantPage.jsx';
import { Goals } from './PlanningPage.jsx';
import { Incorporation } from './ReviewPage.jsx';
import { ClassifyCosts } from './ImportPage.jsx';
import { InvoicesPanel } from './Invoices.jsx';
import { BooksOverview, Transactions } from './Books.jsx';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'transactions', label: 'Transactions' },
  { id: 'pnl', label: 'Profit and loss' },
  { id: 'cashflow', label: 'Cashflow' },
  { id: 'networth', label: 'Net worth' },
  { id: 'capital', label: 'Equity release' },
  { id: 'goals', label: 'Goals' },
  { id: 'incorporation', label: 'Incorporation' },
  { id: 'classify', label: 'Capital or revenue' },
  { id: 'loans', label: 'Loans' },
  { id: 'guarantees', label: 'Guarantees' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'statements', label: 'Agent statements' },
  { id: 'agents', label: 'Letting agents' },
  { id: 'bank', label: 'Bank' },
];

export default function FinancePage({ tab = 'overview' }) {
  return (
    <RequireServer title="Finance">
      <Finance tab={tab === 'ledger' ? 'transactions' : TABS.some((t) => t.id === tab) ? tab : 'overview'} />
    </RequireServer>
  );
}

function Finance({ tab }) {
  const session = useSession();
  const filter = entityFilter(session);
  const key = JSON.stringify(filter);
  const props = useLoad(() => api.get('/api/properties', { ...filter, sort: 'name' }), key);
  const single = session.entity && session.canWrite(session.entity.id);
  const propertyField = { key: 'property_id', label: 'Property', type: 'select', options: [{ value: '', label: 'Not tied to one property' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))] };
  const propName = (id) => props.data?.find((p) => p.id === id)?.name ?? '—';
  const pickEntity = !session.entity && <Notice>Choose one entity in the switcher (top right) to add records here, or add them on a property's page.</Notice>;

  return (
    <>
      <PageHeader title="Finance" subtitle="Mirrored from FreeAgent" actions={session.isOwner && <a href="#/growth" className="text-sm text-teal">Model a purchase →</a>} />
      <div className="mb-5"><Tabs tabs={TABS} active={tab} onChange={(t) => navigate(`/finance/${t}`)} /></div>
      {tab === 'overview' && <BooksOverview filter={filter} />}
      {tab === 'transactions' && <Transactions filter={filter} />}
      {tab === 'statements' && <StatementsList />}
      {tab === 'invoices' && <InvoicesPanel key={filter.entity_id || 'all'} entityId={filter.entity_id || null} />}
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
    </>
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
    <div className="space-y-3 sm:space-y-4">
      <Notice>Add guarantors on each loan and they show here.</Notice>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {list.map((p) => <Stat key={p.name} label={p.name} value={money(p.total)} hint={`${p.loans.length} loan${p.loans.length === 1 ? '' : 's'} guaranteed`} />)}
        {!list.length && <Stat label="Personal guarantees" value="None" hint="No loan has a guarantor recorded" />}
      </div>
      <Card padded={false}>
        <TableHeader title="Guaranteed loans" subtitle="Each can owe the whole balance" />
        <Table rows={guaranteed} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No guarantees recorded.</p>}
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
