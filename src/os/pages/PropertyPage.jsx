import PropertyOperations from '../components/PropertyOperations.jsx';
import { fixedTermsApply } from '../../lib/rentalLaw.js';
import { safeUrl } from '../../lib/safeUrl.js';
import { tenancyFlags } from '../summaries.js';
import PropertyPlan from '../plan/PropertyPlan.jsx';
import { RowTick, useTicked } from '../components/SelectRows.jsx';
import RecordPage, { Details, InlineRow } from '../components/RecordPage.jsx';
import DailyBrief from '../components/DailyBrief.jsx';
import RecordEmails, { emailWhen } from '../components/RecordEmails.jsx';
import RecordRecipe from '../components/RecordRecipe.jsx';
import PortalLinkButton from '../components/PortalLinkButton.jsx';
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Button, Card, IconButton, Notice, RefreshButton, Row, Sections, Select, Stat, Tag, TextInput, cx, TextButton, Heading, Caret, FigureRow, Info } from '../../components/ui.jsx';
import { showToast, toastSaved } from '../toast.js';
import { lookupPostcode } from '../../lib/data/postcodes.js';
import { navigate } from '../../router.js';
import { api, openAttachment, useLoad } from '../api.js';
import { useAgencyChoices } from '../agencyChoices.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { ownerName } from '../components/RecordOwner.jsx';
import { CustomFieldInputs, EntityChip, ErrorNotice, RecordError, Loading, RequireServer, SkeletonDetail, SkeletonList, Table, TableHeader, formatCustom, useFieldDefs } from '../components.jsx';
import DriveFiles from '../DriveFiles.jsx';
import SigningPanel from '../components/SigningPanel.jsx';
import LinkedRecords from '../components/LinkedRecords.jsx';
import { RecordModal, RecordSection } from '../records.jsx';
import RentLedgerPanel from '../components/RentLedgerPanel.jsx';
import HpiValuationCard from '../components/HpiValuationCard.jsx';
import { HOME_FIELDS, INSURANCE_FIELDS, LOAN_FIELDS, RENT_FREQUENCIES, complianceFields, money, monthlyRent, tenancyFields } from '../fields.js';
import { AreaFlags } from './PlanningPage.jsx';
import { licencePrice } from '../../lib/areaRules.js';
import { WhatToDo } from './AdvicePage.jsx';
import { PROPERTY_TABS, findSection, tabsFor } from '../../lib/pageSections.js';
import { PropertyArea } from './AreaPage.jsx';
import { homeRows, PropertyFigures, PropertyProjects, ServiceCharges } from '../components/PropertyFacts.jsx';
import { PropertyPerformance } from './PerformancePage.jsx';
import { useBooks } from './Books.jsx';
import { usePhotoUrl } from '../useAuthImage.js';
import { useFinancePeriod } from '../components/FinancePeriod.jsx';
import { InvoicesPanel } from './Invoices.jsx';
import { STRATEGIES, rulesFor, NATIONS, dayMonth, daysUntil, dueLabel, dueTone, todayIso } from '../format.js';
import { stored } from '../../lib/format.js';

import { PropertyRentalRules } from './RentalRulesPage.jsx';
import { Journey } from './Investor.jsx';
import { TranscriptModal, formatLondonDateTime } from '../components/CallsInbox.jsx';
import { endpoint } from '../plan/Maintenance.jsx';
import RecordSummary from '../components/RecordSummary.jsx';
import QuickNote from '../components/QuickNote.jsx';
import RecordCalls from '../components/RecordCalls.jsx';
import FormModal, { Fields, More, Rows } from '../components/FormModal.jsx';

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
  const repairs = useLoad(() => (session.can('work') ? api.get(endpoint(id), { summary: 'repairs' }).then((r) => r.open).catch(() => null) : Promise.resolve(0)), `open-repairs-${id}`);
  if (prop.loading) return <SkeletonDetail />;
  if (prop.error) return <RecordError error={prop.error} name="Property" onRetry={prop.reload} back={{ label: 'properties', href: '#/portfolio' }} />;
  const p = prop.data;
  const canWrite = session.canWrite(p.entity_id);
  const tabs = tabsFor(PROPERTY_TABS, session).map((t) => (t.id === 'maintenance' ? { ...t, count: repairs.data } : t));
  const { tab, section } = findSection(tabs, address);
  const parts = {
    projects: () => <PropertyProjects p={p} />,
    'service-charges': () => <ServiceCharges p={p} canWrite={canWrite} />,
    'floor-plan': () => <PropertyPlan property={p} canWrite={canWrite} />,
    area: () => <PropertyArea p={p} canWrite={canWrite} reload={prop.reload} />,
    tenancy: () => <><Tenancy p={p} canWrite={canWrite} />{p.nation === 'england' && <PropertyRentalRules propertyId={p.id} />}</>,
    compliance: () => <Compliance p={p} canWrite={canWrite} />,
    maintenance: () => <PropertyPlan property={p} canWrite={canWrite} historyOnly />,
    returns: () => <PropertyPerformance p={p} />,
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
    linked: () => <LinkedRecords p={p} canWrite={canWrite} />,
    documents: () => (
      <div className="space-y-3 sm:space-y-4">
        <DriveFiles recordType="property" recordId={p.id} canWrite={canWrite} />
        <SigningPanel entityId={p.entity_id} recordType="property" recordId={p.id} canWrite={canWrite} />
      </div>
    ),
    emails: () => <RecordEmails query={{ property_id: p.id }} name={p.name} />,
    calls: () => <RecordCalls query={{ property_id: p.id }} empty="No calls about this property yet." />,
    activity: () => <Journey p={p} />,
  };
  const overview = tab.id === 'overview';
  return (
    <PropertyFrame p={p} canWrite={canWrite} reload={prop.reload} tabs={tabs} tab={tab.id}>
      {overview && <>
        <RecordSummary type="property" id={p.id} />
        <PropertyFigures p={p} />
        {session.isAdmin && <PropertyOperations key={p.id} p={p} />}
        <DailyBrief Card={PlainSection} title="Needs doing" filter={{ property_id: p.id }} count={0} on={p.name} />
        <LatestActivity p={p} />
        <PropertyLogCard propertyId={p.id} />
      </>}
      <Sections key={tab.id} name={`property:${tab.id}`} sections={tab.sections.filter((s) => s.id !== 'overview')} wanted={section}>{(part) => parts[part]()}</Sections>
    </PropertyFrame>
  );
}

/** A heading over a list, with a line under it and no box. */
const PlainSection = ({ title, info, actions, children }) => (
  <section>
    <div className="flex min-h-[36px] items-center justify-between gap-2 border-b border-line pb-1.5">
      <span className="flex items-center gap-1.5"><Heading as="h2">{title}</Heading>{info && <Info>{info}</Info>}</span>{actions}
    </div>
    {children}
  </section>
);

/** The last few things that happened here. The rest are under Activity. */
function LatestActivity({ p }) {
  const session = useSession();
  const show = session.isOwner && session.isAdmin;
  const history = useLoad(() => (show ? api.get(`/api/investor/history/${p.id}`).catch(() => null) : Promise.resolve(null)), `latest-${p.id}:${show}`);
  const events = (history.data?.events || []).slice(0, 4);
  if (!events.length) return null;
  return (
    <PlainSection title="Latest activity" actions={<TextButton href={`#/property/${p.id}/activity`}>All activity</TextButton>}>
      <ul className="divide-y divide-line">
        {events.map((e, i) => (
          <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm leading-snug">
            {e.path && !/^(call|file)\//.test(e.path) ? <a href={`#${e.path}`} className="min-w-0 text-ink hover:underline">{e.title}</a> : <span className="min-w-0 text-ink">{e.title}</span>}
            <span className="shrink-0 text-xs text-muted">{dayMonth(String(e.at).slice(0, 10))}</span>
          </li>
        ))}
      </ul>
    </PlainSection>
  );
}

/** The name, buttons, details and people that stay beside every tab. */
function PropertyFrame({ p, canWrite, reload, tabs, tab, children }) {
  const session = useSession();
  const defs = useFieldDefs('property');
  const prices = session.can('finance');
  const history = useLoad(() => api.get('/api/property-ownership', { property_id: p.id, sort: 'owned_from' }), p.id);
  const agent = useLoad(() => (p.letting_agent_id ? api.get(`/api/contacts/${p.letting_agent_id}`) : Promise.resolve(null)), p.letting_agent_id || 'none');
  const agency = useAgencyChoices([p.letting_agent_id]).data?.find((a) => a.id === p.letting_agent_id)?.name;
  const [editing, setEditing] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const photo = usePhotoUrl(p.photo_id);
  const row = (label, value) => <Row key={label} label={label} value={value} />;
  const savePropField = async (patch) => {
    await api.patch(`/api/properties/${p.id}`, patch);
    reload();
    toastSaved('Property updated');
  };
  const statusOptions = ['owned', 'refurb', 'let', 'void', 'for_sale', 'sold'].map((value) => ({ value, label: stored(value) }));
  const strategyOptions = [{ value: '', label: 'Not set' }, ...STRATEGIES];
  return (
    <RecordPage name={p.name} photo={photo} tabs={tabs} active={tab} onTab={(t) => navigate(`/property/${p.id}/${t}`)}
      subtitle={[p.address, p.postcode, NATIONS.find((n) => n.value === p.nation)?.label, p.strategy && p.strategy !== 'single_let' ? STRATEGIES.find((s) => s.value === p.strategy)?.label : null].filter(Boolean).join(' · ')}
      tags={<EntityChip id={p.entity_id} />}
      actions={<>
        {canWrite && <Button onClick={() => setEditing(true)}>Edit</Button>}
        <QuickNote type="property" record={p} canWrite={canWrite && session.isOwner} onSaved={() => { reload(); window.dispatchEvent(new Event('nectar:refresh')); }} />
        <RecordRecipe type="property" record={p}>{canWrite && <PortalLinkButton kind="tenant_repair" propertyId={p.id} label="Tenant repair link" />}</RecordRecipe>
      </>}
      note={tab !== 'maintenance' && p.postcode && <AreaFlags postcode={p.postcode} />}
      details={<>
        <Details rows={[
          ...homeRows(p),
          <InlineRow key="address" label="Address" field="address" value={p.address || ''} canEdit={canWrite} onSave={savePropField} />,
          <InlineRow key="postcode" label="Postcode" field="postcode" value={p.postcode || ''} canEdit={canWrite} onSave={savePropField} />,
          <InlineRow key="status" label="Status" field="status" type="select" options={statusOptions} value={p.status || 'owned'} display={stored(p.status)} canEdit={canWrite} onSave={savePropField} />,
          row('Letting agent', agent.data ? <a className="text-ink underline decoration-edge underline-offset-2" href={agent.data.company_id ? `#/company/${encodeURIComponent(agent.data.company_id)}` : `#/contact/${agent.data.id}`}>{agency || agent.data.company || agent.data.name}</a> : p.letting_agent_id ? '…' : 'Not set'),
          row('Bought', dayMonth(p.acquired_on)),
          prices && row('Purchase price', money(p.purchase_price)),
          row('Tenure', stored(p.tenure)),
          <InlineRow key="strategy" label="Strategy" field="strategy" type="select" options={strategyOptions} value={p.strategy || 'single_let'} display={STRATEGIES.find((s) => s.value === (p.strategy || 'single_let'))?.label} canEdit={canWrite} onSave={savePropField} />,
          row('UPRN', p.uprn || '—'),
          row('Record owner', ownerName(session, p.owner_user_id) || '—'),
          row('Calendar', p.calendar_target === 'personal' ? 'Personal' : p.calendar_target === 'work' ? 'Work' : 'Default'),
          ...(defs.data || []).filter((d) => !d.archived).map((d) => <Row key={d.key} label={d.label} value={formatCustom(d, p.custom?.[d.key])} />),
        ]} />
        <AgentCard p={p} agent={agent.data} canWrite={canWrite} onSet={() => setEditing(true)} />
        <MainPhotoCard p={p} canWrite={canWrite} reload={reload} />
        <PropertyMapCard p={p} />
        {session.can('owners') && <Card title="Ownership history" info="Money is booked to whoever owned the property on the day" actions={session.isOwner && <Button onClick={() => setTransferring(true)}>Transfer</Button>}>
          <ErrorNotice error={history.error} />
          {(history.data || []).map((h) => (
            <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 text-sm first:border-t-0">
              <EntityChip id={h.entity_id} />
              <span className="text-xs text-muted">{h.owned_from === '1900-01-01' ? 'from the start' : dayMonth(h.owned_from)} – {h.owned_to ? dayMonth(h.owned_to) : 'now'}</span>
            </div>
          ))}
        </Card>}
      </>}>
      {children}
      {editing && <EditPropertyModal p={p} defs={defs.data} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {transferring && <TransferModal p={p} onClose={() => setTransferring(false)} onSaved={() => { setTransferring(false); reload(); history.reload(); }} />}
    </RecordPage>
  );
}

function Tenancy({ p, canWrite }) {
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const lets = useLoad(() => api.get('/api/tenancies', { property_id: p.id }), `agents-of-${p.id}`);
  const agents = useAgencyChoices([p.letting_agent_id, ...(lets.data || []).map((t) => t.agent_contact_id)]);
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
        { key: 'status', label: 'Status', render: (t) => <Tag tone={t.status === 'ended' ? 'neutral' : 'success'}>{stored(t.status)}</Tag> },
        { key: 'term', label: 'Term', render: (t) => `${t.start_on ? dayMonth(t.start_on) : '?'} to ${t.ended_on ? dayMonth(t.ended_on) : t.fixed_term_end && fixedTermsApply(p.nation, todayIso()) ? dayMonth(t.fixed_term_end) : 'rolling'}` },
        { key: 'rent', label: 'Rent', align: 'right', render: (t) => (t.rent == null ? '—' : <div>{money(t.rent)} <span className="text-xs text-muted">{freq(t.rent_frequency)}</span>{t.rent_frequency !== 'monthly' && <div className="text-xs text-muted">{money(monthlyRent(t))} a month</div>}</div>) },
        { key: 'deposit', label: 'Deposit', align: 'right', render: (t) => (t.deposit == null ? '—' : <div>{money(t.deposit)}<div className="text-xs text-muted">{t.deposit_scheme || ''}</div></div>) },
      ]} />
    <RecordSection title="Condition visits" info="While there is no active tenancy, Today reminds you to visit. Settings › Notifications sets how often"
      path="property-visits" query={{ property_id: p.id, sort: 'visited_on', dir: 'desc' }} defaults={{ property_id: p.id, visited_on: todayIso() }}
      canWrite={canWrite} addLabel="Record visit" empty="No visits recorded."
      fields={[
        { key: 'visited_on', label: 'Date', type: 'date', required: true, need: 'a date' },
        { key: 'notes', label: 'What you found', type: 'textarea' },
      ]}
      columns={[
        { key: 'visited_on', label: 'Date', render: (v) => dayMonth(v.visited_on) },
        { wrap: true, className: 'min-w-[200px]', key: 'notes', label: 'What you found', render: (v) => v.notes || '—' },
      ]} />
    <RentLedgerPanel propertyId={p.id} canWrite={canWrite} />
    </div>
  );
}

const SOURCES = [['surveyor', 'Surveyor / RICS'], ['lender', 'Lender valuation'], ['agent', 'Estate agent'], ['estimate', 'Own estimate'], ['index', 'House price index'], ['purchase', 'Purchase price']];

// Value over time, equity, LTV and capital gains base cost.
function Value({ p, canWrite }) {
  const nw = useLoad(() => api.get('/api/reports/net-worth', { entity_id: p.entity_id }), `nw${p.id}`);
  const e = nw.data?.entities?.[0];
  const x = e?.properties?.find((r) => r.property_id === p.id);
  const personal = e && !['ltd_company', 'llp'].includes(e.kind);
  return (
    <div className="space-y-3 sm:space-y-4">
      {nw.error && <ErrorNotice error={nw.error} />}
      {x && (
        <FigureRow label="Value and borrowing">
          <Stat dark label="Value" value={money(x.value)} hint={x.valueSource ? `${x.valueSource}, ${dayMonth(x.valuedOn)}` : 'Add a valuation or the purchase price'} />
          <Stat label="Equity" value={money(x.equity)} hint={`Borrowing ${money(x.debt)}`} />
          <Stat label="Loan to value" value={x.ltv != null ? `${x.ltv}%` : '—'} hint={x.ltv != null && x.ltv > 75 ? 'Above 75%: fewer remortgage options' : 'Of current value'} />
          <Stat label="Capital gains base cost" value={money(x.baseCost)} hint={x.baseCost != null ? (x.exemptGain > 0 ? `Gain ${money(x.gain)}, taxable ${money(x.taxableGain)}` : `Gain if sold at value ${money(x.gain)}`) : 'Add the purchase price (Overview › Edit)'} />
        </FigureRow>
      )}
      <HpiValuationCard propertyId={p.id} canWrite={canWrite} onSaved={nw.reload} />
      <RecordSection title="Valuations" info="Latest drives equity and LTV" path="valuations"
        query={{ property_id: p.id, sort: 'valued_on', dir: 'desc' }} defaults={{ property_id: p.id, valued_on: todayIso(), source: 'estimate' }} canWrite={canWrite}
        addLabel="Add valuation" onChange={nw.reload}
        fields={[
          { key: 'valued_on', label: 'Date', type: 'date', required: true, need: 'a date' },
          { key: 'amount', label: 'Value (£)', type: 'money', required: true, need: 'a value' },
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
          {x.gain > 0 && <Row label="Gain if sold today at its value" value={money(x.gain)} />}
          {x.exemptGain > 0 && <Row label={`Exempt as your home (${x.exemptPercent}%)`} value={money(-x.exemptGain)} />}
          {x.exemptGain > 0 && <Row label="Taxable gain" value={money(x.taxableGain)} strong />}
          {x.gain > 0 && personal && <p className="mt-2 text-xs text-muted">Before selling costs and each owner’s yearly allowance.</p>}
        </Card>
      )}
      {x && personal && <LivedThere p={p} owners={e.owners} finalMonths={x.residence?.finalMonths} exempt={x.exemptByOwner} canWrite={canWrite} onChange={nw.reload} />}
    </div>
  );
}

/** When the owners lived there. That share of the gain, and the last months of ownership, are free of capital gains tax. */
function LivedThere({ p, owners, finalMonths = 9, exempt, canWrite, onChange }) {
  const people = useLoad(() => (owners.length > 1 ? api.get('/api/people', { sort: 'name' }) : Promise.resolve([])), `lived-${p.id}-${owners.length}`);
  const nameOf = (id) => people.data?.find((x) => x.id === id)?.name || 'One owner';
  const differ = new Set(exempt.map((o) => o.percent)).size > 1;
  return (
    <>
      {!p.acquired_on && <Notice tone="warning">Add the purchase date (Overview › Edit) to work out the exempt part of the gain.</Notice>}
      <RecordSection title="When you lived there" path="lived-in-periods" addLabel="Add dates" canWrite={canWrite} onChange={onChange}
        info={`The gain is spread evenly over the time you have owned it, whatever it was worth when you first let it. The time it was your main home is exempt, and so are the last ${finalMonths} months you own it.`}
        subtitle={differ ? exempt.map((o) => `${nameOf(o.person_id)}: ${o.percent}% exempt`).join(' · ') : undefined}
        empty="If this was ever your main home, add the dates. Part of the gain is then exempt from tax."
        query={{ property_id: p.id, sort: 'moved_in', dir: 'asc' }} defaults={{ property_id: p.id, moved_in: p.acquired_on || '' }}
        fields={[
          { key: 'moved_in', label: 'Moved in', type: 'date', required: true, need: 'the date you moved in' },
          { key: 'moved_out', label: 'Moved out', type: 'date', hint: 'Leave empty if you still live there' },
          ...(people.data?.length ? [{ key: 'person_id', label: 'Who lived there', type: 'select', options: [{ value: '', label: 'Every owner' }, ...owners.map((o) => ({ value: o.person_id, label: nameOf(o.person_id) }))] }] : []),
          { key: 'notes', label: 'Notes', type: 'textarea' },
        ]}
        columns={[
          { key: 'moved_in', label: 'Moved in', render: (v) => dayMonth(v.moved_in) },
          { key: 'moved_out', label: 'Moved out', render: (v) => (v.moved_out ? dayMonth(v.moved_out) : 'Still there') },
          ...(owners.length > 1 ? [{ key: 'person_id', label: 'Who', render: (v) => (v.person_id ? nameOf(v.person_id) : 'Every owner') }] : []),
          { wrap: true, className: 'min-w-[200px]', key: 'notes', label: 'Notes', render: (v) => v.notes || '—' },
        ]} />
    </>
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
  if (!entries.length && !log.error) return null; // only once a recipe or call has written something

  return (
    <>
      <Card title="Property log">
        <ErrorNotice error={log.error} onRetry={log.reload} />
        {entries.length > 0 && (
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
                        className="font-medium text-ink hover:underline"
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
              className="inline-block text-xs font-medium text-ink underline decoration-edge underline-offset-2"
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

/** The photo that identifies the property, at the top of the right column (F-278). The file is also in Documents. */
function MainPhotoCard({ p, canWrite, reload }) {
  const url = usePhotoUrl(p.photo_id);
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
          <Button disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Saving…' : 'Change'}</Button>
          <Button disabled={busy} title="The file stays in Documents" onClick={() => run(() => api.patch(`/api/properties/${p.id}`, { photo_id: null }))}>Clear</Button>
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

const FREE_MAIL = ['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'yahoo.com', 'yahoo.co.uk', 'icloud.com', 'me.com', 'btinternet.com', 'aol.com'];

/** The property's letting agent and every email recorded from them (anyone at their domain). */
function AgentCard({ p, agent, canWrite, onSet }) {
  const session = useSession();
  const mail = session.isOwner && session.can('email');
  const at = String(agent?.email || '').toLowerCase().split(/[,;\s]+/)[0].split('@')[1] || '';
  // A personal mailbox domain would pull in everyone's mail, so fall back to this contact only.
  const domain = FREE_MAIL.includes(at) ? '' : at;
  const [mine, setMine] = useState(true);
  const emails = useLoad(
    () => (agent && mail ? api.get('/api/email', { ...(domain ? { domain } : { contact_id: agent.id }), ...(mine ? { property_id: p.id } : {}), limit: 50 }) : Promise.resolve([])),
    `${agent?.id}:${domain}:${mine}:${mail}`,
  );
  if (!p.letting_agent_id) {
    return (
      <Card title="Letting agent">
        <p className="text-sm text-muted">Not set.</p>
        {canWrite && <Button className="mt-3" onClick={onSet}>Set agent</Button>}
      </Card>
    );
  }
  if (!agent) return <Card title="Letting agent"><Loading /></Card>;
  return (
    <Card title="Letting agent" actions={canWrite && <Button onClick={onSet}>Change</Button>}>
      <a href={`#/contact/${agent.id}`} className="font-medium text-ink hover:underline">{agent.company || agent.name}</a>
      <div className="mt-1 text-sm text-muted">{[agent.company ? agent.name : null, agent.email, agent.phone].filter(Boolean).join(' · ')}</div>
      {mail && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <Heading>Emails</Heading>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> This property only
            </label>
          </div>
          <ErrorNotice error={emails.error} onRetry={emails.reload} />
          {emails.loading ? <SkeletonList rows={3} /> : (emails.data || []).length === 0 ? <p className="text-sm text-muted">No emails recorded.</p> : (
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
    <IconButton icon="edit" label={`Edit ${property.name}`} onClick={()=>setEditing(true)}/>
    {editing && <PropertyEditor property={property} close={()=>setEditing(false)} reload={onSaved}/>}
  </span>;
}

function PropertyEditor({property,close,reload}) {
  const defs=useFieldDefs('property');
  return <EditPropertyModal p={property} defs={defs.data} onClose={close} onSaved={()=>{close();reload();}}/>;
}

function EditPropertyModal({ p, defs, onClose, onSaved }) {
  const prices = useSession().can('finance');
  const [form, setForm] = useState({ name: p.name, address: p.address || '', postcode: p.postcode || '', nation: p.nation, tenure: p.tenure || '', strategy: p.strategy || 'single_let', ...Object.fromEntries(HOME_FIELDS.map((f) => [f.key, p[f.key] ?? ''])), status: p.status, acquired_on: p.acquired_on || '', uprn: p.uprn || '', purchase_price: p.purchase_price ?? '', purchase_costs: p.purchase_costs ?? '', letting_agent_id: p.letting_agent_id || '', calendar_target: p.calendar_target || '', owner_user_id: p.owner_user_id ?? null, custom: p.custom || {} });
  const agents = useAgencyChoices([p.letting_agent_id]);
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api.patch(`/api/properties/${p.id}`, { ...form, ...Object.fromEntries(HOME_FIELDS.map((f) => [f.key, form[f.key] === '' ? null : ['whole', 'number'].includes(f.type) ? Number(form[f.key]) : form[f.key]])), letting_agent_id: form.letting_agent_id || null, calendar_target: form.calendar_target || null, acquired_on: form.acquired_on || null, purchase_price: form.purchase_price === '' ? null : Number(form.purchase_price), purchase_costs: form.purchase_costs === '' ? null : Number(form.purchase_costs) });
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const box = (key) => ({ value: form[key], onChange: (v) => set({ [key]: v }) });
  const pounds = (key) => ({ inputMode: 'decimal', value: form[key], onChange: (v) => set({ [key]: v.replace(/[^0-9.]/g, '') }) });
  return (
    <FormModal title="Edit property" owner={{ value: form.owner_user_id, onChange: (v) => set({ owner_user_id: v }) }} onClose={onClose} save={save} busy={busy} error={error} needs={!form.name.trim() && 'a name'}>
      <Fields>
        <TextInput label="Short name" {...box('name')} />
        <Select label="Status" {...box('status')} options={['owned', 'refurb', 'let', 'void', 'for_sale', 'sold'].map((s) => ({ value: s, label: stored(s) }))} />
        <TextInput label="Address" {...box('address')} />
        <TextInput label="Postcode" value={form.postcode} onChange={(v) => set({ postcode: v.toUpperCase() })} />
        <Select label="Strategy" info="Decides which compliance checks apply" {...box('strategy')} options={STRATEGIES} />
        <Select label="Letting agent" hint={agents.data?.length ? null : 'Add a contact with type Letting agent first'} {...box('letting_agent_id')}
          options={[{ value: '', label: 'None' }, ...(agents.data || []).map((c) => ({ value: c.id, label: c.company ? `${c.company} (${c.name})` : c.name }))]} />
      </Fields>
      <CustomFieldInputs only="needed" defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
      <Rows>
        <More name="edit-property:home" label="The home" hint="Type, bedrooms, floor area, parking" values={HOME_FIELDS.map((f) => form[f.key])}>
          <Fields>
            {HOME_FIELDS.map((f) => (f.type === 'select'
              ? <Select key={f.key} label={f.label} {...box(f.key)} options={[...new Set([...f.options, form[f.key]])].map((value) => ({ value, label: value || 'Not set' }))} />
              : <TextInput key={f.key} label={f.label} info={f.hint} inputMode={f.type === 'text' ? undefined : 'decimal'} value={form[f.key]}
                  onChange={(v) => set({ [f.key]: f.type === 'whole' ? v.replace(/\D/g, '') : f.type === 'number' ? v.replace(/[^0-9.]/g, '') : v })} />))}
          </Fields>
        </More>
        <More name="edit-property:buying" label="Buying it" hint={prices ? 'Date, price, costs, tenure' : 'Date, tenure'} values={[form.acquired_on, form.tenure, ...(prices ? [form.purchase_price, form.purchase_costs] : [])]}>
          <Fields>
            <TextInput label="Bought on" type="date" {...box('acquired_on')} />
            <TextInput label="Tenure" {...box('tenure')} />
            {prices && <TextInput label="Purchase price (£)" {...pounds('purchase_price')} />}
            {prices && <TextInput label="Buying costs (£)" info="Stamp duty, legal, survey" {...pounds('purchase_costs')} />}
          </Fields>
        </More>
        <More name="edit-property" hint="Nation, UPRN, calendar" values={[form.nation, form.uprn, form.calendar_target, ...Object.values(form.custom)]}>
          <Fields>
            <Select label="Nation" {...box('nation')} options={NATIONS} />
            <TextInput label="UPRN" info="The official number for this address" {...box('uprn')} />
            <Select label="Calendar" info="Where its viewings and events go" {...box('calendar_target')}
              options={[{ value: '', label: 'Default' }, { value: 'personal', label: 'Personal' }, { value: 'work', label: 'Work' }]} />
          </Fields>
          <CustomFieldInputs only="rest" defs={defs} value={form.custom} onChange={(custom) => set({ custom })} />
        </More>
      </Rows>
    </FormModal>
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
      toastSaved();
      onSaved();
    } catch (e) {
      setError(e);
    }
  };
  return (
    <FormModal title="Transfer to another entity" onClose={onClose} save={save} saveLabel="Transfer" error={error} enter={false} needs={!entityId && 'a new owner'}>
      <Fields>
        <Select label="New owner" value={entityId} onChange={setEntityId} options={others.map((e) => ({ value: e.id, label: e.name }))} />
        <TextInput label="From" type="date" value={date} onChange={setDate} />
      </Fields>
      <Notice tone="warning">Stamp duty and capital gains tax may apply. Past records stay with the old owner.</Notice>
    </FormModal>
  );
}

function Compliance({ p, canWrite }) {
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings');
  const [error, setError] = useState(null);
  const [key, setKey] = useState(0);
  const [expanded, setExpanded] = useState({});
  const [editing, setEditing] = useState(null);
  const [epcCerts, setEpcCerts] = useState(() => p.area_data?.epc?.certificates || []);
  const [epcBusy, setEpcBusy] = useState(false);
  const [epcChecked, setEpcChecked] = useState(() => Boolean(p.area_data?.epc));
  const [epcError, setEpcError] = useState(null);
  const [epcAttachBusy, setEpcAttachBusy] = useState(null);
  const rules = rulesFor(settings.data?.compliance_rules, p);
  const every = rulesFor(settings.data?.compliance_rules, p, { areas: true });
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
  const lookupEpc = async (rowId) => {
    if (rowId) setExpanded((prev) => ({ ...prev, [rowId]: true }));
    setEpcBusy(true);
    setEpcError(null);
    try {
      const res = await api.post(`/api/properties/${p.id}/area-data`, {});
      const certs = res?.area_data?.epc?.certificates || res?.epc?.certificates || [];
      setEpcCerts(certs);
      setEpcChecked(true);
      if (!certs.length) showToast('No EPC certificates found on the register for this property.');
    } catch (e) {
      setEpcError(e);
    } finally {
      setEpcBusy(false);
    }
  };
  const attachEpc = async (certificate) => {
    setEpcAttachBusy(certificate);
    setEpcError(null);
    try {
      await api.post(`/api/properties/${p.id}/epc-compliance`, { certificate });
      setKey((k) => k + 1);
      toastSaved('EPC certificate attached.');
    } catch (e) {
      setEpcError(e);
    } finally {
      setEpcAttachBusy(null);
    }
  };
  const label = (k) => (settings.data?.compliance_rules || []).find((r) => r.key === k)?.label ?? k;
  // What a council licence costs and where it comes from.
  const licence = (c) => {
    const area = c.area_id && (settings.data?.area_rules || []).find((a) => a.id === c.area_id);
    return area ? { ...area, says: [area.label, licencePrice(area, c.cost)].filter(Boolean).join(' · ') } : null;
  };
  // Left as missing while another record for the same check has a date. It raises no alert (certificates.js).
  const replaced = (c) => c.status === 'missing' && (items.data || []).some((o) => o.id !== c.id && o.rule_key === c.rule_key && !['missing', 'not_needed'].includes(o.status));
  const toggleOpen = (id) => setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  const doneEditing = () => {
    setEditing(null);
    setKey((k) => k + 1);
  };

  return (
    <div className="space-y-3 sm:space-y-4">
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
          info="Rules and intervals are set in Settings › Portfolio · expand a check for certificates and Drive folders"
          actions={canWrite && <div className="flex flex-wrap items-center gap-2"><PortalLinkButton kind="compliance_upload" propertyId={p.id} label="Upload link" /><Button onClick={() => setEditing({})}>Add check</Button></div>}
        />
        {items.loading ? (
          <Loading />
        ) : !(items.data || []).length ? (
          <p className="px-3 pb-5 text-sm text-muted sm:px-4">Nothing yet.</p>
        ) : (
          <div className="divide-y divide-line border-t border-line">
            <div className="hidden grid-cols-[minmax(0,1.6fr)_110px_130px_110px_220px] gap-3 bg-paper/60 px-3 py-2 text-xs font-medium text-muted sm:grid sm:px-4">
              <span>Check</span>
              <span>Last done</span>
              <span>Next due</span>
              <span>Status</span>
              <span className="sr-only">Actions</span>
            </div>
            {items.data.map((c) => {
              const isOpen = !!expanded[c.id];
              const isEpc = c.rule_key === 'epc';
              const council = licence(c);
              return (
                <div key={c.id}>
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:grid sm:grid-cols-[minmax(0,1.6fr)_110px_130px_110px_220px] sm:items-center sm:gap-3 sm:px-4 hover:bg-paper/40">
                    <button
                      type="button"
                      onClick={() => toggleOpen(c.id)}
                      aria-expanded={isOpen}
                      className="flex w-full min-w-0 items-center gap-2 text-left text-sm font-medium text-ink"
                    >
                      <Caret open={isOpen} />
                      <span className="min-w-0">
                        <span className="block truncate">{label(c.rule_key)}</span>
                        {council && <span className="block text-xs font-normal text-muted">{council.says}</span>}
                      </span>
                    </button>
                    <span className="text-sm text-muted  sm:text-ink">{dayMonth(c.last_done)}</span>
                    <span>
                      {c.next_due ? <Tag tone={dueTone(c.next_due)}>{dueLabel(c.next_due)}</Tag> : <span className="text-sm text-muted">—</span>}
                    </span>
                    <span>
                      <Tag tone={c.status === 'ok' ? 'success' : c.status === 'missing' && !replaced(c) ? 'danger' : 'neutral'}>
                        {replaced(c) ? 'replaced' : c.status.replace('_', ' ')}
                      </Tag>
                    </span>
                    <div className="flex items-center justify-end gap-1">
                      {isEpc && canWrite && (
                        <Button disabled={epcBusy} onClick={() => lookupEpc(c.id)}>
                          {epcBusy ? 'Checking…' : 'Look up EPC'}
                        </Button>
                      )}
                      <Button onClick={() => toggleOpen(c.id)}>
                        {isOpen ? 'Hide files' : 'Files'}
                      </Button>
                      {canWrite && (
                        <Button onClick={() => setEditing(c)}>
                          Edit
                        </Button>
                      )}
                    </div>
                  </div>
                  {isOpen && (
                    <div className="space-y-3 border-t border-line bg-paper/40 px-3 py-3 sm:px-4">
                      {c.notes && <p className="text-xs text-muted">{c.notes}</p>}
                      {c.reference && <p className="text-xs text-muted">Number {c.reference}</p>}
                      {council && (
                        <p className="text-xs text-muted">
                          {[council.until && `The council’s scheme ends ${dayMonth(council.until)}`, council.notes].filter(Boolean).join('. ')}{' '}
                          {safeUrl(council.url) && <a className="text-ink underline decoration-edge underline-offset-2" href={safeUrl(council.url)} target="_blank" rel="noreferrer noopener">Council page ↗</a>}
                        </p>
                      )}
                      {isEpc && (
                        <div className="panel-inset p-3 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Heading as="h3" size="label">EPC register lookup</Heading>
                            {canWrite && (
                              epcChecked
                                ? <RefreshButton label="Re-check EPC register" busy={epcBusy} onClick={() => lookupEpc(c.id)} />
                                : <Button disabled={epcBusy} onClick={() => lookupEpc(c.id)}>{epcBusy ? 'Checking…' : 'Check register'}</Button>
                            )}
                          </div>
                          <ErrorNotice error={epcError} />
                          {epcCerts.length > 0 ? (
                            <ul className="divide-y divide-line">
                              {epcCerts.map((cert) => (
                                <li key={cert.certificate || cert.lodged} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                                  <div className="min-w-0">
                                    <span className="font-medium text-ink">
                                      Band {cert.band || '—'}{cert.score ? ` (${cert.score})` : ''}
                                    </span>
                                    <span className="text-muted">
                                      {[cert.address, cert.lodged && `Lodged ${dayMonth(cert.lodged)}`, cert.expires && `Expires ${dayMonth(cert.expires)}`].filter(Boolean).map((s) => ` · ${s}`).join('')}
                                    </span>
                                  </div>
                                  {canWrite && cert.certificate && (
                                    <Button disabled={epcAttachBusy === cert.certificate} onClick={() => attachEpc(cert.certificate)}>
                                      {epcAttachBusy === cert.certificate ? 'Attaching…' : 'Attach certificate'}
                                    </Button>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-muted">
                              {epcChecked
                                ? 'No EPC certificates found on the gov.uk register for this postcode. Upload a certificate file below instead.'
                                : 'Look up the latest certificate from the gov.uk EPC register, or upload a certificate file below.'}
                            </p>
                          )}
                        </div>
                      )}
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
          title={editing.id ? 'Edit check' : 'Add check'}
          path="compliance"
          record={editing.id ? editing : null}
          fields={complianceFields(every)}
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
  const session = useSession();
  const {period,picker} = useFinancePeriod();
  const books = useBooks({property_id:p.id,detail:'property'},period);
  if(books.loading) return <Loading/>;
  if(books.error) return <ErrorNotice error={books.error} onRetry={books.reload}/>;
  const rows = books.data.lines || [];
  const fromFa = books.data.connected.some(c=>c.entity_id===p.entity_id);
  const mine = books.data?.properties?.find((x) => x.property_id === p.id) || { income: 0, costs: 0 };
  const capital = mine.capital || 0;
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">{picker} {period.from} to {period.to}</div>
      <FigureRow label="Money in figures">
        <Stat label={`Income ${period.label}`} value={money(mine.income)} />
        <Stat label={`Running costs ${period.label}`} value={money(mine.costs)} />
        <Stat label="Capital spent this period" value={money(capital)} hint="Adds to the base cost for capital gains" />
      </FigureRow>
      <Card padded={false}>
        <TableHeader title="Money in and out" subtitle={fromFa ? 'From FreeAgent. Change lines there.' : 'From posted agent statements. Connect FreeAgent in Settings to use your books.'} />
        <Table rows={rows} empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">{fromFa ? (books.data.untied?.length ? 'No FreeAgent lines are tied to this property in this period. Tie them below, or link it to its FreeAgent property or project in Settings › Finance.' : 'No FreeAgent lines in this period. Try another period.') : 'No entries for this period.'}</p>}
          columns={[
            { key: 'date', label: 'Date', render: (l) => dayMonth(l.date) },
            { key: 'category', label: 'Category' },
            { key: 'description', label: 'Description' },
            { key: 'capital_or_revenue', label: 'Type', render: (l) => (l.capital_or_revenue === 'capital' ? <Tag>capital</Tag> : '—') },
            { key: 'entity_id', label: 'Booked to', render: (l) => <EntityChip id={l.entity_id} /> },
            { key: 'amount', label: 'Amount', align: 'right', render: (l) => <span className={l.amount < 0 ? 'text-ink' : 'text-brand'}>{money(l.amount)}</span> },
          ]} />
      </Card>
      {fromFa && books.data.untied?.length > 0 && <UntiedLines p={p} lines={books.data.untied} canChange={session.isOwner} onDone={books.reload} />}
    </div>
  );
}

/**
 * The owner's FreeAgent lines that name no property, so they are in no property's figures (F-499).
 * Ticking them ties them to this one. It changes NectarOS only, not FreeAgent.
 */
function UntiedLines({ p, lines, canChange, onDone }) {
  const ticked = useTicked(lines.map((l) => l.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const tie = async (propertyId) => {
    setBusy(true);
    setError(null);
    try {
      await api.put('/api/freeagent/lines/property', { ids: ticked.ids, property_id: propertyId });
      ticked.clear();
      await onDone();
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const sum = (sign) => lines.filter((l) => l.amount * sign > 0).reduce((t, l) => t + Math.abs(l.amount), 0);
  return (
    <Card title="Not tied to a property" subtitle={`${money(sum(1))} in, ${money(sum(-1))} out`}
      info="FreeAgent has these lines under the owner, with no property on them, so no property’s figures count them. Tie the ones that belong here. NectarOS remembers it, and FreeAgent is not changed.">
      <ErrorNotice error={error} />
      {canChange && <div className="flex flex-wrap items-center gap-2 border-b border-line pb-2.5">
        <span className="mr-auto text-xs text-muted">{ticked.ids.length ? `${ticked.ids.length} selected` : 'Tick the lines that belong to this property'}</span>
        {ticked.ids.length < lines.length ? <Button onClick={ticked.all}>Select all</Button> : <Button onClick={ticked.clear}>Clear</Button>}
        <Button disabled={busy || !ticked.ids.length} onClick={() => tie(null)}>Not for one property</Button>
        <Button variant="primary" disabled={busy || !ticked.ids.length} onClick={() => tie(p.id)}>Tie to {p.name}</Button>
      </div>}
      <ul className="max-h-96 divide-y divide-line overflow-y-auto">
        {lines.map((l) => (
          <li key={l.id}>
            <label className="flex items-start gap-2.5 py-2 text-sm">
              {canChange && <RowTick ticked={ticked} id={l.id} name={l.description || l.category} />}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ink">{l.description || l.category}</span>
                <span className="block text-2xs text-muted">{[dayMonth(l.date), l.category].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={cx('shrink-0 tabular-nums', l.amount > 0 && 'text-brand')}>{money(l.amount)}</span>
            </label>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export { Stat };
