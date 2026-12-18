import { lazy, Suspense, useMemo, useState } from 'react';
import { api, useLoad } from '../os/api.js';
import { useSession, entityFilter } from '../os/session.jsx';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { gbpK, pct } from '../lib/format.js';
import { dealStages, inactiveFrom, isInactiveDeal, milestoneStage } from '../lib/defaults.js';
import { Button, Card, EmptyState, Segmented, Select, Stat, Tag, Toggle, cx } from '../components/ui.jsx';
import DealBoard from '../components/DealBoard.jsx';
import SignalTags from '../components/SignalTags.jsx';
import AddDealModal from '../components/AddDealModal.jsx';
import { navigate } from '../router.js';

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
  const session = useSession();
  const connected = session.status === 'ready' && session.isOwner;
  const capital = useLoad(() => connected ? api.get('/api/reports/capital-plan', entityFilter(session)) : Promise.resolve(null),
    connected ? session.entityId : 'off');
  const [adding, setAdding] = useState(false);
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
  const live = rows.filter((r) => [milestoneStage(settings, 'accepted'), milestoneStage(settings, 'completion')].includes(r.deal.stage));
  const committed = live.reduce((s, r) => s + r.a.brr.cashIn, 0);
  const available = settings.cashPot - committed;
  const candidates = rows.filter((r) => r.a.passes && (!connected || (!r.deal.sample && !r.deal.projectId && !r.deal.propertyId && r.deal.stage !== 'Dropped')));
  const avgCashIn = candidates.length ? candidates.reduce((s, r) => s + r.a.brr.cashIn, 0) / candidates.length : 0;
  const avgRecycled = candidates.length ? candidates.reduce((s, r) => s + r.a.brr.recycledPct, 0) / candidates.length : 0;

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {rows.filter((r) => !isInactiveDeal(r.deal, settings)).length} active deals · {passing} pass your buy box
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented size="sm" label="Layout" value={layout} onChange={setLayout} options={[{ value: 'board', label: 'Board' }, { value: 'map', label: 'Map' }, { value: 'table', label: 'Table' }]} />
          <Button variant="primary" onClick={() => setAdding(true)}>
            + Add deal
          </Button>
        </div>
      </div>

      {map ? <Suspense fallback={<p className="text-sm">Loading map…</p>}>
        <DealMap stage={mapStage} setStage={setMapStage} rows={visible} settings={settings} onlyPassing={onlyPassing} setOnlyPassing={setOnlyPassing} />
      </Suspense> : <>
      <Card
        title="Your buy box"
        subtitle="Deals are checked against these rules."
        actions={
          <Button size="sm" onClick={() => navigate('/assumptions')}>
            Edit rules
          </Button>
        }
      >
        <div className="flex flex-wrap gap-1.5">
          <Tag>Asking ≤ {gbpK(buyBox.maxPrice)}</Tag>
          <Tag>Money left in ≤ {gbpK(buyBox.maxLeftIn)}</Tag>
          <Tag>Gross yield ≥ {pct(buyBox.minYield, 0)}</Tag>
          <Tag>Cashflow ≥ {gbpK(buyBox.minCashflow)}/mo</Tag>
          {buyBox.areas.length ? <Tag tone="accent">Areas: {buyBox.areas.join(', ')}</Tag> : <Tag tone="neutral">Any area</Tag>}
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {connected ? <>
          <Stat dark label="Available today"
            value={capital.data?.totals.availableToday == null ? capital.loading ? 'Loading…' : 'Unknown' : gbpK(capital.data.totals.availableToday)}
            hint={session.entity?.name || 'Across buyers, held separately'} />
          <Stat label="Project commitments" value={capital.data ? gbpK(capital.data.totals.committed) : '—'} hint="Included in available cash" />
        </> : <>
        <Stat dark label="Assumed cash pot" value={gbpK(available)} hint={committed ? `${gbpK(committed)} tied up in live deals` : 'Set on the Assumptions page'} />
        <Stat label="Estimated buying capacity" value={avgCashIn ? (Math.max(0, available) / avgCashIn).toFixed(1) : '—'} hint={avgCashIn ? `Avg ${gbpK(avgCashIn)} cash in per deal` : 'No deals pass yet'} />
        </>}
        <Stat label="Avg capital recycled" value={candidates.length ? pct(avgRecycled, 0) : '—'} hint="Across deals that pass" />
        <Stat label="Live deals" value={live.length} hint="Accepted or in refurb" />
      </div>

      {connected && <a className="block text-sm text-teal hover:underline" href="#/growth">Compare purchases and check cash by buyer →</a>}
      </>}
      {board && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Toggle checked={onlyPassing} onChange={setOnlyPassing} label="Only deals that pass" />
            <span className="text-xs text-muted">Drag a card to change its stage · ⋯ on a column to rename, move or remove it</span>
          </div>
          <DealBoard rows={visible} />
        </div>
      )}
      {!board && !map && <Card padded={false}>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-3 sm:px-4 py-3">
          <Toggle checked={onlyPassing} onChange={setOnlyPassing} label="Only deals that pass" />
          <div className="flex flex-wrap gap-2">
            <Select
              value={stage}
              onChange={setStage}
              options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: `Inactive (${inactiveFrom(settings)} on, dropped)` }, { value: 'all', label: 'All deals' }, ...dealStages(settings).map((s) => ({ value: s, label: s }))]}
            />
            <Select value={sort} onChange={setSort} options={SORTS} />
          </div>
        </div>

        {visible.length === 0 ? (
          <div className="p-3 sm:p-4">
            <EmptyState
              title={deals.length ? 'No deals match these filters' : 'Add your first deal'}
              body={deals.length ? 'Turn off "Only deals that pass" or change the stage filter.' : 'Paste a listing and the app works out the BRR numbers, max offer and long-term return.'}
              action={!deals.length && <Button variant="primary" onClick={() => setAdding(true)}>+ Add deal</Button>}
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-muted">
                  <th className="px-3 sm:px-4 py-2.5 font-medium">Property and signals</th>
                  <th className="px-3 py-2.5 text-right font-medium">Asking</th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Highest price that keeps money left in within your buy box">Max offer</th>
                  <th className="px-3 py-2.5 text-right font-medium">Left in</th>
                  <th className="px-3 py-2.5 text-right font-medium">Cashflow</th>
                  <th className="px-3 py-2.5 text-right font-medium" title="Wealth after 10 years compared with putting the same cash in an index fund">vs index, yr 10</th>
                  <th className="px-3 sm:px-4 py-2.5 text-right font-medium">Score</th>
                </tr>
              </thead>
              <tbody>
                {visible.map(({ deal, a }) => (
                  <tr
                    key={deal.id}
                    onClick={() => navigate(`/deal/${deal.id}`)}
                    className="cursor-pointer border-t border-line align-top transition hover:bg-paper"
                  >
                    <td className="px-3 sm:px-4 py-3">
                      <a href={`#/deal/${deal.id}`} className="font-medium text-ink hover:underline" onClick={(e) => e.stopPropagation()}>
                        {deal.address}
                      </a>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted">
                        <span>
                          {[deal.postcode, deal.beds != null && deal.beds + ' bed', deal.baths != null && deal.baths + ' bath', deal.propertyType, deal.stage].filter(Boolean).join(' · ')}
                        </span>
                        {deal.sample && <Tag>Sample</Tag>}
                        {!a.needsAppraisal && !a.passes && <span className="text-rose-600">Misses: {a.checks.filter((c) => !c.pass).map((c) => c.label.toLowerCase()).join(', ')}</span>}
                      </div>
                      <div className="mt-1.5">
                        <SignalTags deal={deal} limit={4} />
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted">{gbpK(deal.askingPrice)}</td>
                    {a.needsAppraisal ? (
                      <td colSpan={5} className="px-3 py-3 text-right">
                        <a href={'#/deal/' + deal.id + '/brr'} className="font-medium text-teal underline" onClick={(e) => e.stopPropagation()}>
                          Needs appraisal · Add figures →
                        </a>
                      </td>
                    ) : <>
                    <td className={cx('px-3 py-3 text-right font-semibold tabular-nums', a.maxOffer < (deal.askingPrice || 0) * 0.85 ? 'text-rose-700' : 'text-ink')}>
                      {a.maxOffer ? gbpK(a.maxOffer) : '—'}
                    </td>
                    <td className={cx('px-3 py-3 text-right font-semibold tabular-nums', a.brr.moneyLeftIn <= buyBox.maxLeftIn ? 'text-teal' : 'text-rose-700')}>
                      {gbpK(a.brr.moneyLeftIn)}
                    </td>
                    <td className={cx('px-3 py-3 text-right tabular-nums', a.monthly >= 0 ? 'text-ink' : 'text-rose-700')}>{gbpK(a.monthly)}/mo</td>
                    <td className={cx('px-3 py-3 text-right tabular-nums', a.vsIndex10 >= 0 ? 'text-teal' : 'text-rose-700')}>
                      {a.vsIndex10 >= 0 ? '+' : ''}
                      {gbpK(a.vsIndex10)}
                    </td>
                    <td className="px-3 sm:px-4 py-3 text-right">
                      <span className={cx('ml-auto flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold tabular-nums', a.score >= 70 ? 'bg-lime text-ink' : a.score >= 50 ? 'bg-teal-soft text-teal' : 'bg-paper text-muted')}>{a.score}</span>
                    </td>
                    </>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>}

      <AddDealModal open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
