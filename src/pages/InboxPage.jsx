import { lazy, Suspense, useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { gbp, gbpK } from '../lib/format.js';
import { dealStages, inactiveFrom, isInactiveDeal } from '../lib/defaults.js';
import { Button, Card, Chip, EmptyState, IconButton, Segmented, Select, Tag, cx, DataTable } from '../components/ui.jsx';
import DealBoard from '../components/DealBoard.jsx';
import SignalTags from '../components/SignalTags.jsx';
import AddDealModal from '../components/AddDealModal.jsx';
import RecordDrawer from '../os/components/RecordDrawer.jsx';
import { navigate, useNewLink } from '../router.js';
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
  const { deals, assumptions, buyBox, settings } = useStore();
  const [adding, setAdding] = useState(false);
  const [peekId, setPeekId] = useState(null);
  useNewLink('deal', () => setAdding(true));
  const [onlyPassing, setOnlyPassing] = useFilter('passing',false);
  const [stage, setStage] = useFilter('stage','active');
  const [sort, setSort] = useFilter('sort','score');
  const [layout, setLayout] = useFilter('layout', 'board', true);
  const [mapStage, setMapStage] = useFilter('map-stage', '');
  const board = layout === 'board';
  const map = layout === 'map';

  const rows = useMemo(
    () => deals.map((d) => ({ deal: d, a: analyseDeal(d, assumptions, buyBox) })),
    [deals, assumptions, buyBox],
  );

  const visible = rows
    .filter((r) => board || map || (stage === 'active' ? !isInactiveDeal(r.deal, settings) : stage === 'inactive' ? isInactiveDeal(r.deal, settings) : stage === 'all' ? true : r.deal.stage === stage))
    .filter((r) => !onlyPassing || r.a.passes)
    .sort((x, y) => {
      if (sort !== 'new' && x.a.needsAppraisal !== y.a.needsAppraisal) return x.a.needsAppraisal ? 1 : -1;
      if (sort === 'left') return x.a.brr.moneyLeftIn - y.a.brr.moneyLeftIn;
      if (sort === 'cash') return y.a.monthly - x.a.monthly;
      if (sort === 'index') return y.a.vsIndex10 - x.a.vsIndex10;
      if (sort === 'new') return (y.deal.createdAt || '').localeCompare(x.deal.createdAt || '');
      return y.a.score - x.a.score;
    });

  const passing = rows.filter((r) => r.a.passes && !isInactiveDeal(r.deal, settings)).length;
  const activeCount = rows.filter((r) => !isInactiveDeal(r.deal, settings)).length;

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageHeader title="Pipeline"
        info={<>Drag a card to change its stage. Use ⋯ on a column to rename, move or remove it. The <a className="underline" href="#/buy-box">buy box</a> decides which deals pass.</>}
        actions={<>
          <span className="hidden text-xs text-muted tabular-nums sm:inline"><strong className="text-ink">{activeCount}</strong> active</span>
          <Chip active={onlyPassing} count={passing} onClick={() => setOnlyPassing(!onlyPassing)}>Pass buy box</Chip>
          <Segmented size="sm" label="Layout" value={layout} onChange={setLayout}
            options={[{ value: 'board', label: 'Board' }, { value: 'map', label: 'Map' }, { value: 'table', label: 'Table' }]} />
        </>}
        main={{ label: 'New deal', onClick: () => setAdding(true) }} />

      {map && (
        <Suspense fallback={<p className="text-sm text-muted">Loading map…</p>}>
          <DealMap stage={mapStage} setStage={setMapStage} rows={visible} settings={settings} onlyPassing={onlyPassing} setOnlyPassing={setOnlyPassing} />
        </Suspense>
      )}

      {board && (
        <div className="space-y-1.5">
          <DealBoard rows={visible} />
        </div>
      )}

      {!board && !map && (
        <Card padded={false}>
          <div className="no-scrollbar flex flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-line px-2.5 py-2">
            <span className="shrink-0 whitespace-nowrap text-xs font-medium text-muted tabular-nums">
              {visible.length} {visible.length === 1 ? 'deal' : 'deals'} shown
            </span>
            <div className="flex min-w-0 flex-nowrap items-center gap-1.5">
              <Select
                aria-label="Filter stage"
                value={stage}
                onChange={setStage}
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'inactive', label: `Inactive (${inactiveFrom(settings)} on, dropped)` },
                  { value: 'all', label: 'All deals' },
                  ...dealStages(settings).map((s) => ({ value: s, label: s })),
                ]}
              />
              <Select aria-label="Sort deals" value={sort} onChange={setSort} options={SORTS} />
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="p-3">
              <EmptyState
                title={deals.length ? 'No deals match these filters' : 'Add your first deal'}
                body={deals.length ? 'Turn off "Only deals that pass" or change the stage filter.' : 'Paste a listing and the app works out the BRR numbers, max offer and long-term return.'}
                action={!deals.length && <Button onClick={() => setAdding(true)}>New deal</Button>}
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <DataTable className="min-w-[780px]">
                <thead>
                  <tr>
                    <th>Property and signals</th>
                    <th className="text-right">Asking</th>
                    <th className="text-right" title="Highest price that keeps money left in within your buy box">Max offer</th>
                    <th className="text-right">Left in</th>
                    <th className="text-right">Cashflow</th>
                    <th className="text-right" title="Wealth after 10 years compared with putting the same cash in an index fund">vs index, yr 10</th>
                    <th className="text-right">Score</th>
                    <th className="w-9"><span className="sr-only">Quick peek</span></th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(({ deal, a }) => (
                    <tr
                      key={deal.id}
                      onClick={() => navigate(`/deal/${deal.id}`)}
                      className="cursor-pointer align-top hover:bg-paper/60"
                    >
                      <td>
                        <a href={`#/deal/${deal.id}`} className="font-semibold text-ink hover:text-brand hover:underline" onClick={(e) => e.stopPropagation()}>
                          {deal.address}
                        </a>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-2xs text-muted">
                          <span>
                            {[deal.postcode, deal.beds != null && deal.beds + ' bed', deal.baths != null && deal.baths + ' bath', deal.propertyType, deal.stage].filter(Boolean).join(' · ')}
                          </span>
                          {deal.sample && <Tag>Sample</Tag>}
                          {!a.needsAppraisal && !a.passes && <span className="font-medium text-rose-700">Misses: {a.checks.filter((c) => !c.pass).map((c) => c.label.toLowerCase()).join(', ')}</span>}
                        </div>
                        <div className="mt-1">
                          <SignalTags deal={deal} limit={4} />
                        </div>
                      </td>
                      <td className="whitespace-nowrap text-right tabular-nums text-muted">{gbpK(deal.askingPrice)}</td>
                      {a.needsAppraisal ? (
                        <td colSpan={5} className="whitespace-nowrap px-2.5 py-2 text-right">
                          <a href={'#/deal/' + deal.id + '/brr'} className="font-medium text-ink underline decoration-edge underline-offset-2" onClick={(e) => e.stopPropagation()}>
                            Needs appraisal · Add figures
                          </a>
                        </td>
                      ) : (
                        <>
                          <td className={cx('whitespace-nowrap text-right font-semibold tabular-nums', a.maxOffer != null && a.maxOffer < (deal.askingPrice || 0) * 0.85 ? 'text-rose-700' : 'text-ink')}>
                            {a.maxOffer ? gbp(a.maxOffer) : '—'}
                          </td>
                          <td className={cx('whitespace-nowrap text-right font-semibold tabular-nums', a.brr.moneyLeftIn <= buyBox.maxLeftIn ? 'text-emerald-700' : 'text-rose-700')}>
                            {gbpK(a.brr.moneyLeftIn)}
                          </td>
                          <td className={cx('whitespace-nowrap text-right tabular-nums', a.monthly>= 0 ? 'text-ink' : 'text-rose-700')}>{gbpK(a.monthly)}/mo</td>
                          <td className={cx('whitespace-nowrap text-right tabular-nums', a.vsIndex10>= 0 ? 'text-emerald-700' : 'text-rose-700')}>
                            {a.vsIndex10 >= 0 ? '+' : ''}
                            {gbpK(a.vsIndex10)}
                          </td>
                          <td className="text-right">
                            <span
                              className={cx(
                                'ml-auto inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold tabular-nums ring-1 ring-inset',
                                a.score >= 70
                                  ? 'bg-emerald-100 text-emerald-800 ring-emerald-300 shadow-sm'
                                  : a.score >= 50
                                    ? 'bg-brand-soft text-brand ring-brand/20'
                                    : 'bg-rose-50 text-rose-700 ring-rose-200',
                              )}
                            >
                              {a.score}
                            </span>
                          </td>
                        </>
                      )}
                      <td className="text-right">
                        <IconButton
                          icon="eye"
                          label={`Quick peek ${deal.address}`}
                          onClick={(e) => { e.stopPropagation(); setPeekId(deal.id); }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
        </Card>
      )}

      <AddDealModal open={adding} onClose={() => setAdding(false)} />
      <RecordDrawer
        type="deal"
        id={peekId}
        ids={visible.map((v) => v.deal.id)}
        onClose={() => setPeekId(null)}
        onPickId={setPeekId}
      />
    </div>
  );
}
