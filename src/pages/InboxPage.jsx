import { lazy, Suspense, useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { gbp, gbpK } from '../lib/format.js';
import { dealStages, inactiveFrom, isInactiveDeal } from '../lib/defaults.js';
import { Button, EmptyState, IconButton, Tag, cx } from '../components/ui.jsx';
import DealBoard, { stageTone } from '../components/DealBoard.jsx';
import { ScoreRing } from '../components/DealScore.jsx';
import ListBar, { ListFrame } from '../os/components/ListBar.jsx';
import ListTable from '../os/components/ListTable.jsx';
import SignalTags from '../components/SignalTags.jsx';
import AddDealModal from '../components/AddDealModal.jsx';
import RecordDrawer from '../os/components/RecordDrawer.jsx';
import { navigate, useNewLink } from '../router.js';
import { PageHeader } from '../os/components.jsx';
import { evaluateFilterRules, groupListRows } from '../lib/filterEngine.js';
import { EMPTY_RULE_FILTER } from '../os/components/FilterBuilder.jsx';
import { useSavedViews } from '../os/useSavedViews.js';
import { promptDialog } from '../os/ConfirmDialog.jsx';

const DealMap = lazy(() => import('../components/DealMap.jsx'));

const SORTS = [
  { value: 'score', label: 'Best score' },
  { value: 'left', label: 'Least money left in' },
  { value: 'cash', label: 'Highest cashflow' },
  { value: 'index', label: 'Biggest lead over index fund' },
  { value: 'new', label: 'Newest' },
];

function useFilter(key, initial, persist = false) {
  const name = persist ? 'nectaros:deals-layout' : 'nectaros:deals:' + key;
  const [value, setValue] = useState(() => {
    try {
      const saved = persist ? localStorage.getItem(name) : JSON.parse(sessionStorage.getItem(name));
      return typeof saved === typeof initial ? saved : initial;
    } catch { return initial; }
  });
  return [value, (next) => {
    setValue(next);
    try {
      if (persist) localStorage.setItem(name, next);
      else sessionStorage.setItem(name, JSON.stringify(next));
    } catch { /* Private browsing may limit storage. Keep the current view usable. */ }
  }];
}

export default function InboxPage() {
  const { deals, assumptions, buyBox, settings, server } = useStore();
  const [adding, setAdding] = useState(false);
  const [peekId, setPeekId] = useState(null);
  useNewLink('deal', () => setAdding(true));
  const [onlyPassing, setOnlyPassing] = useFilter('passing',false);
  const [stage, setStage] = useFilter('stage','active');
  const [sort, setSort] = useFilter('sort','score');
  const [layout, setLayout] = useFilter('layout', 'board', true);
  const [mapStage, setMapStage] = useFilter('map-stage', '');
  const [search, setSearch] = useState('');
  const [ruleFilter, setRuleFilter] = useState(EMPTY_RULE_FILTER);
  const [groupByKey, setGroupByKey] = useState('');
  const [activeViewName, setActiveViewName] = useState('');
  const dealSavedViews = useSavedViews('deals', { server: Boolean(server?.url) });
  const board = layout === 'board';
  const map = layout === 'map';

  const dealFilterFields = useMemo(() => [
    { key: 'address', label: 'Address', type: 'text', get: (r) => r.deal.address },
    { key: 'postcode', label: 'Postcode', type: 'text', get: (r) => r.deal.postcode },
    { key: 'stage', label: 'Stage', type: 'select', get: (r) => r.deal.stage, options: dealStages(settings).map((s) => ({ value: s, label: s })) },
    { key: 'askingPrice', label: 'Asking price', type: 'number', get: (r) => r.deal.askingPrice },
    { key: 'offerPrice', label: 'Offer price', type: 'number', get: (r) => r.deal.offerPrice },
    { key: 'score', label: 'Score', type: 'number', get: (r) => (r.a.needsAppraisal ? null : r.a.score) },
    { key: 'moneyLeftIn', label: 'Left in', type: 'number', get: (r) => (r.a.needsAppraisal ? null : r.a.brr.moneyLeftIn) },
    { key: 'monthly', label: 'Cashflow', type: 'number', get: (r) => (r.a.needsAppraisal ? null : r.a.monthly) },
  ], [settings]);

  const rows = useMemo(
    () => deals.map((d) => ({ deal: d, a: analyseDeal(d, assumptions, buyBox) })),
    [deals, assumptions, buyBox],
  );

  const visible = evaluateFilterRules(
    rows
      .filter((r) => board || map || (stage === 'active' ? !isInactiveDeal(r.deal, settings) : stage === 'inactive' ? isInactiveDeal(r.deal, settings) : stage === 'all' ? true : r.deal.stage === stage))
      .filter((r) => !onlyPassing || r.a.passes)
      .filter((r) => [r.deal.address, r.deal.postcode, r.deal.propertyType].join(' ').toLowerCase().includes(search.trim().toLowerCase())),
    ruleFilter,
    dealFilterFields,
  ).sort((x, y) => {
    if (sort !== 'new' && x.a.needsAppraisal !== y.a.needsAppraisal) return x.a.needsAppraisal ? 1 : -1;
    if (sort === 'left') return x.a.brr.moneyLeftIn - y.a.brr.moneyLeftIn;
    if (sort === 'cash') return y.a.monthly - x.a.monthly;
    if (sort === 'index') return y.a.vsIndex10 - x.a.vsIndex10;
    if (sort === 'new') return (y.deal.createdAt || '').localeCompare(x.deal.createdAt || '');
    return y.a.score - x.a.score;
  });

  const saveCurrentView = async () => {
    const name = await promptDialog({ title: 'Save this view', label: 'View name', value: activeViewName, confirmLabel: 'Save view' });
    if (!name) return;
    await dealSavedViews.save(name, { layout, stage, onlyPassing, sort, ruleFilter, groupBy: groupByKey });
    setActiveViewName(name);
  };
  const applySavedView = (v) => {
    const cfg = v.config || {};
    if (cfg.layout) setLayout(cfg.layout);
    if (cfg.stage) setStage(cfg.stage);
    if (typeof cfg.onlyPassing === 'boolean') setOnlyPassing(cfg.onlyPassing);
    if (cfg.sort) setSort(cfg.sort);
    setRuleFilter(cfg.ruleFilter || EMPTY_RULE_FILTER);
    setGroupByKey(cfg.groupBy || '');
    setActiveViewName(v.name);
  };
  const dealGroups = useMemo(() => {
    if (!groupByKey) return null;
    const getter = groupByKey === 'stage'
      ? (r) => r.deal.stage
      : groupByKey === 'propertyType'
        ? (r) => r.deal.propertyType
        : (r) => (r.deal.postcode ? String(r.deal.postcode).trim().split(/\s+/)[0] : '');
    return groupListRows(visible, getter, { emptyLabel: 'Unset' }).map((g) => ({
      id: g.id,
      rows: g.rows,
      head: <><span className="truncate text-xs font-semibold text-ink">{g.label}</span><span className="shrink-0 text-xs font-normal tabular-nums text-muted">{g.rows.length}</span></>,
    }));
  }, [groupByKey, visible]);

  const passing = rows.filter((r) => r.a.passes && !isInactiveDeal(r.deal, settings)).length;
  const activeCount = rows.filter((r) => !isInactiveDeal(r.deal, settings)).length;

  const LAYOUTS = [{ value: 'board', label: 'Board', icon: 'board' }, { value: 'map', label: 'Map', icon: 'map' }, { value: 'table', label: 'Table', icon: 'table' }];
  const now = LAYOUTS.find((l) => l.value === layout) || LAYOUTS[0];
  const figure = (read) => ({ a }) => (a.needsAppraisal ? null : read(a));
  // A deal with no figures says so once, under Max offer, instead of five blanks.
  const worked = (render) => (row) => (row.a.needsAppraisal ? <span className="text-muted">—</span> : render(row));
  const columns = [
    { key: 'deal', label: 'Property', className: 'min-w-[260px]', wrap: true, value: ({ deal }) => deal.address, render: ({ deal, a }) => (
      <>
        <a href={`#/deal/${deal.id}`} className="font-semibold text-ink hover:underline" onClick={(e) => e.stopPropagation()}>{deal.address}</a>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted">
          <span>{[deal.postcode, deal.beds != null && deal.beds + ' bed', deal.baths != null && deal.baths + ' bath', deal.propertyType].filter(Boolean).join(' · ')}</span>
          {deal.sample && <Tag>Sample</Tag>}
          {!a.needsAppraisal && !a.passes && <span className="font-medium text-rose-700">Misses: {a.checks.filter((c) => !c.pass).map((c) => c.label.toLowerCase()).join(', ')}</span>}
        </div>
        <div className="mt-1 empty:hidden"><SignalTags deal={deal} limit={4} /></div>
      </>
    ) },
    { key: 'stage', label: 'Stage', value: ({ deal }) => deal.stage, render: ({ deal }) => <Tag tone={stageTone(deal.stage)}>{deal.stage}</Tag> },
    { key: 'asking', label: 'Asking', align: 'right', format: 'money', total: 'sum', value: ({ deal }) => Number(deal.askingPrice) || null, render: ({ deal }) => gbpK(deal.askingPrice) },
    { key: 'max', label: 'Max offer', align: 'right', format: 'money', value: figure((a) => a.maxOffer || null), render: ({ deal, a }) => (a.needsAppraisal
      ? <a href={'#/deal/' + deal.id + '/brr'} className="font-medium text-ink underline decoration-edge underline-offset-2" onClick={(e) => e.stopPropagation()}>Needs appraisal · Add figures</a>
      : <span title="Highest price that keeps money left in within your buy box" className={cx('font-semibold', a.maxOffer != null && a.maxOffer < (deal.askingPrice || 0) * 0.85 ? 'text-rose-700' : 'text-ink')}>{a.maxOffer ? gbp(a.maxOffer) : '—'}</span>) },
    { key: 'left', label: 'Left in', align: 'right', format: 'money', value: figure((a) => a.brr.moneyLeftIn), render: worked(({ a }) => <span className={cx('font-semibold', a.brr.moneyLeftIn <= buyBox.maxLeftIn ? 'text-emerald-700' : 'text-rose-700')}>{gbpK(a.brr.moneyLeftIn)}</span>) },
    { key: 'cash', label: 'Cashflow', align: 'right', format: 'money', value: figure((a) => a.monthly), render: worked(({ a }) => <span className={a.monthly >= 0 ? 'text-ink' : 'text-rose-700'}>{gbpK(a.monthly)}/mo</span>) },
    { key: 'index', label: 'vs index, yr 10', icon: 'chart', align: 'right', format: 'money', value: figure((a) => a.vsIndex10), render: worked(({ a }) => <span title="Wealth after 10 years compared with putting the same cash in an index fund" className={a.vsIndex10 >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{a.vsIndex10 >= 0 ? '+' : ''}{gbpK(a.vsIndex10)}</span>) },
    { key: 'score', label: 'Score', align: 'right', value: figure((a) => a.score), total: 'average', render: ({ a }) => <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} /> },
    { key: 'peek', label: '', align: 'right', className: 'w-9', render: ({ deal }) => <IconButton icon="eye" label={`Quick peek ${deal.address}`} onClick={(e) => { e.stopPropagation(); setPeekId(deal.id); }} /> },
  ];

  return (
    <>
      <PageHeader title="Pipeline"
        menu={[
          { label: 'Save this view', icon: 'star', onClick: saveCurrentView },
          activeViewName && dealSavedViews.views.some((v) => v.name === activeViewName) && { label: 'Delete this view', danger: true, onClick: () => { dealSavedViews.remove(activeViewName); setActiveViewName(''); } },
        ]}
        info={<>Drag a card to change its stage. Use ⋯ on a column to rename, move or remove it. The <a className="underline" href="#/buy-box">buy box</a> decides which deals pass.</>}
        main={{ label: 'New deal', onClick: () => setAdding(true) }} />
      <ListFrame>
        <ListBar view={{ title: 'Layout', label: activeViewName || now.label, icon: now.icon, items: [
          ...LAYOUTS.map((l) => ({ label: l.label, icon: l.icon, selected: !activeViewName && l.value === layout, onClick: () => { setActiveViewName(''); setLayout(l.value); } })),
          ...(dealSavedViews.views.length ? ['divider', ...dealSavedViews.views.map((v) => ({ label: v.name, icon: 'eye', selected: activeViewName === v.name, onClick: () => applySavedView(v) }))] : []),
        ] }}
          settings={[{ label: 'Buy box', icon: 'settings', onClick: () => navigate('/buy-box') }]}
          sort={!map && { label: 'Sort deals', value: sort, options: SORTS, onChange: setSort }}
          groupBy={layout === 'table' && {
            label: 'Group deals by',
            value: groupByKey,
            onChange: setGroupByKey,
            options: [
              { value: '', label: 'None' },
              { value: 'stage', label: 'Stage' },
              { value: 'propertyType', label: 'Property type' },
              { value: 'postcodeArea', label: 'Postcode area' },
            ],
          }}
          filters={[
            { key: 'passing', label: 'Buy box', value: onlyPassing ? 'pass' : '', onChange: (v) => setOnlyPassing(v === 'pass'), options: [{ value: '', label: 'Every deal' }, { value: 'pass', label: `Only deals that pass (${passing})` }] },
            layout === 'table' && { key: 'stage', label: 'Stage', value: stage, off: 'active', onChange: setStage, options: [
              { value: 'active', label: 'Active' }, { value: 'inactive', label: `Inactive (${inactiveFrom(settings)} on, dropped)` }, { value: 'all', label: 'All deals' },
              ...dealStages(settings).map((s) => ({ value: s, label: s })),
            ] },
          ]}
          ruleFilter={{ fields: dealFilterFields, value: ruleFilter, onChange: setRuleFilter }}
          search={{ label: 'Search deals', value: search, onChange: setSearch }}
          onClear={() => { setSearch(''); setOnlyPassing(false); setStage('active'); setRuleFilter(EMPTY_RULE_FILTER); }}
          facts={`${activeCount} active`} />

        {map && (
          <div className="p-3 sm:p-5">
            <Suspense fallback={<p className="text-sm text-muted">Loading map…</p>}>
              <DealMap stage={mapStage} setStage={setMapStage} rows={visible} settings={settings} onlyPassing={onlyPassing} setOnlyPassing={setOnlyPassing} />
            </Suspense>
          </div>
        )}
        {board && <DealBoard rows={visible} />}
        {layout === 'table' && (visible.length === 0 ? (
          <div className="p-3 sm:p-5">
            <EmptyState title={deals.length ? 'No deals match these filters' : 'Add your first deal'}
              body={deals.length ? 'Take off the buy box filter or change the stage.' : 'Paste a listing and the app works out the BRR numbers, max offer and long-term return.'}
              action={!deals.length && <Button onClick={() => setAdding(true)}>New deal</Button>} />
          </div>
        ) : (
          <ListTable name="deals" label="Deals" columns={columns}
            {...(dealGroups ? { groups: dealGroups } : { rows: visible })}
            rowKey={({ deal }) => deal.id} onRowClick={({ deal }) => navigate(`/deal/${deal.id}`)}
            phone={({ deal, a }) => ({ lead: <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} />, title: deal.address, sub: [deal.stage, deal.postcode, a.needsAppraisal ? 'Needs appraisal' : `${gbpK(a.brr.moneyLeftIn)} left in`].filter(Boolean).join(' · '), right: gbpK(deal.askingPrice) })} />
        ))}
      </ListFrame>

      <AddDealModal open={adding} onClose={() => setAdding(false)} />
      <RecordDrawer
        type="deal"
        id={peekId}
        ids={visible.map((v) => v.deal.id)}
        onClose={() => setPeekId(null)}
        onPickId={setPeekId}
      />
    </>
  );
}
