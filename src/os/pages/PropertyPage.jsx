import { emailText } from '../../lib/emailView.js';
import { fixedTermsApply } from '../../lib/rentalLaw.js';
import { tenancyFlags } from '../summaries.js';
import PropertyPlan from '../plan/PropertyPlan.jsx';
import RecordRecipe from '../components/RecordRecipe.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Button, Card, Modal, Notice, Row, Sections, Segmented, Select, Stat, Tabs, Tag, TextInput, cx, IconButton, TextButton, BackLink, Heading, Caret, Input } from '../../components/ui.jsx';
import { lookupPostcode } from '../../lib/data/postcodes.js';
import { navigate } from '../../router.js';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { api, openAttachment, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { CustomFieldInputs, EntityChip, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader, formatCustom, useFieldDefs } from '../components.jsx';
import DriveFiles from '../DriveFiles.jsx';
import { RecordModal, RecordSection } from '../records.jsx';
import { HOME_FIELDS, INSURANCE_FIELDS, LOAN_FIELDS, RENT_FREQUENCIES, complianceFields, money, monthlyRent, tenancyFields } from '../fields.js';
import { AreaFlags } from './PlanningPage.jsx';
import { WhatToDo } from './AdvicePage.jsx';
import { PROPERTY_TABS, findSection, tabsFor } from '../../lib/pageSections.js';
import { PropertyArea } from './AreaPage.jsx';
import { HomeDetails, PropertyProjects, ServiceCharges, TenancyStatus } from '../components/PropertyFacts.jsx';
import { useBooks } from './Books.jsx';
import { useFinancePeriod } from '../components/FinancePeriod.jsx';
import { InvoicesPanel } from './Invoices.jsx';
import { STRATEGIES, rulesFor, NATIONS, dayMonth, daysUntil, dueLabel, dueTone, todayIso } from '../format.js';

import { PropertyRentalRules } from './RentalRulesPage.jsx';
import { Journey } from './Investor.jsx';
import { TranscriptModal, formatLondonDateTime } from '../components/CallsInbox.jsx';

export { tenancyFlags };
export default function PropertyPage({ id, tab }) {
  return (
    <RequireServer title="Property">
      <Property id={id} address={tab} />
    </RequireServer>
  );
}

function Property({ id, address }) {
  const session = useSession();
  const prop = useLoad(() => api.get(`/api/properties/${id}`), id);
  if (prop.loading) return <Loading />;
  if (prop.error) return <ErrorNotice error={prop.error} />;
  const p = prop.data;
  const canWrite = session.canWrite(p.entity_id);
  const tabs = tabsFor(PROPERTY_TABS, session.isOwner);
  const { tab, section } = findSection(tabs, address);
  const parts = {
    overview: () => <Overview p={p} canWrite={canWrite} reload={prop.reload} />,
    projects: () => <PropertyProjects p={p} />,
    'service-charges': () => <ServiceCharges p={p} canWrite={canWrite} />,
    'floor-plan': () => <PropertyPlan property={p} canWrite={canWrite} />,
    area: () => <PropertyArea p={p} canWrite={canWrite} reload={prop.reload} />,
    tenancy: () => <><Tenancy p={p} canWrite={canWrite} />{p.nation === 'england' && <PropertyRentalRules propertyId={p.id} />}</>,
    compliance: () => <Compliance p={p} canWrite={canWrite} />,
    maintenance: () => <PropertyPlan property={p} canWrite={canWrite} historyOnly />,
    money: () => <Money p={p} />,
    sell: () => <WhatToDo p={p} />,
    value: () => <Value p={p} canWrite={canWrite} />,
    loans: () => (
        <RecordSection title="Loans" path="loans" query={{ property_id: id }}
          fields={LOAN_FIELDS} defaults={{ property_id: id, entity_id: p.entity_id }} customType="loan" canWrite={canWrite} addLabel="Add loan" showCustom
          columns={[
            { key: 'lender', label: 'Lender', render: (l) => <div><div className="font-medium">{l.lender}</div><div className="text-xs text-muted">{l.product}</div></div> },
            { key: 'balance', label: 'Balance', align: 'right', render: (l) => money(l.balance) },
            { key: 'rate', label: 'Rate', align: 'right', render: (l) => (l.rate != null ? `${l.rate}%` : '—') },
            { key: 'fixed_until', label: 'Fixed until', render: (l) => (l.fixed_until ? <Tag tone={dueTone(l.fixed_until, 183)}>{dayMonth(l.fixed_until)}</Tag> : '—') },
            { key: 'pg', label: 'Guaranteed by', render: (l) => l.personal_guarantee_by?.join(', ') || '—' },
          ]} />
    ),
    insurance: () => (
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
    ),
    invoices: () => (
        <InvoicesPanel entityId={p.entity_id} propertyId={p.id} propertyName={p.name} />
    ),
    documents: () => <DriveFiles recordType="property" recordId={p.id} canWrite={canWrite} />,
    emails: () => <PropertyEmails p={p} />,
    activity: () => <><Journey p={p} /><PropertyLogCard propertyId={p.id} /></>,
  };
  return (
    <>
      <BackLink className="lg:hidden" href="#/portfolio/properties">Portfolio</BackLink>
      <PageHeader
        title={p.name}
        subtitle={[p.address, p.postcode, NATIONS.find((n) => n.value === p.nation)?.label, p.strategy && p.strategy !== 'single_let' ? STRATEGIES.find((s) => s.value === p.strategy)?.label : null].filter(Boolean).join(' · ')}
        switcher={false}
        actions={<><EntityChip id={p.entity_id} /><RecordRecipe type="property" record={p}/></>}
      />
      {tab.id !== 'maintenance' && p.postcode && <div className="-mt-1.5 mb-3"><AreaFlags postcode={p.postcode} /></div>}
      <div className="mb-3">
        <Tabs tabs={tabs} active={tab.id} onChange={(t) => navigate(`/property/${id}/${t}`)} />
      </div>
      <Sections key={tab.id} name={`property:${tab.id}`} sections={tab.sections} wanted={section}>{(part) => parts[part]()}</Sections>
    </>
  );
}

function Tenancy({ p, canWrite }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const agents = useLoad(() => api.get('/api/contacts', { kind: 'Letting agent', sort: 'name' }), 'agents');
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const alerts = settings.data?.tenancy_alerts || {};
  const freq = (v) => RENT_FREQUENCIES.find((f) => f.value === v)?.label.toLowerCase() || v;
  return (
    <div className="space-y-3 sm:space-y-4">
    <RecordSection title="Tenancies" info="Checked against agent statements"
      path="tenancies" query={{ property_id: p.id, sort: 'start_on', dir: 'desc' }} fields={tenancyFields(lists.data?.deposit_schemes || [], agents.data || [])}
      defaults={{ property_id: p.id, status: 'current', rent_frequency: 'monthly', agent_contact_id: p.letting_agent_id || '' }} customType="tenancy"
      canWrite={canWrite} addLabel="Add tenancy" showCustom
      columns={[
        { key: 'tenants', label: 'Tenants', render: (t) => (
          <div>
            <div className="font-medium">{t.tenants?.join(', ') || 'Not named'}</div>
            <div className="mt-1 flex flex-wrap gap-1">{tenancyFlags(t, alerts, p.nation).map((f) => <Tag key={f.text} tone={f.tone}>{f.text}</Tag>)}</div>
          </div>
        ) },
        { key: 'status', label: 'Status', render: (t) => <Tag tone={t.status === 'ended' ? 'neutral' : 'success'}>{t.status}</Tag> },
        { key: 'term', label: 'Term', render: (t) => `${t.start_on ? dayMonth(t.start_on) : '?'} to ${t.ended_on ? dayMonth(t.ended_on) : t.fixed_term_end && fixedTermsApply(p.nation, todayIso()) ? dayMonth(t.fixed_term_end) : 'rolling'}` },
        { key: 'rent', label: 'Rent', align: 'right', render: (t) => (t.rent == null ? '—' : <div>{money(t.rent)} <span className="text-xs text-muted">{freq(t.rent_frequency)}</span>{t.rent_frequency !== 'monthly' && <div className="text-xs text-muted">{money(monthlyRent(t))} a month</div>}</div>) },
        { key: 'deposit', label: 'Deposit', align: 'right', render: (t) => (t.deposit == null ? '—' : <div>{money(t.deposit)}<div className="text-xs text-muted">{t.deposit_scheme || ''}</div></div>) },
      ]} />
    <RecordSection title="Condition visits" info="While there is no active tenancy, Today reminds you to visit. Settings › Rules sets how often"
      path="property-visits" query={{ property_id: p.id, sort: 'visited_on', dir: 'desc' }} defaults={{ property_id: p.id, visited_on: todayIso() }}
      canWrite={canWrite} addLabel="Record visit" empty="No visits recorded."
      fields={[
        { key: 'visited_on', label: 'Date', type: 'date', required: true },
        { key: 'notes', label: 'What you found', type: 'textarea' },
      ]}
      columns={[
        { key: 'visited_on', label: 'Date', render: (v) => dayMonth(v.visited_on) },
        { wrap: true, className: 'min-w-[200px]', key: 'notes', label: 'What you found', render: (v) => v.notes || '—' },
      ]} />
    </div>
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
      <RecordSection title="Valuations" info="Latest drives equity and LTV" path="valuations"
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
        <Card title="Base cost for capital gains" info="Working figure, check with your accountant">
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
        <TenancyStatus p={p} />
        <HomeDetails p={p} actions={canWrite && <Button onClick={() => setEditing(true)}>Edit</Button>} />
        <Card title="Address and purchase" actions={canWrite && <Button onClick={() => setEditing(true)}>Edit</Button>}>
          <Row label="Address" value={p.address || '—'} />
          <Row label="Postcode" value={p.postcode || '—'} />
          <Row label="Tenure" value={p.tenure || '—'} />
          <Row label="Strategy" value={STRATEGIES.find((s) => s.value === (p.strategy || 'single_let'))?.label} />
          <Row label="Status" value={p.status} />
          <Row label="Bought" value={dayMonth(p.acquired_on)} />
          <Row label="Purchase price" value={money(p.purchase_price)} />
          <Row label="UPRN" value={p.uprn || '—'} />
          <Row label="Letting agent" value={agent.data ? <a className="text-brand underline" href={`#/contact/${agent.data.id}`}>{agent.data.company || agent.data.name}</a> : p.letting_agent_id ? '…' : 'Not set'} />
          <Row label="Calendar" value={p.calendar_target === 'personal' ? 'Personal' : p.calendar_target === 'work' ? 'Work' : 'Default'} />
          {(defs.data || []).filter((d) => !d.archived).map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, p.custom?.[d.key])} />)}
        </Card>
        <PropertyPhotos key={p.photo_id || 'none'} p={p} canWrite={canWrite} reload={reload} />
        <PropertyLogCard propertyId={p.id} />
      </div>
      <div className="space-y-3 sm:space-y-4">
        <MainPhotoCard p={p} canWrite={canWrite} reload={reload} />
        <PropertyMapCard p={p} />
        <AgentCard p={p} agent={agent.data} canWrite={canWrite} onSet={() => setEditing(true)} />
        <Card title="Ownership history" info="Money is booked to whoever owned the property on the day" actions={session.isOwner && <Button size="sm" onClick={() => setTransferring(true)}>Transfer</Button>}>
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

function PropertyEmails({ p }) {
  const emails = useLoad(() => api.get('/api/email', { property_id: p.id, limit: 200 }), `prop-emails-${p.id}`);
  const [filter, setFilter] = useState('all');
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState({});
  const [bodies, setBodies] = useState({});

  const rows = useMemo(() => {
    const list = emails.data || [];
    const term = q.trim().toLowerCase();
    return list.filter((e) => {
      if (filter === 'in' && e.direction === 'out') return false;
      if (filter === 'out' && e.direction !== 'out') return false;
      if (filter === 'attention' && !(e.needs_attention && !e.resolved)) return false;
      if (term) {
        const hay = [
          e.subject,
          e.from_name,
          e.from_address,
          ...(e.to_addresses || []),
          e.snippet,
          ...(e.tags || []),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [emails.data, filter, q]);

  const toggleExpand = async (e) => {
    const next = !expanded[e.id];
    setExpanded((prev) => ({ ...prev, [e.id]: next }));
    if (next && !bodies[e.id]) {
      try {
        const detail = await api.get(`/api/email/${e.id}`);
        setBodies((prev) => ({ ...prev, [e.id]: detail?.email?.body_text ?? e.snippet ?? '' }));
      } catch {
        setBodies((prev) => ({ ...prev, [e.id]: e.snippet ?? '' }));
      }
    }
  };

  return (
    <Card
      padded={false}
      className="[&>header]:px-4 [&>header]:pt-3"
      title="Emails"
      subtitle={`Linked to ${p.name}`}
      actions={<a href="#/email" className="text-xs font-medium text-brand hover:underline">Open Email</a>}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 sm:px-4">
        <Input
          type="search"
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
          placeholder="Search property emails"
          aria-label="Search property emails"
          className="min-w-[180px] flex-1"
        />
        <Segmented
          size="sm"
          label="Email filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'in', label: 'Received' },
            { value: 'out', label: 'Sent' },
            { value: 'attention', label: 'Needs attention' },
          ]}
        />
      </div>
      <div className="px-3 sm:px-4"><ErrorNotice error={emails.error} onRetry={emails.reload} /></div>
      {emails.loading ? (
        <Loading />
      ) : rows.length === 0 ? (
        <p className="p-4 text-center text-sm text-muted">
          {(emails.data || []).length ? 'No emails match these filters.' : 'No emails linked to this property yet.'}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((e) => {
            const isOpen = !!expanded[e.id];
            const attentionActive = Boolean(e.needs_attention && !e.resolved);
            const urgent = attentionActive && e.attention_level === 'urgent';
            return (
              <li key={e.id} className={cx('px-3 py-2.5 sm:px-4', urgent ? 'border-l-4 border-l-rose-500 bg-rose-50/30' : attentionActive ? 'border-l-4 border-l-amber-400 bg-amber-50/20' : '')}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button type="button" onClick={() => toggleExpand(e)} aria-expanded={isOpen} className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-ink">{e.subject || '(no subject)'}</span>
                      <Tag tone={e.direction === 'out' ? 'accent' : 'neutral'}>{e.direction === 'out' ? 'Sent' : 'Received'}</Tag>
                      {attentionActive && (
                        <Tag tone={urgent ? 'danger' : 'warning'} title={e.attention_reason || ''}>
                          {urgent ? 'Urgent' : 'Needs attention'}
                        </Tag>
                      )}
                      {e.status === 'done' && <Tag tone="success">Done</Tag>}
                      {e.files > 0 && <Tag>{e.files} file{e.files === 1 ? '' : 's'}</Tag>}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted">
                      {e.direction === 'out' ? `To ${(e.to_addresses || []).join(', ')}` : (e.from_name || e.from_address)}
                      {' · '}{emailWhen(e.received_at)}
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => toggleExpand(e)}>
                      {isOpen ? 'Hide' : 'Preview'}
                    </Button>
                    <a href={`#/email/${e.id}`} className="text-xs font-medium text-brand hover:underline">
                      Open
                    </a>
                  </div>
                </div>
                {isOpen && (
                  <div className="mt-2 rounded-lg border border-line bg-paper p-2.5 text-xs text-ink">
                    <p className="whitespace-pre-wrap break-words leading-relaxed">
                      {emailText(bodies[e.id] ?? e.snippet) || '(no message text)'}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

const LOG_ENTRY_TONE = {
  urgent: 'danger',
  alert: 'danger',
  warning: 'warning',
  call: 'accent',
  recipe: 'accent',
  sms: 'neutral',
  email: 'neutral',
  note: 'neutral',
};

function PropertyLogCard({ propertyId }) {
  const log = useLoad(
    () =>
      api.get(`/api/properties/${propertyId}/log`).catch((e) => {
        if (e?.status === 404 || e?.status === 403) return [];
        throw e;
      }),
    `property-log-${propertyId}`,
  );
  const [openCallId, setOpenCallId] = useState(null);
  const entries = Array.isArray(log.data) ? log.data : [];

  return (
    <>
      <Card title="Property log">
        <ErrorNotice error={log.error} onRetry={log.reload} />
        {log.loading ? (
          <Loading />
        ) : entries.length === 0 ? (
          <p className="text-sm text-muted">No automated recipe or call log entries yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {entries.map((entry) => (
              <li key={entry.id} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag tone={LOG_ENTRY_TONE[entry.entry_type] || 'neutral'}>
                      {String(entry.entry_type || 'note').replace(/_/g, ' ')}
                    </Tag>
                    {entry.created_by && (
                      <span className="text-xs text-muted">by {entry.created_by}</span>
                    )}
                  </div>
                  <span className="text-xs tabular-nums text-muted">
                    {formatLondonDateTime(entry.created_at)}
                  </span>
                </div>
                {entry.text && (
                  <p className="whitespace-pre-wrap text-sm text-ink">{entry.text}</p>
                )}
                {(entry.run_id || entry.call_id) && (
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {entry.run_id && (
                      <a
                        href={`#/recipes/runs/${encodeURIComponent(entry.run_id)}`}
                        className="font-medium text-brand hover:underline"
                      >
                        View recipe run
                      </a>
                    )}
                    {entry.call_id && (
                      <TextButton
                        onClick={() => setOpenCallId(entry.call_id)}
                      >
                        Open call transcript
                      </TextButton>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {openCallId && (
        <TranscriptModal
          callId={openCallId}
          onClose={() => setOpenCallId(null)}
          onChanged={log.reload}
        />
      )}
    </>
  );
}

const OSM_TILES = import.meta.env.VITE_DEAL_MAP_TILES || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

function PropertyMapCard({ p }) {
  const [state, setState] = useState({ status: p.postcode ? 'loading' : 'missing', loc: null, error: '' });
  const [tileError, setTileError] = useState(false);
  const elRef = useRef(null);

  useEffect(() => {
    const pc = (p.postcode || '').trim();
    if (!pc) {
      setState({ status: 'missing', loc: null, error: '' });
      return undefined;
    }
    const ctrl = new AbortController();
    setState({ status: 'loading', loc: null, error: '' });
    setTileError(false);
    lookupPostcode(pc, { signal: ctrl.signal })
      .then((loc) => {
        if (ctrl.signal.aborted) return;
        if (!loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lon)) {
          setState({ status: 'error', loc: null, error: `Postcode “${pc}” was not found.` });
        } else {
          setState({ status: 'ready', loc, error: '' });
        }
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        setState({ status: 'error', loc: null, error: e.message || 'Could not reach postcodes.io.' });
      });
    return () => ctrl.abort();
  }, [p.postcode]);

  useEffect(() => {
    if (state.status !== 'ready' || !state.loc || !elRef.current) return undefined;
    const { lat, lon, postcode } = state.loc;
    const map = L.map(elRef.current, {
      center: [lat, lon],
      zoom: 15,
      scrollWheelZoom: false,
      attributionControl: true,
      fadeAnimation: false,
    });
    const tiles = L.tileLayer(OSM_TILES, {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    });
    tiles.on('tileerror', () => setTileError(true)).addTo(map);
    const pinHtml =
      '<svg width="26" height="34" viewBox="0 0 26 34" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M13 0C5.8 0 0 5.8 0 13c0 9.6 13 21 13 21s13-11.4 13-21C26 5.8 20.2 0 13 0z" fill="#C2410C" stroke="#ffffff" stroke-width="2"/>' +
      '<circle cx="13" cy="13" r="4.5" fill="#FFF0EA"/>' +
      '</svg>';
    const marker = L.marker([lat, lon], {
      icon: L.divIcon({
        className: 'nectar-property-pin',
        html: pinHtml,
        iconSize: [26, 34],
        iconAnchor: [13, 34],
        popupAnchor: [0, -30],
      }),
    }).addTo(map);
    marker.bindPopup(`<strong>${String(p.name || '').replace(/</g, '&lt;')}</strong><br/>${String(p.address || postcode || '').replace(/</g, '&lt;')}`);
    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(elRef.current);
    return () => {
      ro.disconnect();
      map.remove();
    };
  }, [state.status, state.loc, p.name, p.address]);

  const subtitle = state.loc
    ? [state.loc.postcode, state.loc.district].filter(Boolean).join(' · ')
    : p.postcode || 'No postcode set';

  return (
    <Card title="Location" subtitle={subtitle}>
      {state.status === 'missing' && (
        <p className="text-sm text-muted">Add a postcode in Edit to show this property on a map.</p>
      )}
      {state.status === 'loading' && <Loading />}
      {state.status === 'error' && (
        <div className="space-y-2 text-sm text-muted">
          <p>Map unavailable. Check the postcode or your connection.</p>
          {p.postcode && (
            <a
              href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(p.postcode)}`}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-xs font-medium text-brand underline"
            >
              Search OpenStreetMap ↗
            </a>
          )}
        </div>
      )}
      {state.status === 'ready' && (
        <div className="space-y-2">
          <div ref={elRef} className="relative isolate h-52 w-full overflow-hidden rounded-md border border-line bg-paper" />
          {tileError && (
            <p className="text-xs text-muted">
              Map tiles could not load (offline or blocked). Coordinates: {state.loc.lat.toFixed(4)}, {state.loc.lon.toFixed(4)}.
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

function useAuthImageUrl(att) {
  const [url, setUrl] = useState(null);
  const isImage = /^image\//.test(att?.mime || '') || /\.(png|jpe?g|gif|webp|avif)$/i.test(att?.filename || '');
  useEffect(() => {
    if (!att?.id || !isImage) return undefined;
    let live = true;
    let objectUrl = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/attachments/file/${att.id}`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (b && live) {
          objectUrl = URL.createObjectURL(b);
          setUrl(objectUrl);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [att?.id, isImage]);
  return url;
}

function PhotoTile({ photo, onOpen, onDelete, canWrite }) {
  const url = useAuthImageUrl(photo);
  return (
    <div className="group relative overflow-hidden rounded-md border border-line bg-paper">
      <button
        type="button"
        onClick={() => onOpen(photo)}
        className="block aspect-[4/3] w-full overflow-hidden text-left focus:outline-none focus:ring-2 focus:ring-brand"
        title={photo.filename}
      >
        {url ? (
          <img src={url} alt={photo.filename} className="h-full w-full object-cover transition group-hover:scale-[1.02]" />
        ) : (
          <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs text-muted">
            {photo.filename}
          </div>
        )}
      </button>
      {canWrite && (
        <IconButton icon="close" label={`Delete photo ${photo.filename}`} tone="danger" onClick={(e) => { e.stopPropagation(); onDelete(photo); }} className="absolute right-1.5 top-1.5 opacity-0 group-hover:opacity-100 focus:opacity-100" />
      )}
    </div>
  );
}

function PhotoModal({ photo, canWrite, onClose, onDelete, onMain }) {
  const url = useAuthImageUrl(photo);
  return (
    <Modal
      open
      wide
      title={photo.filename}
      onClose={onClose}
      footer={
        <>
          {canWrite && (
            <Button variant="danger" className="mr-auto" onClick={() => onDelete(photo)}>
              Delete
            </Button>
          )}
          {canWrite && onMain && <Button onClick={() => onMain(photo)}>Use as main photo</Button>}
          <Button onClick={() => openAttachment(photo)}>Open full size</Button>
          <Button variant="primary" onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="space-y-2">
        {url ? (
          <img src={url} alt={photo.filename} className="max-h-[65vh] w-full rounded-md bg-paper object-contain" />
        ) : (
          <div className="py-8 text-center"><Loading /></div>
        )}
        <p className="text-xs text-muted">
          Uploaded {photo.created_at ? dayMonth(photo.created_at.slice(0, 10)) : 'recently'}
        </p>
      </div>
    </Modal>
  );
}

/** The photo that identifies the property, at the top of the right column (F-278). It also stays in Photos. */
function MainPhotoCard({ p, canWrite, reload }) {
  const url = useAuthImageUrl(p.photo_id ? { id: p.photo_id, mime: 'image/*' } : null);
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  const upload = (file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError(new Error('Choose an image file.'));
    run(async () => {
      const form = new FormData();
      form.append('file', file, file.name);
      const [saved] = await api.post(`/api/attachments/property/${p.id}?tags=photo`, form);
      await api.patch(`/api/properties/${p.id}`, { photo_id: saved.id });
    });
  };
  if (!p.photo_id && !canWrite) return null;
  return (
    <Card
      title="Property photo"
      actions={canWrite && p.photo_id && (
        <div className="flex gap-1">
          <Button size="sm" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Saving…' : 'Change'}</Button>
          <Button size="sm" variant="ghost" disabled={busy} title="The file stays in Photos" onClick={() => run(() => api.patch(`/api/properties/${p.id}`, { photo_id: null }))}>Clear</Button>
        </div>
      )}
    >
      <ErrorNotice error={error} />
      {p.photo_id ? (
        url ? <img src={url} alt={p.name} className="aspect-[4/3] w-full rounded-md bg-paper object-cover" /> : <div className="aspect-[4/3] w-full rounded-md bg-paper" />
      ) : (
        <button
          type="button"
          disabled={busy}
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files[0]); }}
          className="flex h-32 w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed border-line bg-paper text-sm text-muted hover:border-brand hover:text-ink"
        >
          <strong className="text-brand">{busy ? 'Uploading…' : 'Add photo'}</strong>
          <span className="text-xs">Choose or drop an image</span>
        </button>
      )}
      <input ref={input} type="file" accept="image/*" className="hidden" aria-label="Property photo" onChange={(e) => upload(e.target.files[0])} />
    </Card>
  );
}

function PropertyPhotos({ p, canWrite, reload }) {
  const files = useLoad(() => api.get(`/api/attachments/property/${p.id}`), `photos-${p.id}`);
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [dragging, setDragging] = useState(false);

  const photos = (files.data || []).filter(
    (a) =>
      /^image\//.test(a.mime || '') ||
      /\.(png|jpe?g|gif|webp|avif)$/i.test(a.filename || '') ||
      (a.tags || []).includes('photo'),
  );

  const upload = async (list) => {
    if (!list?.length) return;
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      for (const f of list) form.append('file', f, f.name);
      await api.post(`/api/attachments/property/${p.id}?tags=photo`, form);
      files.reload();
    } catch (e) {
      setError(e.message || 'Could not upload photo.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const makeMain = async (photo) => {
    setError('');
    try {
      await api.patch(`/api/properties/${p.id}`, { photo_id: photo.id });
      setPreview(null);
      reload();
    } catch (e) {
      setError(e.message || 'Could not set the main photo.');
    }
  };

  const remove = async (photo) => {
    if (!(await confirmDialog({
      title: 'Delete photo',
      message: `Delete photo "${photo.filename}"?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    setError('');
    try {
      await api.del(`/api/attachments/file/${photo.id}`);
      if (preview?.id === photo.id) setPreview(null);
      files.reload();
      if (photo.id === p.photo_id) reload();
    } catch (e) {
      setError(e.message || 'Could not delete photo.');
    }
  };

  return (
    <section
      className={cx('panel-inset p-3 sm:p-4', dragging && 'border-brand bg-brand-soft/20')}
      onDragOver={(e) => {
        if (!canWrite) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (canWrite) upload(e.dataTransfer.files);
      }}
    >
      <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <Heading as="h2">Photos</Heading>
          <p className="text-xs text-muted">Visual identification and condition</p>
        </div>
        {canWrite && (
          <div>
            <Button size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? 'Uploading…' : 'Upload photo'}
            </Button>
            <input ref={inputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          </div>
        )}
      </header>

      {(error || files.error) && (
        <div className="mb-3">
          <Notice tone="danger">{error || files.error.message}</Notice>
        </div>
      )}

      {files.loading ? (
        <Loading />
      ) : photos.length === 0 ? (
        <p className="text-sm text-muted">
          No photos yet.{canWrite ? ' Upload or drop a photo here to visually identify this property.' : ''}
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {photos.map((photo) => (
            <PhotoTile key={photo.id} photo={photo} canWrite={canWrite} onOpen={setPreview} onDelete={remove} />
          ))}
        </div>
      )}

      {preview && (
        <PhotoModal photo={preview} canWrite={canWrite} onClose={() => setPreview(null)} onDelete={remove} onMain={preview.id === p.photo_id ? null : makeMain} />
      )}
    </section>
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
      <a href={`#/contact/${agent.id}`} className="font-medium text-brand hover:underline">{agent.company || agent.name}</a>
      <div className="mt-1 text-sm text-muted">{[agent.company ? agent.name : null, agent.email, agent.phone].filter(Boolean).join(' · ')}</div>
      {session.isOwner && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <Heading>Emails</Heading>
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

export function PropertyEdit({property,onSaved}) {
  const session=useSession();
  const [editing,setEditing]=useState(false);
  if(!property || !session.canWrite(property.entity_id)) return null;
  return <span onClick={e=>e.stopPropagation()}>
    <Button size="sm" onClick={()=>setEditing(true)}>Edit</Button>
    {editing && <PropertyEditor property={property} close={()=>setEditing(false)} reload={onSaved}/>}
  </span>;
}

function PropertyEditor({property,close,reload}) {
  const defs=useFieldDefs('property');
  return <EditPropertyModal p={property} defs={defs.data} onClose={close} onSaved={()=>{close();reload();}}/>;
}

function EditPropertyModal({ p, defs, onClose, onSaved }) {
  const [form, setForm] = useState({ name: p.name, address: p.address || '', postcode: p.postcode || '', nation: p.nation, tenure: p.tenure || '', strategy: p.strategy || 'single_let', ...Object.fromEntries(HOME_FIELDS.map((f) => [f.key, p[f.key] ?? ''])), status: p.status, acquired_on: p.acquired_on || '', uprn: p.uprn || '', purchase_price: p.purchase_price ?? '', purchase_costs: p.purchase_costs ?? '', letting_agent_id: p.letting_agent_id || '', calendar_target: p.calendar_target || '', custom: p.custom || {} });
  const agents = useLoad(() => api.get('/api/contacts', { kind: 'Letting agent', sort: 'name', limit: 500 }), 'agents');
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const save = async () => {
    try {
      await api.patch(`/api/properties/${p.id}`, { ...form, ...Object.fromEntries(HOME_FIELDS.map((f) => [f.key, form[f.key] === '' ? null : ['whole', 'number'].includes(f.type) ? Number(form[f.key]) : form[f.key]])), letting_agent_id: form.letting_agent_id || null, calendar_target: form.calendar_target || null, acquired_on: form.acquired_on || null, purchase_price: form.purchase_price === '' ? null : Number(form.purchase_price), purchase_costs: form.purchase_costs === '' ? null : Number(form.purchase_costs) });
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
          <Select label="Strategy" info="Decides which compliance checks apply" value={form.strategy} onChange={(v) => set({ strategy: v })} options={STRATEGIES} />
          <Select label="Status" value={form.status} onChange={(v) => set({ status: v })} options={['owned', 'refurb', 'let', 'void', 'for_sale', 'sold'].map((s) => ({ value: s, label: s.replace('_', ' ') }))} />
          <TextInput label="Bought on" type="date" value={form.acquired_on} onChange={(v) => set({ acquired_on: v })} />
          <TextInput label="UPRN" value={form.uprn} onChange={(v) => set({ uprn: v })} />
          <Select label="Letting agent" hint={agents.data?.length ? null : 'Add a contact with type Letting agent first'} value={form.letting_agent_id} onChange={(v) => set({ letting_agent_id: v })}
            options={[{ value: '', label: 'None' }, ...(agents.data || []).map((c) => ({ value: c.id, label: c.company ? `${c.company} (${c.name})` : c.name }))]} />
          <Select
            label="Calendar"
            info="Target calendar for viewings and events"
            value={form.calendar_target}
            onChange={(v) => set({ calendar_target: v })}
            options={[
              { value: '', label: 'Default' },
              { value: 'personal', label: 'Personal' },
              { value: 'work', label: 'Work' },
            ]}
          />
          <TextInput label="Purchase price (£)" inputMode="decimal" value={form.purchase_price} onChange={(v) => set({ purchase_price: v.replace(/[^0-9.]/g, '') })} />
          <TextInput label="Buying costs (£)" info="Stamp duty, legal, survey" inputMode="decimal" value={form.purchase_costs} onChange={(v) => set({ purchase_costs: v.replace(/[^0-9.]/g, '') })} />
        </div>
        <Heading>Property details</Heading>
        <div className="grid gap-3 sm:grid-cols-3">
          {HOME_FIELDS.map((f) => (f.type === 'select'
            ? <Select key={f.key} label={f.label} value={form[f.key]} onChange={(v) => set({ [f.key]: v })} options={[...new Set([...f.options, form[f.key]])].map((value) => ({ value, label: value || 'Not set' }))} />
            : <TextInput key={f.key} label={f.label} info={f.hint} inputMode={f.type === 'text' ? undefined : 'decimal'} value={form[f.key]}
                onChange={(v) => set({ [f.key]: f.type === 'whole' ? v.replace(/\D/g, '') : f.type === 'number' ? v.replace(/[^0-9.]/g, '') : v })} />))}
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
  const [expanded, setExpanded] = useState({});
  const [editing, setEditing] = useState(null);
  const rules = rulesFor(settings.data?.compliance_rules, p);
  const items = useLoad(() => api.get('/api/compliance', { property_id: p.id, sort: 'next_due' }), `${p.id}:${key}`);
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
  const toggleOpen = (id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  const doneEditing = () => {
    setEditing(null);
    setKey((k) => k + 1);
  };

  return (
    <div className="space-y-4">
      <ErrorNotice error={error || settings.error || items.error} />
      {canWrite && missing.length > 0 && items.data && (
        <Notice tone="warning">
          {missing.length} standard check{missing.length > 1 ? 's' : ''} for {NATIONS.find((n) => n.value === p.nation)?.label} not recorded yet: {missing.map((m) => m.label).join(', ')}.{' '}
          <TextButton tone="inherit" onClick={addStandard}>Add them</TextButton>
        </Notice>
      )}
      <Card padded={false}>
        <TableHeader
          title="Compliance"
          info="Rules and intervals are set in Settings > Rules · expand a check for certificates and Drive folders"
          actions={canWrite && <Button variant="primary" onClick={() => setEditing({})}>Add check</Button>}
        />
        {items.loading ? (
          <Loading />
        ) : !(items.data || []).length ? (
          <p className="px-3 pb-5 text-sm text-muted sm:px-4">Nothing yet.</p>
        ) : (
          <div className="divide-y divide-line border-t border-line">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_110px_130px_110px_140px] gap-3 bg-paper/60 px-3 py-2 text-2xs font-semibold uppercase tracking-wide text-muted sm:grid sm:px-4">
              <span>Check</span>
              <span>Last done</span>
              <span>Next due</span>
              <span>Status</span>
              <span className="sr-only">Actions</span>
            </div>
            {items.data.map((c) => {
              const isOpen = !!expanded[c.id];
              return (
                <div key={c.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:grid sm:grid-cols-[minmax(0,1.6fr)_110px_130px_110px_140px] sm:items-center sm:gap-3 sm:px-4 hover:bg-paper/40">
                    <button
                      type="button"
                      onClick={() => toggleOpen(c.id)}
                      aria-expanded={isOpen}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm font-medium text-ink"
                    >
                      <Caret open={isOpen} />
                      <span className="truncate">{label(c.rule_key)}</span>
                    </button>
                    <span className="text-xs text-muted sm:text-sm sm:text-ink">{dayMonth(c.last_done)}</span>
                    <span>
                      {c.next_due ? <Tag tone={dueTone(c.next_due)}>{dueLabel(c.next_due)}</Tag> : <span className="text-sm text-muted">—</span>}
                    </span>
                    <span>
                      <Tag tone={c.status === 'ok' ? 'success' : c.status === 'missing' ? 'danger' : 'neutral'}>
                        {c.status.replace('_', ' ')}
                      </Tag>
                    </span>
                    <div className="flex items-center justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => toggleOpen(c.id)}>
                        {isOpen ? 'Hide files' : 'Files'}
                      </Button>
                      {canWrite && (
                        <Button size="sm" onClick={() => setEditing(c)}>
                          Edit
                        </Button>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="border-t border-line/60 bg-paper/40 px-3 py-3 sm:px-4">
                      {c.notes && <p className="mb-2 text-xs text-muted">{c.notes}</p>}
                      <DriveFiles
                        recordType="compliance"
                        recordId={c.id}
                        canWrite={canWrite}
                        title="Certificates & evidence"
                        compact
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      {editing && (
        <RecordModal
          title={editing.id ? 'Edit compliance' : 'Add check'}
          path="compliance"
          record={editing.id ? editing : null}
          fields={complianceFields(rules)}
          defaults={{ property_id: p.id }}
          onClose={() => setEditing(null)}
          onSaved={doneEditing}
          onDelete={doneEditing}
        />
      )}
    </div>
  );
}

// Money for one property comes from the books (FreeAgent for connected entities). Read-only:
// change it in FreeAgent. Link the property to its FreeAgent property/project in Settings > FreeAgent.
function Money({ p }) {
  const {period,picker} = useFinancePeriod();
  const books = useBooks({property_id:p.id,detail:'property'},period);
  if(books.loading) return <Loading/>;
  if(books.error) return <ErrorNotice error={books.error} onRetry={books.reload}/>;
  const rows = books.data.lines || [];
  const fromFa = books.data.connected.some(c=>c.entity_id===p.entity_id);
  const mine = books.data?.properties?.find((x) => x.property_id === p.id) || { income: 0, costs: 0 };
  const capital = rows.filter((l) => l.capital_or_revenue === 'capital').reduce((t, l) => t - l.amount, 0);
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">{picker} {period.from} to {period.to}</div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={`Income ${period.label}`} value={money(mine.income)} />
        <Stat label={`Running costs ${period.label}`} value={money(mine.costs)} />
        <Stat label="Capital spent this period" value={money(capital)} hint="Adds to the base cost for capital gains" />
      </div>
      <Card padded={false}>
        <TableHeader title="Money in and out" subtitle={fromFa ? 'From FreeAgent. Change lines there.' : 'From posted agent statements. Connect FreeAgent in Settings to use your books.'} />
        <Table rows={rows} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">{fromFa ? 'No FreeAgent lines in this period. Try another period. Link it to its FreeAgent property or project in Settings › FreeAgent.' : 'No entries for this period.'}</p>}
          columns={[
            { key: 'date', label: 'Date', render: (l) => dayMonth(l.date) },
            { key: 'category', label: 'Category' },
            { key: 'description', label: 'Description' },
            { key: 'capital_or_revenue', label: 'Type', render: (l) => (l.capital_or_revenue === 'capital' ? <Tag>capital</Tag> : '—') },
            { key: 'entity_id', label: 'Booked to', render: (l) => <EntityChip id={l.entity_id} /> },
            { key: 'amount', label: 'Amount', align: 'right', render: (l) => <span className={l.amount < 0 ? 'text-ink' : 'text-brand'}>{money(l.amount)}</span> },
          ]} />
      </Card>
    </div>
  );
}

export { Stat };

/** UK tax year containing `iso`: 6 April to 5 April. */
export function taxYear(iso) {
  const y = Number(iso.slice(0, 4));
  const startYear = iso.slice(5) >= '04-06' ? y : y - 1;
  return { start: `${startYear}-04-06`, end: `${startYear + 1}-04-05`, label: `${startYear}/${String(startYear + 1).slice(2)}` };
}

