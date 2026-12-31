import EnrolRecords from '../components/EnrolRecords.jsx';
import { RowTick, useTicked } from '../components/SelectRows.jsx';
import { PropertyEdit } from './PropertyPage.jsx';
import { Suspense, lazy, useMemo, useState } from 'react';
import { Button, IconButton, Picker, Sections, Select, Tag, TextInput, Toggle, FigureRow, Stat } from '../../components/ui.jsx';
import InlineCell from '../components/InlineCell.jsx';
import RecordDrawer from '../components/RecordDrawer.jsx';
import { toastSaved } from '../toast.js';
import { OWNERS_SECTIONS } from '../../lib/pageSections.js';
import { useKept } from '../../lib/remembered.js';
import { money, rentByProperty } from '../fields.js';
import { DEFAULT_COLUMNS, MONEY_COLUMNS, RETURN_COLUMNS, allColumns, shownColumns } from '../portfolioColumns.js';
import { ownerName } from '../components/RecordOwner.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import BulkBar from '../components/BulkBar.jsx';
import ColumnEditor from '../components/ColumnEditor.jsx';
import PropertyPhoto from '../components/PropertyPhoto.jsx';
import { navigate, useNewLink } from '../../router.js';
import { rememberSequence } from '../../lib/recordSequence.js';
import { lookThrough, validateShares } from '../../lib/ownership.js';
import { api, loadAll, useLoad } from '../api.js';
import { entityFilter, useSession } from '../session.jsx';
import { CustomFieldInputs, EntityChip, EntityDot, ErrorNotice, Loading, PageHeader, RequireServer, SectionEmpty, SkeletonTable, formatCustom, useFieldDefs } from '../components.jsx';
import { ENTITY_KINDS, NATIONS, dayMonth, kindLabel, sharePct, todayIso, STRATEGIES } from '../format.js';
import { stored } from '../../lib/format.js';
import { evaluateFilterRules, groupListRows } from '../../lib/filterEngine.js';
import { EMPTY_RULE_FILTER } from '../components/FilterBuilder.jsx';
import { useSavedViews } from '../useSavedViews.js';
import { promptDialog } from '../ConfirmDialog.jsx';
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

const FORMAT = { received: 'money', rent: 'money', profit_month: 'money', equity: 'money', purchase_price: 'money', net_yield: 'percent', cash_on_cash: 'percent', return_on_equity: 'percent', total_return: 'percent' };
const STATUS_TONE = { owned: 'success', let: 'success', refurb: 'warning', void: 'danger', for_sale: 'info' };

const Money = ({ value }) => (value == null ? '—' : <span className={value < 0 ? 'text-rose-700' : undefined}>{value < 0 && '−'}{money(Math.abs(value))}</span>);

const percent = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`);

/** What one cell says. Anything without a rule of its own is shown as it is saved. */
function cell(key, { ownerOf, rents, agents, received, profits, equities, returns }) {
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
    acquired_on: (p) => dayMonth(p.acquired_on),
    purchased_year: (p) => (p.acquired_on ? String(p.acquired_on).slice(0, 4) : '—'),
    profit_month: (p) => <Money value={profits.get(p.id)} />,
    equity: (p) => <Money value={equities.get(p.id)} />,
    received: (p) => received.has(p.id) ? money(received.get(p.id)) : '—',
    rent: (p) => (rents[p.id] ? money(rents[p.id]) : '—'),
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
  const [sort, setSort] = useKept('portfolio:sort', { key: '', dir: 'asc' });
  const [status, setStatus] = useState('');
  const [owner, setOwner] = useState('');
  const [search, setSearch] = useState('');
  const [ruleFilter, setRuleFilter] = useState(EMPTY_RULE_FILTER);
  const [groupByKey, setGroupByKey] = useKept('portfolio:groupBy', 'owner');
  const [activeViewName, setActiveViewName] = useState('');
  const propertySavedViews = useSavedViews('properties');
  const defs = useFieldDefs('property');
  const all = allColumns(defs.data).filter((c) => session.can('finance') || !MONEY_COLUMNS.includes(c.key));
  const shown = shownColumns(session.preferences?.portfolio, all);
  const has = (key) => shown.some((c) => c.key === key);
  // Rent and equity are in the totals at the top. The rest load only when a column shows them.
  const tenancies = useLoad(() => api.get('/api/tenancies', { limit: 5000 }), 'portfolio-rents');
  // Profit is income less running costs from the books. Equity is the latest value less what is owed (F-476, F-477).
  const wantProfit = view === 'list' && (has('profit_month') || has('received'));
  const month = todayIso().slice(0, 7);
  const books = useLoad(() => (wantProfit ? api.get('/api/reports/books', { ...filter, from: `${month}-01`, to: todayIso() }) : Promise.resolve(null)), JSON.stringify(['portfolio-profit', wantProfit, filter, month]));
  const received = new Map((books.data?.properties || []).map(r => [r.property_id, r.rent]));
  const profits = new Map((books.data?.properties || []).map((r) => [r.property_id, r.net]));
  const worth = useLoad(() => api.get('/api/reports/net-worth', filter), JSON.stringify(['portfolio-equity', filter]));
  const equities = new Map((worth.data?.entities || []).flatMap((e) => e.properties).map((r) => [r.property_id ?? r.id, r.equity]));
  const wantReturns = view === 'list' && RETURN_COLUMNS.some(has);
  const performance = useLoad(() => (wantReturns ? api.get('/api/reports/performance', filter) : Promise.resolve(null)), JSON.stringify(['portfolio-returns', wantReturns, filter]));
  const returns = new Map((performance.data?.properties || []).map((r) => [r.property_id, r]));
  // Weakest first, as in Finance › Reports, once the returns are in.
  const place = new Map((performance.data?.properties || []).map((r, i) => [r.property_id, i]));
  const natural = (rows) => (place.size ? [...rows].sort((a, b) => (place.get(a.id) ?? 1e6) - (place.get(b.id) ?? 1e6)) : rows);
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
    return { count: mine.size, let: tenanted.length, rent: tenanted.reduce((t, id) => t + rent[id], 0), value: sum('value'), debt: sum('debt'), equity: sum('equity'), unvalued: mine.size - worths.filter((r) => r.value != null && r.debtKnown !== false).length };
  }, [list.data, worth.data, tenancies.data]);
  const writable = session.entities.filter((e) => session.canWrite(e.id));
  useNewLink('property', () => writable.length > 0 && setAdding(true));
  const statusOptions = ['owned', 'refurb', 'let', 'void', 'for_sale', 'sold'].map((value) => ({ value, label: stored(value) }));
  const strategyOptions = [{ value: '', label: 'Not set' }, ...STRATEGIES];
  const saveInline = async (p, patch) => {
    await api.patch(`/api/properties/${p.id}`, patch);
    list.reload();
    toastSaved('Property updated');
  };
  const agency = (p) => p.letting_agent_id && agents[p.letting_agent_id];
  const said = { ownerOf: (id) => ownerName(session, id), rents, agents, received, profits, equities, returns };
  // What a column holds, for the sums along the bottom. A figure that isn't known is left out, never counted as nought.
  const rateOf = (field) => (p) => returns.get(p.id)?.now?.[field] ?? null;
  const held = {
    rent: (p) => rents[p.id] ?? null, received: (p) => received.get(p.id) ?? null, profit_month: (p) => profits.get(p.id) ?? null, equity: (p) => equities.get(p.id) ?? null, purchase_price: (p) => (p.purchase_price == null ? null : Number(p.purchase_price)),
    net_yield: rateOf('netYield'), cash_on_cash: rateOf('cashOnCash'), return_on_equity: rateOf('returnOnEquity'), total_return: rateOf('totalReturn'),
    verdict: (p) => returns.get(p.id)?.verdict?.label, letting_agent_id: agency, purchased_year: (p) => (p.acquired_on ? String(p.acquired_on).slice(0, 4) : null),
  };
  const inline = (p, field, options, display) => (
    <InlineCell field={field} type="select" label={`${p.name} ${field}`} value={p[field] || (field === 'status' ? 'owned' : '')} display={display} options={options}
      canEdit={session.canWrite(p.entity_id)} onSave={(patch) => saveInline(p, patch)} />
  );
  const strategyName = (p) => STRATEGIES.find((s) => s.value === p.strategy)?.label ?? '—';
  const statusTag = (p) => <Tag tone={STATUS_TONE[p.status || 'owned']}>{String(p.status || 'owned').replace('_', ' ')}</Tag>;
  const render = {
    status: (p) => inline(p, 'status', statusOptions, statusTag(p)),
    strategy: (p) => inline(p, 'strategy', strategyOptions, strategyName(p)),
  };
  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));
  const propertyFilterFields = useMemo(() => [
    { key: 'name', label: 'Property', type: 'text' },
    { key: 'postcode', label: 'Postcode', type: 'text' },
    { key: 'status', label: 'Status', type: 'select', get: (p) => p.status || 'owned', options: statusOptions },
    { key: 'strategy', label: 'Strategy', type: 'select', options: STRATEGIES },
    { key: 'nation', label: 'Nation', type: 'select', options: NATIONS },
    { key: 'tenure', label: 'Tenure', type: 'select', options: [{ value: 'freehold', label: 'Freehold' }, { value: 'leasehold', label: 'Leasehold' }, { value: 'share_of_freehold', label: 'Share of freehold' }] },
    { key: 'rent', label: 'Rent', type: 'number', get: (p) => rents[p.id] ?? null },
    { key: 'equity', label: 'Equity', type: 'number', get: (p) => equities.get(p.id) ?? null },
  ], [statusOptions, rents, equities]);
  const keep = (p) => (!status || (p.status || 'owned') === status) && (!owner || (p.entity_id || 'unassigned') === owner)
    && [p.name, p.address, p.postcode].join(' ').toLowerCase().includes(search.trim().toLowerCase());
  const sortValue = sort.key && (held[sort.key] || (sort.key.startsWith('custom.') ? (p) => p.custom?.[sort.key.slice(7)] : sort.key === 'entity_id' ? (p) => session.entityById[p.entity_id]?.name : (p) => p[sort.key]));
  // Blanks go last, whichever way round.
  const ordered = (rows) => (sortValue ? [...rows].sort((a, b) => {
    const [x, y] = [sortValue(a) ?? '', sortValue(b) ?? ''];
    if (x === '' || y === '') return (x === '') - (y === '');
    return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en-GB', { numeric: true })) * (sort.dir === 'desc' ? -1 : 1);
  }) : natural(rows));
  const filteredRows = evaluateFilterRules((list.data || []).filter(keep), ruleFilter, propertyFilterFields);
  const effectiveGroup = view === 'list' ? (groupByKey === 'owner' && session.entity ? '' : groupByKey) : '';
  const listGroups = useMemo(() => {
    if (!effectiveGroup) return null;
    if (effectiveGroup === 'owner') {
      return groups.map((g) => ({
        id: g.id,
        rows: ordered(evaluateFilterRules(g.properties.filter(keep), ruleFilter, propertyFilterFields)),
        head: <>
          {g.entity && <EntityDot entity={g.entity} className="h-2.5 w-2.5 shrink-0" />}
          <span className="truncate text-xs font-semibold text-ink">{g.name}</span>
          <span className="shrink-0 text-xs font-normal tabular-nums text-muted">{g.properties.length} propert{g.properties.length === 1 ? 'y' : 'ies'}</span>
        </>,
      }));
    }
    const labelFor = (val) => {
      if (effectiveGroup === 'status') return stored(val);
      if (effectiveGroup === 'strategy') return STRATEGIES.find((s) => s.value === val)?.label || val;
      if (effectiveGroup === 'nation') return NATIONS.find((n) => n.value === val)?.label || val;
      return String(val);
    };
    return groupListRows(ordered(filteredRows), effectiveGroup, { labelFor, emptyLabel: 'Unset' }).map((g) => ({
      id: g.id,
      rows: g.rows,
      head: <><span className="truncate text-xs font-semibold text-ink">{g.label}</span><span className="shrink-0 text-xs font-normal tabular-nums text-muted">{g.rows.length}</span></>,
    }));
  }, [effectiveGroup, groups, filteredRows, ruleFilter, propertyFilterFields]);
  const savePropertyView = async () => {
    const name = await promptDialog({ title: 'Save this view', label: 'View name', value: activeViewName, confirmLabel: 'Save view' });
    if (!name) return;
    await propertySavedViews.save(name, { view, sort, status, owner, ruleFilter, groupBy: groupByKey });
    setActiveViewName(name);
  };
  const applyPropertyView = (v) => {
    const cfg = v.config || {};
    if (cfg.view) setView(cfg.view);
    if (cfg.sort) setSort(cfg.sort);
    setStatus(cfg.status || '');
    setOwner(cfg.owner || '');
    setRuleFilter(cfg.ruleFilter || EMPTY_RULE_FILTER);
    setGroupByKey(cfg.groupBy ?? 'owner');
    setActiveViewName(v.name);
  };
  const makeColumns = (omitEntity = false) => [
    ...(session.isOwner ? [{ key: 'tick', label: '', className: 'hidden w-10 sm:table-cell', render: (p) => <span onClick={(e) => e.stopPropagation()}><RowTick ticked={ticked} id={p.id} name={p.name} /></span> }] : []),
    { key: 'name', label: 'Property', sortable: true, className: 'min-w-[200px]', render: (p) => (
      <div className="flex min-w-0 items-center gap-2.5">
        <PropertyPhoto property={p} className="h-9 w-12 shrink-0" />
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
        sortable: true,
        align: FORMAT[c.key] ? 'right' : undefined,
        format: FORMAT[c.key],
        total: ['rent', 'received', 'equity', 'profit_month'].includes(c.key) ? 'sum' : undefined,
        value: held[c.key] || (c.def ? (p) => p.custom?.[c.def.key] : undefined),
        render: c.def ? (p) => formatCustom(c.def, p.custom?.[c.def.key]) : render[c.key] || cell(c.key, said),
      })),
    { key: 'edit', label: '', className: 'w-20', align: 'right', render: (p) => <span className="inline-flex items-center gap-0.5">
      <IconButton icon="eye" label={`Quick peek ${p.name}`} onClick={(e) => { e.stopPropagation(); setPeekId(p.id); }} />
      <PropertyEdit property={p} onSaved={list.reload} />
    </span> },
  ];
  const phoneRow = (p) => ({
    lead: <PropertyPhoto property={p} className="h-9 w-12 shrink-0" />, title: p.name,
    sub: [String(p.status || 'owned').replace('_', ' '), p.postcode].filter(Boolean).join(' · ').replace(/^./, (x) => x.toUpperCase()),
    right: rents[p.id] ? <>{money(rents[p.id])}<span className="block text-2xs text-muted">a month</span></> : null,
  });
  const emptyState = <div className="p-3 sm:p-4"><SectionEmpty title="No properties yet" body={session.entities.length ? 'Add your first property, or switch to Household to see all of them.' : <>Create an owning entity first (<a className="underline" href="#/owners">Portfolio › Owners</a>), then add properties to it.</>} /></div>;
  return (
    <>
    <PageHeader title="Properties"
      main={writable.length > 0 && { label: 'New property', onClick: () => setAdding(true) }} />
    <ListFrame>
      {totals.count > 0 && tenancies.data && worth.data && (
        <FigureRow strip label="Portfolio in figures" className="list-top">
          <Stat label="Rent a month" value={money(totals.rent)} hint={totals.let === totals.count ? 'All let' : `${totals.let} of ${totals.count} let`} />
          <Stat label="Value" value={money(totals.value)} hint={totals.unvalued ? `${totals.unvalued} incomplete` : 'Latest valuations'} />
          <Stat label="Equity" value={totals.unvalued ? 'Unknown' : money(totals.equity)} tone={totals.equity < 0 ? 'danger' : 'neutral'} hint={`After ${money(totals.debt)} of borrowing`} />
          <Stat label="Loan to value" value={!totals.unvalued && totals.value > 0 ? `${Math.round((totals.debt / totals.value) * 100)}%` : '—'} tone={!totals.unvalued && totals.value > 0 && totals.debt / totals.value > 0.75 ? 'warning' : 'neutral'} hint="75% is the usual limit" />
        </FigureRow>
      )}
      <ListBar onSave={savePropertyView} onDelete={activeViewName && propertySavedViews.views.some((v) => v.name === activeViewName) && (() => { propertySavedViews.remove(activeViewName); setActiveViewName(''); })}
        view={{ title: 'Show properties as', label: activeViewName || (view === 'map' ? 'Map' : 'List'), icon: view === 'map' ? 'map' : 'table', items: [
        { label: 'List', icon: 'table', selected: !activeViewName && view === 'list', onClick: () => { setActiveViewName(''); setView('list'); } },
        { label: 'Map', icon: 'map', selected: !activeViewName && view === 'map', onClick: () => { setActiveViewName(''); setView('map'); } },
        ...(propertySavedViews.views.length ? ['divider', ...propertySavedViews.views.map((v) => ({ label: v.name, icon: 'eye', selected: activeViewName === v.name, onClick: () => applyPropertyView(v) }))] : []),
      ] }}
        settings={[view === 'list' && { label: 'Edit columns', onClick: () => setEditingColumns(true) }]}
        sort={view === 'list' && { label: 'Sort properties', value: sort.key, dir: sort.dir, options: [{ value: '', label: place.size ? 'Weakest first' : 'Name' }, ...makeColumns().filter((c) => c.label && !(c.key === 'name' && !place.size)).map((c) => ({ value: c.key, label: c.label }))], onChange: (key) => setSort((s) => ({ ...s, key })), onDir: sort.key ? (dir) => setSort((s) => ({ ...s, dir })) : undefined }}
        groupBy={view === 'list' && {
          label: 'Group properties by',
          value: groupByKey,
          onChange: setGroupByKey,
          options: [
            { value: '', label: 'None' },
            { value: 'owner', label: 'Owner' },
            { value: 'status', label: 'Status' },
            { value: 'strategy', label: 'Strategy' },
            { value: 'nation', label: 'Nation' },
          ],
        }}
        filters={[
          { key: 'status', label: 'Status', value: status, onChange: setStatus, options: [{ value: '', label: 'Every status' }, ...statusOptions] },
          !session.entity && groups.length > 1 && { key: 'owner', label: 'Owner', value: owner, onChange: setOwner, options: [{ value: '', label: 'Every owner' }, ...groups.map((g) => ({ value: g.id, label: g.name }))] },
        ]}
        ruleFilter={{ fields: propertyFilterFields, value: ruleFilter, onChange: setRuleFilter }}
        search={{ label: 'Search properties', value: search, onChange: setSearch }}
        onClear={() => { setSearch(''); setStatus(''); setOwner(''); setRuleFilter(EMPTY_RULE_FILTER); }}
        facts={`${list.data?.length ?? 0} ${session.entity ? `in ${session.entity.name}` : 'across all owners'}`} />
      <div className="px-3 empty:hidden sm:px-5"><ErrorNotice error={list.error} onRetry={list.reload} /><ErrorNotice error={books.error || worth.error || performance.error} /></div>
      {list.loading ? <div className="p-3 sm:p-5"><SkeletonTable rows={6} cols={5} /></div> : view === 'map' && list.data?.length ? (
        <Suspense fallback={<Loading />}><PropertyMap rows={mapRows.filter((r) => evaluateFilterRules([r.deal], ruleFilter, propertyFilterFields).length && keep(r.deal))} /></Suspense>
      ) : (
        <>
        <ListTable name="portfolio" label="Properties" phone={phoneRow}
          onRowClick={(p) => { rememberSequence('property', (list.data || []).map((x) => x.id)); navigate(`/property/${p.id}`); }}
          onPeek={(p) => setPeekId(p.id)}
          quickAdd={writable.length > 0 ? { label: 'New property', onClick: () => setAdding(true) } : undefined}
          columns={makeColumns(effectiveGroup === 'owner')}
          sort={sort.key ? sort : null} onSort={sortBy}
          empty={list.data?.length ? <p className="p-6 text-center text-sm text-muted">No properties match.</p> : emptyState}
          {...(listGroups ? { groups: listGroups } : { rows: ordered(filteredRows) })} />
        <BulkBar
          count={ticked.ids.length}
          label="Selected properties actions"
          onClear={ticked.clear}
          actions={[
            session.isOwner && { label: 'Enrol in a recipe', onClick: () => setEnrolling(true) },
            {
              label: 'Export CSV',
              icon: 'download',
              onClick: () => {
                const picked = (list.data || []).filter((p) => ticked.ids.includes(p.id));
                const head = ['Name', 'Postcode', 'Status', 'Strategy', 'Owner'];
                const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
                const lines = picked.map((p) => [p.name, p.postcode, p.status || 'owned', p.strategy || '', session.entityById[p.entity_id]?.name || ''].map(esc).join(','));
                const url = URL.createObjectURL(new Blob([[head.map(esc).join(','), ...lines].join('\n')], { type: 'text/csv' }));
                const a = document.createElement('a');
                a.href = url;
                a.download = `properties-${todayIso()}.csv`;
                a.click();
                URL.revokeObjectURL(url);
              },
            },
          ]}
        >
          <Picker
            aria-label="Set status for selected properties"
            className="w-auto min-w-[8.5rem]"
            value=""
            onChange={async (e) => {
              const nextStatus = e.target.value;
              if (!nextStatus) return;
              for (const pid of ticked.ids) {
                const prop = (list.data || []).find((x) => x.id === pid);
                if (prop && session.canWrite(prop.entity_id)) await api.patch(`/api/properties/${pid}`, { status: nextStatus });
              }
              ticked.clear();
              list.reload();
              toastSaved('Properties updated');
            }}
          >
            <option value="">Set status…</option>
            {statusOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Picker>
        </BulkBar>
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
    </ListFrame>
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
  const [q, setQ] = useState('');
  const [kind, setKind] = useState('');
  const at = todayIso();
  const ownership = useLoad(
    () => loadAll('entity-shares', { fields: 'summary', active_on: at }),
    JSON.stringify([at, session.entities.map(e => e.id)]),
  );
  const byEntity = useMemo(() => {
    const grouped = new Map();
    for (const share of ownership.data || []) {
      if (!grouped.has(share.entity_id)) grouped.set(share.entity_id, []);
      grouped.get(share.entity_id).push(share);
    }
    return grouped;
  }, [ownership.data]);
  const people = useLoad(() => api.get('/api/people', { sort: 'name' }), 'people');
  const personName = (id) => people.data?.find((p) => p.id === id)?.name ?? '…';
  const rows = session.entities
    .map(e => {
      const shares = byEntity.get(e.id) || [];
      return { ...e, ownership: ownership.data && { lookThrough: lookThrough(shares, at), problems: validateShares(shares, at) } };
    })
    .filter((e) => (!kind || e.kind === kind) && (!q.trim() || [e.name, e.company_number, kindLabel(e.kind)].join(' ').toLowerCase().includes(q.trim().toLowerCase())));
  const renderShares = (e) => {
    const o = e.ownership;
    if (!o) return <span className="text-muted">…</span>;
    return (
      <div className="space-y-1">
        {o.lookThrough?.map((s) => (
          <div key={s.person_id} className="flex items-center justify-between gap-3 text-sm">
            <span>{personName(s.person_id)}</span>
            <span className="font-medium tabular-nums">{sharePct(s.share)}</span>
          </div>
        ))}
        {o.lookThrough?.length === 0 && <span className="text-muted">No shares recorded yet.</span>}
        {o.problems?.length > 0 && <Tag tone="warning">{o.problems[0]}</Tag>}
        {o.incomeTaxSplit?.[0]?.basis === 'married_50_50' && (
          <div className="text-xs leading-snug text-muted">Income tax split 50/50 (married couple, no Form 17 recorded).</div>
        )}
      </div>
    );
  };
  const [addingPerson, setAddingPerson] = useState(false);
  const newPersonBtn = session.isOwner && <Button onClick={() => setAddingPerson(true)}>New person</Button>;
  return (
    <>
      <PageHeader
        title="Owners"
        actions={newPersonBtn}
        main={session.isOwner && { label: 'New entity', onClick: () => setAdding(true) }}
      />
      <ListFrame>
        <ListBar
          filters={[{ key: 'kind', label: 'Type', value: kind, off: '', options: [{ value: '', label: 'All types' }, ...ENTITY_KINDS], onChange: setKind }]}
          onClear={kind ? () => setKind('') : undefined}
          facts={`${rows.length} ${rows.length === 1 ? 'entity' : 'entities'}`}
        />
        <ErrorNotice error={ownership.error} />
        <ListTable
          name="entities"
          label="Owning entities"
          rows={rows}
          onRowClick={(e) => { rememberSequence('entity', rows.map((x) => x.id)); navigate(`/entity/${e.id}`); }}
          quickAdd={session.isOwner ? { label: 'New entity', onClick: () => setAdding(true) } : undefined}
          empty={<div className="px-3 py-6 sm:px-5"><SectionEmpty title="No owning entities yet" body="An entity is whatever holds title: a joint personal holding, a sole holding, or a limited company. Add one for each." /></div>}
          phone={(e) => ({
            lead: <EntityDot entity={e} className="h-3 w-3" />,
            title: e.name,
            sub: `${kindLabel(e.kind)}${e.company_number ? ` · ${e.company_number}` : ''}`,
            right: e.ownership?.lookThrough?.length ? `${e.ownership.lookThrough.length} owner${e.ownership.lookThrough.length === 1 ? '' : 's'}` : undefined,
          })}
          columns={[
            { key: 'name', label: 'Name', render: (e) => <span className="flex items-center gap-2 font-medium text-ink"><EntityDot entity={e} className="h-2.5 w-2.5" />{e.name}</span> },
            { key: 'kind', label: 'Type', render: (e) => kindLabel(e.kind) },
            { key: 'company_number', label: 'Company no.', render: (e) => e.company_number || <span className="text-muted">—</span> },
            { key: 'owners', label: 'Owners & shares', render: renderShares },
          ]}
        />
      </ListFrame>
      {adding && <EntityModal onClose={() => setAdding(false)} onSaved={async (e) => { await session.reload(); navigate(`/entity/${e.id}`); }} />}
      {addingPerson && <PersonModal person={null} onClose={() => setAddingPerson(false)} onSaved={() => { setAddingPerson(false); window.location.reload(); }} />}
    </>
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
  const [q, setQ] = useState('');
  const rows = (people.data || []).filter((p) => !q.trim() || [p.name, p.email, p.phone].join(' ').toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <ListFrame>
        <ListBar
          first={false}
          facts={`${rows.length} ${rows.length === 1 ? 'person' : 'people'}`}
        />
        <ErrorNotice error={people.error} />
        {people.loading ? <div className="p-4"><Loading /></div> : (
          <ListTable
            name="people"
            label="People"
            rows={rows}
            onRowClick={session.isOwner ? setEditing : undefined}
            quickAdd={session.isOwner ? { label: 'New person', onClick: () => setEditing({}) } : undefined}
            empty={<p className="p-4 text-sm text-muted">No people yet. Add yourself and anyone you own property with.</p>}
            phone={(p) => ({ title: p.name, sub: [p.email, p.phone].filter(Boolean).join(' · ') })}
            columns={[{ key: 'name', label: 'Name', render: (p) => <span className="font-medium text-ink">{p.name}</span> }, { key: 'email', label: 'Email' }, { key: 'phone', label: 'Phone' }]}
          />
        )}
      </ListFrame>
      {editing && <PersonModal person={editing.id ? editing : null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); people.reload(); }} />}
    </>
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
