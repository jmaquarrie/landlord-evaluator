import EnrolRecords from '../components/EnrolRecords.jsx';
import { RowTick, TickedBar, useTicked } from '../components/SelectRows.jsx';
import { PropertyEdit } from './PropertyPage.jsx';
import { Suspense, lazy, useMemo, useState } from 'react';
import { Button, Card, IconButton, Sections, Segmented, Select, Tag, TextInput, Toggle, Heading, FigureRow, Stat } from '../../components/ui.jsx';
import InlineCell from '../components/InlineCell.jsx';
import RecordDrawer from '../components/RecordDrawer.jsx';
import { toastSaved } from '../toast.js';
import { OWNERS_SECTIONS } from '../../lib/pageSections.js';
import { useKept } from '../../lib/remembered.js';
import { money, rentByProperty } from '../fields.js';
import { DEFAULT_COLUMNS, MONEY_COLUMNS, RETURN_COLUMNS, allColumns, shownColumns } from '../portfolioColumns.js';
import { ownerName } from '../components/RecordOwner.jsx';
import ColumnEditor from '../components/ColumnEditor.jsx';
import PropertyPhoto from '../components/PropertyPhoto.jsx';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { CustomFieldInputs, EntityChip, EntityDot, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty, SkeletonTable, Table, TableHeader, formatCustom, useFieldDefs } from '../components.jsx';
import { ENTITY_KINDS, NATIONS, dayMonth, kindLabel, sharePct, todayIso, STRATEGIES } from '../format.js';
import { stored } from '../../lib/format.js';
import FormModal, { Fields, More } from '../components/FormModal.jsx';
import { needsOwnFields } from '../../lib/formWords.js';

// The map library loads only when the map is opened.
const PropertyMap = lazy(() => import('../components/PropertyMap.jsx'));

export default function PortfolioPage({ tab }) {
  if (OWNERS_SECTIONS.some((s) => s.id === tab)) return <OwnersPage section={tab} />;
  return (
    <RequireServer title="Portfolio">
      <PropertiesTab />
    </RequireServer>
  );
}

/** Contacts > Owners: who owns the properties, and the people behind them. */
export function OwnersPage({ section }) {
  return (
    <RequireServer title="Owners">
      <Sections name="owners" sections={OWNERS_SECTIONS} wanted={section === 'people' ? 'people' : null}>
        {(id) => (id === 'people' ? <PeopleTab /> : <EntitiesTab />)}
      </Sections>
    </RequireServer>
  );
}

const CELL = 'px-3 py-3 sm:px-4 sm:py-3.5';

const Money = ({ value }) => (value == null ? '—' : <span className={value < 0 ? 'text-rose-700' : undefined}>{value < 0 && '−'}{money(Math.abs(value))}</span>);

const percent = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`);

/** What one cell says. Anything without a rule of its own is shown as it is saved. */
function cell(key, { ownerOf, rents, agents, profits, equities, returns }) {
  // An empty home shows what it earns now, and under it what it would earn let again.
  const rate = (field) => (p) => {
    const r = returns.get(p.id);
    if (!r?.now) return '—';
    if (field === 'cashOnCash' && r.allCashOut) return 'All cash out';
    return <span className={r.now[field] < 0 ? 'text-rose-700' : undefined}>{percent(r.now[field])}{r.ifLet && <span className="block text-xs text-muted">{percent(r.ifLet[field])} if let</span>}</span>;
  };
  return {
    net_yield: rate('netYield'), cash_on_cash: rate('cashOnCash'), return_on_equity: rate('returnOnEquity'), total_return: rate('totalReturn'),
    verdict: (p) => { const v = returns.get(p.id)?.verdict; return v ? <Tag tone={v.tone}>{v.label}</Tag> : '—'; },
    entity_id: (p) => <EntityChip id={p.entity_id} />,
    nation: (p) => NATIONS.find((n) => n.value === p.nation)?.label ?? p.nation,
    status: (p) => <Tag>{String(p.status).replace('_', ' ')}</Tag>,
    acquired_on: (p) => dayMonth(p.acquired_on),
    purchased_year: (p) => (p.acquired_on ? String(p.acquired_on).slice(0, 4) : '—'),
    profit_month: (p) => <Money value={profits.get(p.id)} />,
    equity: (p) => <Money value={equities.get(p.id)} />,
    rent: (p) => (rents[p.id] ? money(rents[p.id]) : '—'),
    strategy: (p) => STRATEGIES.find((s) => s.value === p.strategy)?.label ?? '—',
    tenure: (p) => stored(p.tenure),
    purchase_price: (p) => (p.purchase_price == null ? '—' : money(p.purchase_price)),
    owner_user_id: (p) => ownerOf(p.owner_user_id) || '—',
    letting_agent_id: (p) => agents[p.letting_agent_id] || '—',
  }[key] || ((p) => (p[key] === '' || p[key] == null ? '—' : String(p[key])));
}

function PropertiesTab() {
  const session = useSession();
  const filter = entityFilter(session);
  const list = useLoad(async () => {
    const rows = await api.get('/api/properties', { ...filter, sort: 'name', limit: 5000 });
    return session.property ? rows.filter((p) => p.id === session.property.id) : rows;
  }, JSON.stringify([filter, session.property?.id]));
  const [adding, setAdding] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [peekId, setPeekId] = useState(null);
  const ticked = useTicked((list.data || []).map((p) => p.id));
  const [editingColumns, setEditingColumns] = useState(false);
  const [view, setView] = useKept('portfolio:view', 'list');
  const defs = useFieldDefs('property');
  const all = allColumns(defs.data).filter((c) => session.can('finance') || !MONEY_COLUMNS.includes(c.key));
  const shown = shownColumns(session.preferences?.portfolio, all);
  const has = (key) => shown.some((c) => c.key === key);
  // Rent and equity are in the totals at the top. The rest load only when a column shows them.
  const tenancies = useLoad(() => api.get('/api/tenancies', { limit: 5000 }), 'portfolio-rents');
  // Profit is income less running costs from the books. Equity is the latest value less what is owed (F-476, F-477).
  const wantProfit = view === 'list' && has('profit_month');
  const month = todayIso().slice(0, 7);
  const books = useLoad(() => (wantProfit ? api.get('/api/reports/books', { ...filter, from: `${month}-01`, to: todayIso() }) : Promise.resolve(null)), JSON.stringify(['portfolio-profit', wantProfit, filter, month]));
  const profits = new Map((books.data?.properties || []).map((r) => [r.property_id, r.net]));
  const worth = useLoad(() => api.get('/api/reports/net-worth', filter), JSON.stringify(['portfolio-equity', filter]));
  const equities = new Map((worth.data?.entities || []).flatMap((e) => e.properties).map((r) => [r.property_id ?? r.id, r.equity]));
  const wantReturns = view === 'list' && RETURN_COLUMNS.some(has);
  const performance = useLoad(() => (wantReturns ? api.get('/api/reports/performance', filter) : Promise.resolve(null)), JSON.stringify(['portfolio-returns', wantReturns, filter]));
  const returns = new Map((performance.data?.properties || []).map((r) => [r.property_id, r]));
  // Weakest first, as in Finance › Reports, once the returns are in.
  const place = new Map((performance.data?.properties || []).map((r, i) => [r.property_id, i]));
  const ordered = (rows) => (place.size ? [...rows].sort((a, b) => (place.get(a.id) ?? 1e6) - (place.get(b.id) ?? 1e6)) : rows);
  const wantAgents = has('letting_agent_id');
  const contacts = useLoad(() => (wantAgents ? api.get('/api/contacts', { limit: 5000 }) : Promise.resolve([])), `portfolio-agents-${wantAgents}`);
  const rents = rentByProperty(tenancies.data || [], todayIso());
  const agents = Object.fromEntries((contacts.data || []).map((c) => [c.id, c.company || c.name]));
  const mapRows = useMemo(() => (list.data || []).map((p) => {
    const owner = session.entityById[p.entity_id];
    return { deal: p, owner: owner?.name, colour: owner?.color, rent: rentByProperty(tenancies.data || [], todayIso())[p.id] };
  }), [list.data, tenancies.data, session.entityById]);
  const groups = useMemo(() => {
    const byEntity = new Map();
    for (const p of list.data || []) {
      const id = p.entity_id || 'unassigned';
      if (!byEntity.has(id)) {
        const entity = session.entityById[p.entity_id] || null;
        byEntity.set(id, { id, entity, name: entity?.name || 'Unassigned', properties: [] });
      }
      byEntity.get(id).properties.push(p);
    }
    return [...byEntity.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [list.data, session.entityById]);
  const totals = useMemo(() => {
    const mine = new Set((list.data || []).filter((p) => p.status !== 'sold').map((p) => p.id));
    const worths = (worth.data?.entities || []).flatMap((e) => e.properties).filter((r) => mine.has(r.property_id));
    const sum = (key) => worths.reduce((t, r) => t + (Number(r[key]) || 0), 0);
    const rent = rentByProperty(tenancies.data || [], todayIso());
    const tenanted = [...mine].filter((id) => id in rent);
    return { count: mine.size, let: tenanted.length, rent: tenanted.reduce((t, id) => t + rent[id], 0), value: sum('value'), debt: sum('debt'), equity: sum('equity'), unvalued: worths.filter((r) => r.value == null).length };
  }, [list.data, worth.data, tenancies.data]);
  const writable = session.entities.filter((e) => session.canWrite(e.id));
  const useGrouping = view === 'list' && groups.length > 0 && !session.entity;
  const statusOptions = [
    { value: 'active', label: 'Active' },
    { value: 'refurb', label: 'Refurb' },
    { value: 'void', label: 'Void' },
    { value: 'pipeline', label: 'Pipeline' },
    { value: 'sold', label: 'Sold' },
  ];
  const strategyOptions = [{ value: '', label: 'Not set' }, ...STRATEGIES];
  const saveInline = async (p, patch) => {
    await api.patch(`/api/properties/${p.id}`, patch);
    list.reload();
    toastSaved('Property updated');
  };
  const makeColumns = (omitEntity = false) => [
    ...(session.isOwner ? [{ key: 'tick', label: '', className: 'hidden w-10 sm:table-cell', render: (p) => <span onClick={(e) => e.stopPropagation()}><RowTick ticked={ticked} id={p.id} name={p.name} /></span> }] : []),
    { key: 'name', label: 'Property', className: `${CELL} min-w-[200px]`, render: (p) => (
      <div className="flex min-w-0 items-center gap-3">
        <PropertyPhoto property={p} className="h-12 w-16 shrink-0" />
        <div className="min-w-0">
          <div className="truncate font-medium text-ink">{p.name}</div>
          {p.postcode && <div className="truncate text-xs text-muted">{p.postcode}</div>}
        </div>
      </div>
    ) },
    ...shown
      .filter((c) => !(omitEntity && c.key === 'entity_id'))
      .map((c) => ({
        key: c.key,
        label: c.label,
        className: `${CELL} ${c.key === 'entity_id' ? 'whitespace-nowrap' : ''}`,
        render: c.def
          ? (p) => formatCustom(c.def, p.custom?.[c.def.key])
          : c.key === 'status'
            ? (p) => (
                <InlineCell
                  field="status"
                  type="select"
                  label={`${p.name} status`}
                  value={p.status || 'active'}
                  display={<Tag>{String(p.status || 'active').replace('_', ' ')}</Tag>}
                  options={statusOptions}
                  canEdit={session.canWrite(p.entity_id)}
                  onSave={(patch) => saveInline(p, patch)}
                />
              )
            : c.key === 'strategy'
              ? (p) => (
                  <InlineCell
                    field="strategy"
                    type="select"
                    label={`${p.name} strategy`}
                    value={p.strategy || ''}
                    display={STRATEGIES.find((s) => s.value === p.strategy)?.label ?? '—'}
                    options={strategyOptions}
                    canEdit={session.canWrite(p.entity_id)}
                    onSave={(patch) => saveInline(p, patch)}
                  />
                )
              : cell(c.key, { ownerOf: (id) => ownerName(session, id), rents, agents, profits, equities, returns }),
      })),
    { key: '_peek', label: '', className: `${CELL} w-9`, align: 'right', render: (p) => (
      <IconButton
        icon="eye"
        label={`Quick peek ${p.name}`}
        onClick={(e) => { e.stopPropagation(); setPeekId(p.id); }}
      />
    ) },
    { key: 'edit', label: '', className: CELL, align: 'right', render: (p) => <PropertyEdit property={p} onSaved={list.reload} /> },
  ];
  const emptyState = <div className="p-3 sm:p-4"><SectionEmpty title="No properties yet" body={session.entities.length ? 'Add your first property, or switch to Household to see all of them.' : 'Create an owning entity first (Contacts › Owners), then add properties to it.'} /></div>;
  return (
    <>
    <PageHeader title="My Properties"
      menu={[view === 'list' && { label: 'Edit columns', onClick: () => setEditingColumns(true) }]}
      main={writable.length > 0 && { label: 'New property', onClick: () => setAdding(true) }} />
    {totals.count > 0 && tenancies.data && worth.data && (
      <FigureRow label="Portfolio in figures" className="mb-3 sm:mb-4">
        <Stat label="Rent a month" value={money(totals.rent)} hint={totals.let === totals.count ? 'All let' : `${totals.let} of ${totals.count} let`} />
        <Stat label="Value" value={money(totals.value)} hint={totals.unvalued ? `${totals.unvalued} not valued` : 'Latest valuations'} />
        <Stat label="Equity" value={money(totals.equity)} tone={totals.equity < 0 ? 'danger' : 'neutral'} hint={`After ${money(totals.debt)} of borrowing`} />
        <Stat label="Loan to value" value={totals.value > 0 ? `${Math.round((totals.debt / totals.value) * 100)}%` : '—'} tone={totals.value > 0 && totals.debt / totals.value > 0.75 ? 'warning' : 'neutral'} hint="75% is the usual limit" />
      </FigureRow>
    )}
    <Card padded={false}>
      <TableHeader title="Properties" subtitle={`${list.data?.length ?? 0} ${session.entity ? `in ${session.entity.name}` : 'across all entities'}`}
        actions={<>
          <Segmented size="sm" label="Show properties as" value={view} onChange={setView} options={[{ value: 'list', label: 'List' }, { value: 'map', label: 'Map' }]} />
        </>} />
      <div className="px-3 sm:px-4"><ErrorNotice error={list.error} onRetry={list.reload} /><ErrorNotice error={books.error || worth.error || performance.error} /></div>
      {list.loading ? <div className="p-3 sm:p-4"><SkeletonTable rows={6} cols={5} /></div> : view === 'map' && list.data?.length ? (
        <Suspense fallback={<Loading />}><PropertyMap rows={mapRows} /></Suspense>
      ) : (
        <>
        <div className="hidden px-3 pb-2 empty:hidden sm:block sm:px-4">
          <TickedBar ticked={ticked} total={list.data?.length || 0}><Button size="sm" variant="primary" onClick={() => setEnrolling(true)}>Enrol in a recipe</Button></TickedBar>
        </div>
        {useGrouping ? (
          <Table
            groups={groups.map((g) => ({ id: g.id, rows: ordered(g.properties), head: <>
              {g.entity && <EntityDot entity={g.entity} className="h-2.5 w-2.5 shrink-0" />}
              <span className="truncate text-xs font-semibold text-ink">{g.name}</span>
              <Tag tone="neutral" className="shrink-0 tabular-nums">{g.properties.length} propert{g.properties.length === 1 ? 'y' : 'ies'}</Tag>
            </> }))}
            onRowClick={(p) => navigate(`/property/${p.id}`)}
            empty={emptyState}
            columns={makeColumns(true)}
          />
        ) : (
          <Table
            rows={ordered(list.data || [])}
            onRowClick={(p) => navigate(`/property/${p.id}`)}
            empty={emptyState}
            columns={makeColumns(false)}
          />
        )}
        </>
      )}
      {enrolling && <EnrolRecords recordType="property" recordIds={ticked.ids} onClose={() => setEnrolling(false)} onDone={ticked.clear} />}
      {editingColumns && (
        <ColumnEditor all={all} shown={shown.map((c) => c.key)} standard={DEFAULT_COLUMNS} onClose={() => setEditingColumns(false)}
          onSave={(columns) => session.updatePreferences({ portfolio: columns && { columns } })} />
      )}
      {adding && <AddPropertyModal entities={writable} defaultEntity={session.entity?.id} onClose={() => setAdding(false)} onSaved={(p) => navigate(`/property/${p.id}`)} />}
      <RecordDrawer
        type="property"
        id={peekId}
        ids={(list.data || []).map((p) => p.id)}
        onClose={() => setPeekId(null)}
        onPickId={setPeekId}
        onSaved={() => list.reload()}
      />
    </Card>
    </>
  );
}

export function AddPropertyModal({ entities, defaultEntity, onClose, onSaved }) {
  const defs = useFieldDefs('property');
  const [form, setForm] = useState({ entity_id: defaultEntity || entities[0]?.id || '', name: '', address: '', postcode: '', nation: 'england', tenure: 'freehold', acquired_on: '', custom: {} });
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { ...form, acquired_on: form.acquired_on || null };
      onSaved(await api.post('/api/properties', body));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal title="New property" owner={{ value: form.owner_user_id, onChange: (v) => set({ owner_user_id: v }) }} onClose={onClose} save={save} busy={busy} error={error}
      needs={[!form.name.trim() && 'a name', !form.entity_id && 'an owner', ...needsOwnFields(defs.data, form.custom)]}>
      <Fields>
        <TextInput label="Short name" placeholder="12 Sample Street" value={form.name} onChange={(v) => set({ name: v })} />
        <Select label="Owned by" value={form.entity_id} onChange={(v) => set({ entity_id: v })} options={entities.map((e) => ({ value: e.id, label: e.name }))} />
        <TextInput label="Address" value={form.address} onChange={(v) => set({ address: v })} />
        <TextInput label="Postcode" value={form.postcode} onChange={(v) => set({ postcode: v.toUpperCase() })} />
      </Fields>
      <CustomFieldInputs only="needed" defs={defs.data} value={form.custom} onChange={(custom) => set({ custom })} />
      <More name="property" hint="Bought on, strategy, nation, tenure">
        <Fields>
          <TextInput label="Bought on" type="date" info="Starts the ownership history" value={form.acquired_on} onChange={(v) => set({ acquired_on: v })} />
          <Select label="Strategy" info="Decides which compliance checks apply" value={form.strategy || 'single_let'} onChange={(v) => set({ strategy: v })} options={STRATEGIES} />
          <Select label="Nation" value={form.nation} onChange={(v) => set({ nation: v })} options={NATIONS} />
          <Select label="Tenure" value={form.tenure} onChange={(v) => set({ tenure: v })} options={[{ value: 'freehold', label: 'Freehold' }, { value: 'leasehold', label: 'Leasehold' }, { value: 'share_of_freehold', label: 'Share of freehold' }]} />
        </Fields>
        <CustomFieldInputs only="rest" defs={defs.data} value={form.custom} onChange={(custom) => set({ custom })} />
      </More>
    </FormModal>
  );
}

function EntitiesTab() {
  const session = useSession();
  const [adding, setAdding] = useState(false);
  const ownership = useLoad(
    () => Promise.all(session.entities.map((e) => api.get(`/api/entities/${e.id}/ownership`, { at: todayIso() }))),
    session.entities.map((e) => e.id).join(','),
  );
  const people = useLoad(() => api.get('/api/people', { sort: 'name' }), 'people');
  const personName = (id) => people.data?.find((p) => p.id === id)?.name ?? '…';
  return (
    <div className="space-y-4">
      <PageHeader title="Owners" main={session.isOwner && { label: 'New entity', onClick: () => setAdding(true) }} />
      <ErrorNotice error={ownership.error} />
      {session.entities.length === 0 && (
        <SectionEmpty title="No owning entities yet" body="An entity is whatever holds title: a joint personal holding, a sole holding, or a limited company. Add one for each." />
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {session.entities.map((e, i) => {
          const o = ownership.data?.[i];
          return (
            <button key={e.id} type="button" onClick={() => navigate(`/entity/${e.id}`)} className="panel-inset p-3 sm:p-4 text-left transition hover:border-ink/30">
              <div className="flex items-center gap-2">
                <EntityDot entity={e} className="h-3 w-3" />
                <Heading as="h2" size="title">{e.name}</Heading>
              </div>
              <p className="mt-0.5 text-sm text-muted">{kindLabel(e.kind)}{e.company_number ? ` · ${e.company_number}` : ''}</p>
              <div className="mt-4 space-y-1.5">
                {o?.lookThrough?.map((s) => (
                  <div key={s.person_id} className="flex justify-between text-sm"><span>{personName(s.person_id)}</span><span className="tabular-nums font-medium">{sharePct(s.share)}</span></div>
                ))}
                {o && o.lookThrough.length === 0 && <p className="text-sm text-muted">No shares recorded yet.</p>}
                {o?.problems?.length > 0 && <Tag tone="warning">{o.problems[0]}</Tag>}
                {o?.incomeTaxSplit?.[0]?.basis === 'married_50_50' && (
                  <p className="pt-1 text-xs text-muted">Income tax split 50/50 (married couple, no Form 17 recorded).</p>
                )}
              </div>
            </button>
          );
        })}
      </div>
      {adding && <EntityModal onClose={() => setAdding(false)} onSaved={async (e) => { await session.reload(); navigate(`/entity/${e.id}`); }} />}
    </div>
  );
}

export function EntityModal({ entity, onClose, onSaved }) {
  const session = useSession();
  const colors = useLoad(() => api.get('/api/config/lists'), 'lists');
  const defs = useFieldDefs('entity');
  const [form, setForm] = useState(() => entity
    ? { name: entity.name, kind: entity.kind, color: entity.color || '', company_number: entity.company_number || '', freeagent_account: entity.freeagent_account || '', married_couple: entity.married_couple, notes: entity.notes || '', owner_user_id: entity.owner_user_id ?? null, custom: entity.custom || {} }
    : { name: '', kind: 'joint', color: '', company_number: '', freeagent_account: '', married_couple: false, notes: '', custom: {} });
  const [error, setError] = useState(null);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const palette = colors.data?.entity_colors || [];
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const used = new Set(session.allEntities.map((x) => x.color));
      const body = { ...form, color: form.color || palette.find((c) => !used.has(c)) || palette[0] || null };
      const kept = entity ? await api.patch(`/api/entities/${entity.id}`, body) : await api.post('/api/entities', body);
      toastSaved();
      onSaved(kept);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormModal title={entity ? 'Edit entity' : 'New owning entity'} owner={{ value: form.owner_user_id, onChange: (v) => set({ owner_user_id: v }) }} onClose={onClose} save={save} busy={busy} error={error}
      needs={[!form.name.trim() && 'a name', ...(entity ? [] : needsOwnFields(defs.data, form.custom))]}>
      <TextInput label="Name" placeholder="Joint holding A, or Example Properties Ltd" value={form.name} onChange={(v) => set({ name: v })} />
      <Fields>
        <Select label="Type" value={form.kind} onChange={(v) => set({ kind: v })} options={ENTITY_KINDS} />
        {['ltd_company', 'llp'].includes(form.kind) && <TextInput label="Company number" value={form.company_number} onChange={(v) => set({ company_number: v })} />}
      </Fields>
      {form.kind === 'joint' && (
        <Toggle label="Held by a married couple or civil partners" info="Split 50/50 unless a Form 17 date is recorded" checked={form.married_couple} onChange={(v) => set({ married_couple: v })} />
      )}
      <CustomFieldInputs only="needed" defs={defs.data} value={form.custom} onChange={(custom) => set({ custom })} />
      <More name="entity" hint="FreeAgent account, colour, notes" values={entity ? [form.freeagent_account, form.notes, ...Object.values(form.custom)] : []}>
        <Fields>
          <TextInput label="FreeAgent account" info="Which FreeAgent login holds this entity's books" value={form.freeagent_account} onChange={(v) => set({ freeagent_account: v })} />
        </Fields>
        <div>
          <div className="mb-1 text-xs font-medium text-muted">Colour</div>
          <div className="flex flex-wrap gap-2">
            {palette.map((c) => (
              <button key={c} type="button" aria-label={`Colour ${c}`} aria-pressed={form.color === c} onClick={() => set({ color: c })}
                className={`h-7 w-7 rounded-full border-2 ${form.color === c ? 'border-ink' : 'border-surface'}`} style={{ background: c }} />
            ))}
          </div>
        </div>
        <TextInput label="Notes" value={form.notes} onChange={(v) => set({ notes: v })} />
        <CustomFieldInputs only="rest" defs={defs.data} value={form.custom} onChange={(custom) => set({ custom })} />
      </More>
    </FormModal>
  );
}

function PeopleTab() {
  const session = useSession();
  const people = useLoad(() => api.get('/api/people', { sort: 'name' }), 'people');
  const [editing, setEditing] = useState(null);
  return (
    <Card title="People" actions={session.isOwner && <Button onClick={() => setEditing({})}>New person</Button>}>
      <ErrorNotice error={people.error} />
      {people.loading ? <Loading /> : (
        <Table rows={people.data} onRowClick={session.isOwner ? setEditing : undefined}
          empty={<p className="text-sm text-muted">No people yet. Add yourself and anyone you own property with.</p>}
          columns={[{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }]} />
      )}
      {editing && <PersonModal person={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); people.reload(); }} />}
    </Card>
  );
}

export function PersonModal({ person, onClose, onSaved }) {
  const [form, setForm] = useState({ name: person?.name || '', email: person?.email || '', phone: person?.phone || '', notes: person?.notes || '', other_income: person?.other_income ?? '', owner_user_id: person ? person.owner_user_id ?? null : undefined });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...form, other_income: form.other_income === '' || form.other_income === null ? null : Number(String(form.other_income).replace(/[^0-9.]/g, '')) };
      const kept = person ? await api.patch(`/api/people/${person.id}`, body) : await api.post('/api/people', body);
      toastSaved();
      onSaved(kept);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const box = (key) => ({ value: String(form[key] ?? ''), onChange: (v) => setForm((x) => ({ ...x, [key]: v })) });
  return (
    <FormModal title={person ? 'Edit person' : 'New person'} owner={{ value: form.owner_user_id, onChange: (v) => setForm({ ...form, owner_user_id: v }) }} onClose={onClose} save={save} busy={busy} error={error} needs={!form.name.trim() && 'a name'}>
      <TextInput label="Name" {...box('name')} />
      <Fields>
        <TextInput label="Phone" type="tel" {...box('phone')} />
        <TextInput label="Email" type="email" {...box('email')} />
      </Fields>
      <More name="person" hint="Other income, notes" values={person ? [form.other_income, form.notes] : []}>
        <TextInput label="Other taxable income a year (£)" inputMode="decimal" info="Salary, pensions and other profits" {...box('other_income')} />
        <TextInput label="Notes" {...box('notes')} />
      </More>
    </FormModal>
  );
}
