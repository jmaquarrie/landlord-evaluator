import { lazy, Suspense, useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { gbp, gbpK } from '../lib/format.js';
import { dealStages, inactiveFrom, isInactiveDeal } from '../lib/defaults.js';
import { Button, EmptyState, IconButton, Picker, Tag, cx } from '../components/ui.jsx';
import DealBoard, { stageTone } from '../components/DealBoard.jsx';
import { ScoreRing } from '../components/DealScore.jsx';
import ListBar, { ListFrame } from '../os/components/ListBar.jsx';
import ListTable from '../os/components/ListTable.jsx';
import BulkBar from '../os/components/BulkBar.jsx';
import InlineCell from '../os/components/InlineCell.jsx';
import { toastSaved } from '../os/toast.js';
import SignalTags from '../components/SignalTags.jsx';
import AddDealModal from '../components/AddDealModal.jsx';
import RecordDrawer from '../os/components/RecordDrawer.jsx';
import { navigate, useNewLink } from '../router.js';
import { rememberSequence } from '../lib/recordSequence.js';
import { PageHeader } from '../os/components.jsx';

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
  const { deals, assumptions, buyBox, settings, updateDeal } = useStore();
  const [adding, setAdding] = useState(false);
  const [peekId, setPeekId] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  useNewLink('deal', () => setAdding(true));
  const [onlyPassing, setOnlyPassing] = useFilter('passing',false);
  const [stage, setStage] = useFilter('stage','active');
  const [sort, setSort] = useFilter('sort','score');
  const [layout, setLayout] = useFilter('layout', 'board', true);
  const [mapStage, setMapStage] = useFilter('map-stage', '');
  const [search, setSearch] = useState('');
  const board = layout === 'board';
  const map = layout === 'map';

  const rows = useMemo(
    () => deals.map((d) => ({ deal: d, a: analyseDeal(d, assumptions, buyBox) })),
    [deals, assumptions, buyBox],
  );

  const visible = rows
    .filter((r) => board || map || (stage === 'active' ? !isInactiveDeal(r.deal, settings) : stage === 'inactive' ? isInactiveDeal(r.deal, settings) : stage === 'all' ? true : r.deal.stage === stage))
    .filter((r) => !onlyPassing || r.a.passes)
    .filter((r) => [r.deal.address, r.deal.postcode, r.deal.propertyType].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((x, y) => {
      if (sort !== 'new' && x.a.needsAppraisal !== y.a.needsAppraisal) return x.a.needsAppraisal ? 1 : -1;
      if (sort === 'left') return x.a.brr.moneyLeftIn - y.a.brr.moneyLeftIn;
      if (sort === 'cash') return y.a.monthly - x.a.monthly;
      if (sort === 'index') return y.a.vsIndex10 - x.a.vsIndex10;
      if (sort === 'new') return (y.deal.createdAt || '').localeCompare(x.deal.createdAt || '');
      return y.a.score - x.a.score;
    });

  const stages = dealStages(settings);
  const stageOptions = stages.map((s) => ({ value: s, label: s }));
  const allSelected = visible.length > 0 && visible.every(({ deal }) => selected.has(deal.id));
  const toggleDeal = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const saveDealInline = (dealId, patch) => {
    updateDeal(dealId, patch);
    toastSaved('Deal updated');
  };
  const bulkMoveStage = (nextStage) => {
    if (!nextStage) return;
    for (const id of selected) updateDeal(id, { stage: nextStage });
    toastSaved(`Moved ${selected.size} deal${selected.size === 1 ? '' : 's'} to ${nextStage}`);
    setSelected(new Set());
  };
  const exportDealsCsv = () => {
    const picked = visible.filter(({ deal }) => selected.size === 0 || selected.has(deal.id));
    const head = ['Address', 'Postcode', 'Stage', 'Asking', 'Offer', 'Max offer', 'Left in', 'Cashflow', 'Score'];
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = picked.map(({ deal, a }) => [
      deal.address, deal.postcode, deal.stage, deal.askingPrice ?? '', deal.offerPrice ?? '',
      a.needsAppraisal ? '' : a.maxOffer ?? '', a.needsAppraisal ? '' : a.brr.moneyLeftIn ?? '',
      a.needsAppraisal ? '' : a.monthly ?? '', a.needsAppraisal ? '' : a.score ?? '',
    ].map(esc).join(','));
    const csv = [head.map(esc).join(','), ...lines].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `deals-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const passing = rows.filter((r) => r.a.passes && !isInactiveDeal(r.deal, settings)).length;
  const activeCount = rows.filter((r) => !isInactiveDeal(r.deal, settings)).length;

  const LAYOUTS = [{ value: 'board', label: 'Board', icon: 'board' }, { value: 'map', label: 'Map', icon: 'map' }, { value: 'table', label: 'Table', icon: 'table' }];
  const now = LAYOUTS.find((l) => l.value === layout) || LAYOUTS[0];
  const figure = (read) => ({ a }) => (a.needsAppraisal ? null : read(a));
  // A deal with no figures says so once, under Max offer, instead of five blanks.
  const worked = (render) => (row) => (row.a.needsAppraisal ? <span className="text-muted">—</span> : render(row));
  const columns = [
    { key: 'tick', label: '', className: 'w-8', head: (
      <input type="checkbox" aria-label="Select visible deals" checked={allSelected} className="h-4 w-4 accent-brand align-middle"
        onChange={() => setSelected(allSelected ? new Set() : new Set(visible.map(({ deal }) => deal.id)))} />
    ), render: ({ deal }) => (
      <input type="checkbox" aria-label={`Select ${deal.address}`} checked={selected.has(deal.id)} className="h-4 w-4 accent-brand align-middle"
        onClick={(e) => e.stopPropagation()} onChange={() => toggleDeal(deal.id)} />
    ) },
    { key: 'deal', label: 'Property', className: 'min-w-[260px] no-line', wrap: true, value: ({ deal }) => deal.address, render: ({ deal, a }) => (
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
    { key: 'stage', label: 'Stage', value: ({ deal }) => deal.stage, render: ({ deal }) => (
      <InlineCell field="stage" type="select" label={`${deal.address} stage`} value={deal.stage} options={stageOptions}
        display={<Tag tone={stageTone(deal.stage)}>{deal.stage}</Tag>} onSave={(patch) => saveDealInline(deal.id, patch)} />
    ) },
    { key: 'asking', label: 'Asking', align: 'right', format: 'money', total: 'sum', value: ({ deal }) => Number(deal.askingPrice) || null, render: ({ deal }) => (
      <InlineCell field="askingPrice" type="number" label={`${deal.address} asking price`} value={deal.askingPrice ?? ''}
        display={gbpK(deal.askingPrice)} onSave={(patch) => saveDealInline(deal.id, patch)} />
    ) },
    { key: 'offer', label: 'Offer', align: 'right', format: 'money', value: ({ deal }) => Number(deal.offerPrice) || null, render: ({ deal }) => (
      <InlineCell field="offerPrice" type="number" label={`${deal.address} offer price`} value={deal.offerPrice ?? ''}
        display={deal.offerPrice ? gbpK(deal.offerPrice) : '—'} onSave={(patch) => saveDealInline(deal.id, patch)} />
    ) },
    { key: 'max', label: 'Max offer', align: 'right', format: 'money', value: figure((a) => a.maxOffer || null), render: ({ deal, a }) => (a.needsAppraisal
      ? <a href={'#/deal/' + deal.id + '/brr'} className="font-medium text-ink underline decoration-edge underline-offset-2" onClick={(e) => e.stopPropagation()}>Needs appraisal · Add figures</a>
      : <span title="Highest price that keeps money left in within your buy box" className={cx('font-semibold', a.maxOffer != null && a.maxOffer < (deal.askingPrice || 0) * 0.85 ? 'text-rose-700' : 'text-ink')}>{a.maxOffer ? gbp(a.maxOffer) : '—'}</span>) },
    { key: 'left', label: 'Left in', align: 'right', format: 'money', value: figure((a) => a.brr.moneyLeftIn), render: worked(({ a }) => <span className={cx('font-semibold', a.brr.moneyLeftIn <= buyBox.maxLeftIn ? 'text-emerald-700' : 'text-rose-700')}>{gbpK(a.brr.moneyLeftIn)}</span>) },
    { key: 'cash', label: 'Cashflow', align: 'right', format: 'money', value: figure((a) => a.monthly), render: worked(({ a }) => <span className={a.monthly >= 0 ? 'text-ink' : 'text-rose-700'}>{gbpK(a.monthly)}/mo</span>) },
    { key: 'index', label: 'vs index, yr 10', icon: 'chart', align: 'right', format: 'money', value: figure((a) => a.vsIndex10), render: worked(({ a }) => <span title="Wealth after 10 years compared with putting the same cash in an index fund" className={a.vsIndex10 >= 0 ? 'text-emerald-700' : 'text-rose-700'}>{a.vsIndex10 >= 0 ? '+' : ''}{gbpK(a.vsIndex10)}</span>) },
    { key: 'score', label: 'Score', align: 'right', value: figure((a) => a.score), total: 'average', render: ({ a }) => <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} /> },
    { key: 'actions', label: '', align: 'right', className: 'w-9', render: ({ deal }) => <IconButton icon="eye" label={`Quick peek ${deal.address}`} onClick={(e) => { e.stopPropagation(); setPeekId(deal.id); }} /> },
  ];

  return (
    <>
      <PageHeader title="Pipeline"
        info={<>Drag a card to change its stage. Use ⋯ on a column to rename, move or remove it. The <a className="underline" href="#/buy-box">buy box</a> decides which deals pass.</>}
        main={{ label: 'New deal', onClick: () => setAdding(true) }} />
      <ListFrame>
        <ListBar view={{ title: 'Layout', label: now.label, icon: now.icon, items: LAYOUTS.map((l) => ({ label: l.label, icon: l.icon, selected: l.value === layout, onClick: () => setLayout(l.value) })) }}
          settings={[{ label: 'Buy box', icon: 'settings', onClick: () => navigate('/buy-box') }]}
          sort={!map && { label: 'Sort deals', value: sort, options: SORTS, onChange: setSort }}
          filters={[
            { key: 'passing', label: 'Buy box', value: onlyPassing ? 'pass' : '', onChange: (v) => setOnlyPassing(v === 'pass'), options: [{ value: '', label: 'Every deal' }, { value: 'pass', label: `Only deals that pass (${passing})` }] },
            layout === 'table' && { key: 'stage', label: 'Stage', value: stage, off: 'active', onChange: setStage, options: [
              { value: 'active', label: 'Active' }, { value: 'inactive', label: `Inactive (${inactiveFrom(settings)} on, dropped)` }, { value: 'all', label: 'All deals' },
              ...stages.map((s) => ({ value: s, label: s })),
            ] },
          ]}
          search={{ label: 'Search deals', value: search, onChange: setSearch }}
          onClear={() => { setSearch(''); setOnlyPassing(false); setStage('active'); }}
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
          <ListTable name="deals" label="Deals" columns={columns} rows={visible} rowKey={({ deal }) => deal.id}
            onRowClick={({ deal }) => { rememberSequence('deal', visible.map((v) => v.deal.id)); navigate(`/deal/${deal.id}`); }}
            onPeek={({ deal }) => setPeekId(deal.id)}
            quickAdd={{ label: 'New deal', onClick: () => setAdding(true) }}
            rowProps={({ deal }) => (selected.has(deal.id) ? { className: 'bg-brand-soft/40' } : undefined)}
            phone={({ deal, a }) => ({ lead: <ScoreRing score={a.score} needsAppraisal={a.needsAppraisal} />, title: deal.address, sub: [deal.stage, deal.postcode, a.needsAppraisal ? 'Needs appraisal' : `${gbpK(a.brr.moneyLeftIn)} left in`].filter(Boolean).join(' · '), right: gbpK(deal.askingPrice) })} />
        ))}
      </ListFrame>

      {layout === 'table' && (
        <BulkBar
          count={selected.size}
          label="Selected deals actions"
          onClear={() => setSelected(new Set())}
          actions={[
            { label: 'Export CSV', icon: 'download', onClick: exportDealsCsv },
          ]}
        >
          <Picker aria-label="Move selected deals to stage" value="" onChange={(e) => bulkMoveStage(e.target.value)} className="w-auto min-w-[9rem]">
            <option value="">Move stage…</option>
            {stages.map((s) => <option key={s} value={s}>{s}</option>)}
          </Picker>
        </BulkBar>
      )}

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
