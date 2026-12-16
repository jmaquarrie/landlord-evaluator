import { useState } from 'react';
import { Button, Card, Modal, Notice, Row, Select, Stat, Tabs, Tag, TextInput } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { AttachmentsPanel, CustomFieldInputs, EntityChip, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader, formatCustom, useFieldDefs } from '../components.jsx';
import { RecordSection } from '../records.jsx';
import { INSURANCE_FIELDS, LOAN_FIELDS, RENT_FREQUENCIES, complianceFields, money, monthlyRent, tenancyFields } from '../fields.js';
import { AreaFlags, SellOrHold } from './PlanningPage.jsx';
import { PropertyArea } from './AreaPage.jsx';
import { InvoicesPanel } from './Invoices.jsx';
import { STRATEGIES, rulesFor, NATIONS, dayMonth, daysUntil, dueLabel, dueTone, todayIso } from '../format.js';

import { Journey } from './Investor.jsx';
const TABS = [
  { id:'activity', label:'Activity' },
  { id: 'overview', label: 'Overview' },
  { id: 'tenancy', label: 'Tenancy' },
  { id: 'compliance', label: 'Compliance' },
  { id: 'value', label: 'Value' },
  { id: 'loans', label: 'Loans' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'money', label: 'Money' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'area', label: 'Area' },
  { id: 'sell', label: 'Sell or hold' },
  { id: 'documents', label: 'Documents' },
];

export default function PropertyPage({ id, tab }) {
  return (
    <RequireServer title="Property">
      <Property id={id} tab={TABS.some((t) => t.id === tab) ? tab : 'overview'} />
    </RequireServer>
  );
}

function Property({ id, tab }) {
  const session = useSession();
  const prop = useLoad(() => api.get(`/api/properties/${id}`), id);
  if (prop.loading) return <Loading />;
  if (prop.error) return <ErrorNotice error={prop.error} />;
  const p = prop.data;
  const canWrite = session.canWrite(p.entity_id);
  return (
    <>
      <a href="#/portfolio/properties" className="text-sm text-muted hover:text-ink">← Portfolio</a>
      <PageHeader
        title={p.name}
        subtitle={[p.address, p.postcode, NATIONS.find((n) => n.value === p.nation)?.label, p.strategy && p.strategy !== 'single_let' ? STRATEGIES.find((s) => s.value === p.strategy)?.label : null].filter(Boolean).join(' · ')}
        switcher={false}
        actions={<EntityChip id={p.entity_id} />}
      />
      {p.postcode && <div className="-mt-2 mb-4"><AreaFlags postcode={p.postcode} /></div>}
      <div className="mb-5">
        <Tabs tabs={session.isOwner?TABS:TABS.filter(t=>t.id!=='activity')} active={tab} onChange={(t) => navigate(`/property/${id}/${t}`)} />
      </div>
      {session.isOwner && <Journey p={p} activity={tab==='activity'}/>}
      {tab === 'overview' && <Overview p={p} canWrite={canWrite} reload={prop.reload} />}
      {tab === 'tenancy' && <Tenancy p={p} canWrite={canWrite} />}
      {tab === 'value' && <Value p={p} canWrite={canWrite} />}
      {tab === 'compliance' && <Compliance p={p} canWrite={canWrite} />}
      {tab === 'loans' && (
        <RecordSection title="Loans" subtitle="Mortgages and bridging on this property" path="loans" query={{ property_id: id }}
          fields={LOAN_FIELDS} defaults={{ property_id: id, entity_id: p.entity_id }} customType="loan" canWrite={canWrite} addLabel="Add loan" showCustom
          columns={[
            { key: 'lender', label: 'Lender', render: (l) => <div><div className="font-medium">{l.lender}</div><div className="text-xs text-muted">{l.product}</div></div> },
            { key: 'balance', label: 'Balance', align: 'right', render: (l) => money(l.balance) },
            { key: 'rate', label: 'Rate', align: 'right', render: (l) => (l.rate != null ? `${l.rate}%` : '—') },
            { key: 'fixed_until', label: 'Fixed until', render: (l) => (l.fixed_until ? <Tag tone={dueTone(l.fixed_until, 183)}>{dayMonth(l.fixed_until)}</Tag> : '—') },
            { key: 'pg', label: 'Guaranteed by', render: (l) => l.personal_guarantee_by?.join(', ') || '—' },
          ]} />
      )}
      {tab === 'insurance' && (
        <RecordSection title="Insurance" path="insurance" query={{ property_id: id }} fields={INSURANCE_FIELDS}
          defaults={{ property_id: id, entity_id: p.entity_id }} customType="insurance" canWrite={canWrite} addLabel="Add policy" showCustom
          columns={[
            { key: 'insurer', label: 'Insurer' },
            { key: 'renews_on', label: 'Renews', render: (x) => (x.renews_on ? <Tag tone={dueTone(x.renews_on, 45)}>{dayMonth(x.renews_on)}</Tag> : '—') },
            { key: 'premium', label: 'Premium', align: 'right', render: (x) => money(x.premium) },
            { key: 'sum_insured', label: 'Sum insured', align: 'right', render: (x) => (
              <span className={x.rebuild_cost && x.sum_insured && x.rebuild_cost > x.sum_insured ? 'font-medium text-rose-700' : ''}>{money(x.sum_insured)}</span>
            ) },
            { key: 'rebuild_cost', label: 'Rebuild cost', align: 'right', render: (x) => money(x.rebuild_cost) },
          ]} />
      )}
      {tab === 'money' && <Money p={p} />}
      {tab === 'invoices' && <InvoicesPanel entityId={p.entity_id} propertyId={p.id} propertyName={p.name} />}
      {tab === 'area' && <PropertyArea p={p} canWrite={canWrite} reload={prop.reload} />}
      {tab === 'sell' && (session.isOwner ? <SellOrHold p={p} /> : <Notice>Only owners can see sell or hold figures.</Notice>)}
      {tab === 'documents' && <AttachmentsPanel recordType="property" recordId={p.id} canWrite={canWrite} />}
    </>
  );
}

// Tenancy summary. The letting agent runs the tenancy; this is your record of it, used to check
// rent on statements and to remind you before the fixed term ends.
function tenancyFlags(t, alerts = {}) {
  const flags = [];
  if (t.status === 'ended') return flags;
  const protectDays = alerts.depositProtectDays ?? 30;
  if (Number(t.deposit) > 0 && !t.deposit_protected_on) {
    flags.push({ tone: t.start_on && daysSince(t.start_on) > protectDays ? 'danger' : 'warning', text: 'Deposit protection not recorded' });
  }
  if (Number(t.deposit) > 0 && !t.prescribed_info_on) flags.push({ tone: 'warning', text: 'Prescribed information date not recorded' });
  if (t.fixed_term_end && t.status === 'current' && daysUntil(t.fixed_term_end) <= (alerts.fixedTermEndingDays ?? 60)) {
    flags.push({ tone: dueTone(t.fixed_term_end, 30), text: `Fixed term ${daysUntil(t.fixed_term_end) < 0 ? 'ended' : 'ends'} ${dayMonth(t.fixed_term_end)}: renew, go periodic or review the rent` });
  }
  return flags;
}
const daysSince = (iso) => -daysUntil(iso);

function Tenancy({ p, canWrite }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const agents = useLoad(() => api.get('/api/contacts', { kind: 'Letting agent', sort: 'name' }), 'agents');
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const alerts = settings.data?.tenancy_alerts || {};
  const freq = (v) => RENT_FREQUENCIES.find((f) => f.value === v)?.label.toLowerCase() || v;
  return (
    <RecordSection title="Tenancies" subtitle="Checked against agent statements"
      path="tenancies" query={{ property_id: p.id, sort: 'start_on', dir: 'desc' }} fields={tenancyFields(lists.data?.deposit_schemes || [], agents.data || [])}
      defaults={{ property_id: p.id, status: 'current', rent_frequency: 'monthly', agent_contact_id: p.letting_agent_id || '' }} customType="tenancy"
      canWrite={canWrite} addLabel="Add tenancy" showCustom
      columns={[
        { key: 'tenants', label: 'Tenants', render: (t) => (
          <div>
            <div className="font-medium">{t.tenants?.join(', ') || 'Not named'}</div>
            <div className="mt-1 flex flex-wrap gap-1">{tenancyFlags(t, alerts).map((f) => <Tag key={f.text} tone={f.tone}>{f.text}</Tag>)}</div>
          </div>
        ) },
        { key: 'status', label: 'Status', render: (t) => <Tag tone={t.status === 'ended' ? 'neutral' : 'success'}>{t.status}</Tag> },
        { key: 'term', label: 'Term', render: (t) => `${t.start_on ? dayMonth(t.start_on) : '?'} to ${t.ended_on ? dayMonth(t.ended_on) : t.fixed_term_end ? dayMonth(t.fixed_term_end) : 'rolling'}` },
        { key: 'rent', label: 'Rent', align: 'right', render: (t) => (t.rent == null ? '—' : <div>{money(t.rent)} <span className="text-xs text-muted">{freq(t.rent_frequency)}</span>{t.rent_frequency !== 'monthly' && <div className="text-xs text-muted">{money(monthlyRent(t))} a month</div>}</div>) },
        { key: 'deposit', label: 'Deposit', align: 'right', render: (t) => (t.deposit == null ? '—' : <div>{money(t.deposit)}<div className="text-xs text-muted">{t.deposit_scheme || ''}</div></div>) },
      ]} />
  );
}

const SOURCES = [['surveyor', 'Surveyor / RICS'], ['lender', 'Lender valuation'], ['agent', 'Estate agent'], ['estimate', 'Own estimate'], ['index', 'House price index'], ['purchase', 'Purchase price']];

// Value over time, equity, LTV and capital gains base cost.
function Value({ p, canWrite }) {
  const nw = useLoad(() => api.get('/api/reports/net-worth', { entity_id: p.entity_id }), `nw${p.id}`);
  const x = nw.data?.entities?.[0]?.properties?.find((r) => r.property_id === p.id);
  return (
    <div className="space-y-3 sm:space-y-4">
      {nw.error && <ErrorNotice error={nw.error} />}
      {x && (
        <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
          <Stat dark label="Value" value={money(x.value)} hint={x.valueSource ? `${x.valueSource}, ${dayMonth(x.valuedOn)}` : 'Add a valuation or the purchase price'} />
          <Stat label="Equity" value={money(x.equity)} hint={`Borrowing ${money(x.debt)}`} />
          <Stat label="Loan to value" value={x.ltv != null ? `${x.ltv}%` : '—'} hint={x.ltv != null && x.ltv > 75 ? 'Above 75%: fewer remortgage options' : 'Of current value'} />
          <Stat label="Capital gains base cost" value={money(x.baseCost)} hint={x.baseCost != null ? `Gain if sold at value ${money(x.gain)}` : 'Add the purchase price (Overview › Edit)'} />
        </div>
      )}
      <RecordSection title="Valuations" subtitle="Latest drives equity and LTV" path="valuations"
        query={{ property_id: p.id, sort: 'valued_on', dir: 'desc' }} defaults={{ property_id: p.id, valued_on: todayIso(), source: 'estimate' }} canWrite={canWrite}
        addLabel="Add valuation" onChange={nw.reload}
        fields={[
          { key: 'valued_on', label: 'Date', type: 'date', required: true },
          { key: 'amount', label: 'Value (£)', type: 'money', required: true },
          { key: 'source', label: 'Source', type: 'select', options: SOURCES.map(([value, label]) => ({ value, label })) },
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ]}
        columns={[
          { key: 'valued_on', label: 'Date', render: (v) => dayMonth(v.valued_on) },
          { key: 'amount', label: 'Value', align: 'right', render: (v) => money(v.amount) },
          { key: 'source', label: 'Source', render: (v) => SOURCES.find(([k]) => k === v.source)?.[1] || v.source },
          { wrap: true, className: 'min-w-[200px]', key: 'notes', label: 'Notes', render: (v) => v.notes || '—' },
        ]} />
      {x && (
        <Card title="Base cost for capital gains" subtitle="Working figure, check with your accountant">
          <Row label="Purchase price" value={money(p.purchase_price)} />
          <Row label="Buying costs (stamp duty, legal, survey)" value={money(p.purchase_costs)} />
          <Row label="Capital spend in the ledger" value={money(x.capitalSpend)} />
          <Row label="Base cost" value={money(x.baseCost)} strong />
        </Card>
      )}
    </div>
  );
}

function Overview({ p, canWrite, reload }) {
  const session = useSession();
  const defs = useFieldDefs('property');
  const history = useLoad(() => api.get('/api/property-ownership', { property_id: p.id, sort: 'owned_from' }), p.id);
  const agent = useLoad(() => (p.letting_agent_id ? api.get(`/api/contacts/${p.letting_agent_id}`) : Promise.resolve(null)), p.letting_agent_id || 'none');
  const [editing, setEditing] = useState(false);
  const [transferring, setTransferring] = useState(false);
  return (
    <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-3 sm:space-y-4">
        <Card title="Details" actions={canWrite && <Button onClick={() => setEditing(true)}>Edit</Button>}>
          <Row label="Address" value={p.address || '—'} />
          <Row label="Postcode" value={p.postcode || '—'} />
          <Row label="Tenure" value={p.tenure || '—'} />
          <Row label="Strategy" value={STRATEGIES.find((s) => s.value === (p.strategy || 'single_let'))?.label} />
          <Row label="Status" value={p.status} />
          <Row label="Bought" value={dayMonth(p.acquired_on)} />
          <Row label="Purchase price" value={money(p.purchase_price)} />
          <Row label="UPRN" value={p.uprn || '—'} />
          <Row label="Letting agent" value={agent.data ? <a className="text-teal underline" href={`#/contact/${agent.data.id}`}>{agent.data.company || agent.data.name}</a> : p.letting_agent_id ? '…' : 'Not set'} />
          {(defs.data || []).filter((d) => !d.archived).map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, p.custom?.[d.key])} />)}
        </Card>
      </div>
      <div className="space-y-3 sm:space-y-4">
        <AgentCard p={p} agent={agent.data} canWrite={canWrite} onSet={() => setEditing(true)} />
        <Card title="Ownership history" subtitle="Money is booked to whoever owned the property on the day" actions={session.isOwner && <Button size="sm" onClick={() => setTransferring(true)}>Transfer</Button>}>
          <ErrorNotice error={history.error} />
          {(history.data || []).map((h) => (
            <div key={h.id} className="flex items-center justify-between gap-2 border-t border-line py-2 text-sm first:border-t-0">
              <EntityChip id={h.entity_id} />
              <span className="text-muted">{h.owned_from === '1900-01-01' ? 'from the start' : dayMonth(h.owned_from)} – {h.owned_to ? dayMonth(h.owned_to) : 'now'}</span>
            </div>
          ))}
        </Card>
      </div>
      {editing && <EditPropertyModal p={p} defs={defs.data} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {transferring && <TransferModal p={p} onClose={() => setTransferring(false)} onSaved={() => { setTransferring(false); reload(); history.reload(); }} />}
    </div>
  );
}

const FREE_MAIL = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'btinternet.com', 'aol.com'];
const emailWhen = (ts) => new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' });

/** The property's letting agent and every email recorded from them (anyone at their domain). */
function AgentCard({ p, agent, canWrite, onSet }) {
  const session = useSession();
  const at = String(agent?.email || '').toLowerCase().split(/[,;\s]+/)[0].split('@')[1] || '';
  // A personal mailbox domain would pull in everyone's mail, so fall back to this contact only.
  const domain = FREE_MAIL.includes(at) ? '' : at;
  const [mine, setMine] = useState(false);
  const emails = useLoad(
    () => (agent && session.isOwner ? api.get('/api/email', { ...(domain ? { domain } : { contact_id: agent.id }), ...(mine ? { property_id: p.id } : {}), limit: 50 }) : Promise.resolve([])),
    `${agent?.id}:${domain}:${mine}`,
  );
  if (!p.letting_agent_id) {
    return (
      <Card title="Letting agent">
        <p className="text-sm text-muted">Not set.</p>
        {canWrite && <Button size="sm" className="mt-3" onClick={onSet}>Set agent</Button>}
      </Card>
    );
  }
  if (!agent) return <Card title="Letting agent"><Loading /></Card>;
  return (
    <Card title="Letting agent" actions={canWrite && <Button size="sm" variant="ghost" onClick={onSet}>Change</Button>}>
      <a href={`#/contact/${agent.id}`} className="font-medium text-teal hover:underline">{agent.company || agent.name}</a>
      <div className="mt-1 text-sm text-muted">{[agent.company ? agent.name : null, agent.email, agent.phone].filter(Boolean).join(' · ')}</div>
      {session.isOwner && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Emails</h3>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> This property only
            </label>
          </div>
          <ErrorNotice error={emails.error} onRetry={emails.reload} />
          {emails.loading ? <Loading /> : (emails.data || []).length === 0 ? <p className="text-sm text-muted">No emails recorded.</p> : (
            <ul className="max-h-96 divide-y divide-line overflow-y-auto">
              {emails.data.map((e) => (
                <li key={e.id}>
                  <a href={`#/email/${e.id}`} className="block py-2 text-sm hover:bg-paper">
                    <div className="flex justify-between gap-2">
                      <span className="truncate font-medium">{e.subject || '(no subject)'}</span>
                      <span className="shrink-0 text-xs text-muted">{emailWhen(e.received_at)}</span>
                    </div>
                    <div className="truncate text-xs text-muted">
                      {e.direction === 'out' ? 'To them' : e.from_name || e.from_address}{e.property_id && e.property_id !== p.id ? ` · ${e.property_name}` : ''}
                    </div>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function EditPropertyModal({ p, defs, onClose, onSaved }) {
  const [form, setForm] = useState({ name: p.name, address: p.address || '', postcode: p.postcode || '', nation: p.nation, tenure: p.tenure || '', strategy: p.strategy || 'single_let', status: p.status, acquired_on: p.acquired_on || '', uprn: p.uprn || '', purchase_price: p.purchase_price ?? '', purchase_costs: p.purchase_costs ?? '', letting_agent_id: p.letting_agent_id || '', custom: p.custom || {} });
  const agents = useLoad(() => api.get('/api/contacts', { kind: 'Letting agent', sort: 'name', limit: 500 }), 'agents');
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    try {
      await api.patch(`/api/properties/${p.id}`, { ...form, letting_agent_id: form.letting_agent_id || null, acquired_on: form.acquired_on || null, purchase_price: form.purchase_price === '' ? null : Number(form.purchase_price), purchase_costs: form.purchase_costs === '' ? null : Number(form.purchase_costs) });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open wide title="Edit property" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save}>Save</Button></>}>
      <div className="space-y-4">
        <ErrorNotice error={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput label="Short name" value={form.name} onChange={(v) => set({ name: v })} />
          <TextInput label="Address" value={form.address} onChange={(v) => set({ address: v })} />
          <TextInput label="Postcode" value={form.postcode} onChange={(v) => set({ postcode: v.toUpperCase() })} />
          <Select label="Nation" value={form.nation} onChange={(v) => set({ nation: v })} options={NATIONS} />
          <TextInput label="Tenure" value={form.tenure} onChange={(v) => set({ tenure: v })} />
          <Select label="Strategy" hint="Decides which compliance checks apply" value={form.strategy} onChange={(v) => set({ strategy: v })} options={STRATEGIES} />
          <Select label="Status" value={form.status} onChange={(v) => set({ status: v })} options={['owned', 'refurb', 'let', 'void', 'for_sale', 'sold'].map((s) => ({ value: s, label: s.replace('_', ' ') }))} />
          <TextInput label="Bought on" type="date" value={form.acquired_on} onChange={(v) => set({ acquired_on: v })} />
          <TextInput label="UPRN" value={form.uprn} onChange={(v) => set({ uprn: v })} />
          <Select label="Letting agent" hint={agents.data?.length ? null : 'Add a contact with type Letting agent first'} value={form.letting_agent_id} onChange={(v) => set({ letting_agent_id: v })}
            options={[{ value: '', label: 'None' }, ...(agents.data || []).map((c) => ({ value: c.id, label: c.company ? `${c.company} (${c.name})` : c.name }))]} />
          <TextInput label="Purchase price (£)" inputMode="decimal" value={form.purchase_price} onChange={(v) => set({ purchase_price: v.replace(/[^0-9.]/g, '') })} />
          <TextInput label="Buying costs (£)" hint="Stamp duty, legal, survey" inputMode="decimal" value={form.purchase_costs} onChange={(v) => set({ purchase_costs: v.replace(/[^0-9.]/g, '') })} />
        </div>
        <CustomFieldInputs defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      </div>
    </Modal>
  );
}

function TransferModal({ p, onClose, onSaved }) {
  const { entities } = useSession();
  const others = entities.filter((e) => e.id !== p.entity_id);
  const [entityId, setEntityId] = useState(others[0]?.id || '');
  const [date, setDate] = useState(todayIso());
  const [error, setError] = useState(null);
  const save = async () => {
    try {
      await api.post(`/api/properties/${p.id}/transfer`, { entity_id: entityId, date });
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Modal open title="Transfer to another entity" onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={!entityId}>Transfer</Button></>}>
      <div className="space-y-3">
        <ErrorNotice error={error} />
        <Notice tone="warning">Stamp duty and CGT may apply. Past records stay with the old owner.</Notice>
        <Select label="New owner" value={entityId} onChange={setEntityId} options={others.map((e) => ({ value: e.id, label: e.name }))} />
        <TextInput label="From" type="date" value={date} onChange={setDate} />
      </div>
    </Modal>
  );
}

function Compliance({ p, canWrite }) {
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const [error, setError] = useState(null);
  const [key, setKey] = useState(0);
  const rules = rulesFor(settings.data?.compliance_rules, p);
  const items = useLoad(() => api.get('/api/compliance', { property_id: p.id }), `${p.id}:${key}`);
  const missing = rules.filter((r) => !(items.data || []).some((i) => i.rule_key === r.key));
  const addStandard = async () => {
    setError(null);
    try {
      for (const r of missing) await api.post('/api/compliance', { property_id: p.id, rule_key: r.key, status: 'missing' });
      setKey((k) => k + 1);
    } catch (e) {
      setError(e);
    }
  };
  const label = (k) => rules.find((r) => r.key === k)?.label ?? k;
  return (
    <div className="space-y-4">
      <ErrorNotice error={error || settings.error} />
      {canWrite && missing.length > 0 && items.data && (
        <Notice tone="warning">
          {missing.length} standard check{missing.length > 1 ? 's' : ''} for {NATIONS.find((n) => n.value === p.nation)?.label} not recorded yet: {missing.map((m) => m.label).join(', ')}.{' '}
          <button type="button" className="font-semibold underline" onClick={addStandard}>Add them</button>
        </Notice>
      )}
      <RecordSection key={key} title="Compliance" subtitle="Rules and intervals are set in Settings > Rules" path="compliance" query={{ property_id: p.id, sort: 'next_due' }}
        fields={complianceFields(rules)} defaults={{ property_id: p.id }} canWrite={canWrite} addLabel="Add check"
        columns={[
          { key: 'rule_key', label: 'Check', render: (c) => <span className="font-medium">{label(c.rule_key)}</span> },
          { key: 'last_done', label: 'Last done', render: (c) => dayMonth(c.last_done) },
          { key: 'next_due', label: 'Next due', render: (c) => (c.next_due ? <Tag tone={dueTone(c.next_due)}>{dueLabel(c.next_due)}</Tag> : '—') },
          { key: 'status', label: 'Status', render: (c) => <Tag tone={c.status === 'ok' ? 'success' : c.status === 'missing' ? 'danger' : 'neutral'}>{c.status.replace('_', ' ')}</Tag> },
        ]} />
    </div>
  );
}

// Money for one property comes from the books (FreeAgent for connected entities). Read-only:
// change it in FreeAgent. Link the property to its FreeAgent property/project in Settings > FreeAgent.
function Money({ p }) {
  const year = taxYear(todayIso());
  const books = useLoad(() => api.get('/api/reports/books', { entity_id: p.entity_id, tax_year: year.start.slice(0, 4) }), `books-${p.id}`);
  const lines = useLoad(() => api.get('/api/ledger', { property_id: p.id, sort: 'date', dir: 'desc', limit: 2000 }), p.id);
  const fromFa = (books.data?.connected || []).some((c) => c.entity_id === p.entity_id);
  const rows = (lines.data || []).filter((l) => !fromFa || l.source === 'freeagent' || l.entity_id !== p.entity_id);
  const mine = books.data?.properties?.find((x) => x.property_id === p.id) || { income: 0, costs: 0 };
  const capital = rows.filter((l) => l.capital_or_revenue === 'capital').reduce((t, l) => t - l.amount, 0);
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={`Income ${year.label}`} value={money(mine.income)} />
        <Stat label={`Running costs ${year.label}`} value={money(mine.costs)} />
        <Stat label="Capital spent (all time)" value={money(capital)} hint="Adds to the base cost for capital gains" />
      </div>
      <Card padded={false}>
        <TableHeader title="Money in and out" subtitle={fromFa ? 'From FreeAgent. Change lines there.' : 'From posted agent statements. Connect FreeAgent in Settings to use your books.'} />
        <Table rows={rows} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">{fromFa ? 'No FreeAgent lines on this property. Link it to its FreeAgent property or project in Settings › FreeAgent.' : 'Nothing recorded yet.'}</p>}
          columns={[
            { key: 'date', label: 'Date', render: (l) => dayMonth(l.date) },
            { key: 'category', label: 'Category' },
            { key: 'description', label: 'Description' },
            { key: 'capital_or_revenue', label: 'Type', render: (l) => (l.capital_or_revenue === 'capital' ? <Tag>capital</Tag> : '—') },
            { key: 'entity_id', label: 'Booked to', render: (l) => <EntityChip id={l.entity_id} /> },
            { key: 'amount', label: 'Amount', align: 'right', render: (l) => <span className={l.amount < 0 ? 'text-ink' : 'text-teal'}>{money(l.amount)}</span> },
          ]} />
      </Card>
    </div>
  );
}

export { tenancyFlags };
export { Stat };

/** UK tax year containing `iso`: 6 April to 5 April. */
export function taxYear(iso) {
  const y = Number(iso.slice(0, 4));
  const startYear = iso.slice(5) >= '04-06' ? y : y - 1;
  return { start: `${startYear}-04-06`, end: `${startYear + 1}-04-05`, label: `${startYear}/${String(startYear + 1).slice(2)}` };
}

