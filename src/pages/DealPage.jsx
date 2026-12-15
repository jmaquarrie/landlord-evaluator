import { useMemo } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { gbpK, pct } from '../lib/format.js';
import { dealStages } from '../lib/defaults.js';
import { serverConfigured } from '../os/api.js';
import DealActions from './deal/DealActions.jsx';
import { AreaFlags } from '../os/pages/PlanningPage.jsx';
import { Button, EmptyState, Stat, Tabs, Tag, cx, scoreTone } from '../components/ui.jsx';
import SignalTags from '../components/SignalTags.jsx';
import { navigate } from '../router.js';
import { useDealEvidence } from '../lib/data/useDealEvidence.js';
import BrrTab from './deal/BrrTab.jsx';
import ValueAddTab from './deal/ValueAddTab.jsx';
import CashflowTab from './deal/CashflowTab.jsx';
import LongTermTab from './deal/LongTermTab.jsx';
import EvidenceTab from './deal/EvidenceTab.jsx';
import NotesTab from './deal/NotesTab.jsx';
import WhoBuysTab from './deal/WhoBuysTab.jsx';
import ViewingTab from './deal/ViewingTab.jsx';
import StrategyTab from './deal/StrategyTab.jsx';
import { DealArea } from '../os/pages/AreaPage.jsx';

const TABS = [
  { id: 'brr', label: 'BRR' },
  { id: 'strategy', label: 'Strategy (HMO / SA)' },
  { id: 'value-add', label: 'Value-add options' },
  { id: 'cashflow', label: 'Monthly cashflow' },
  { id: 'long-term', label: 'Long-term vs index fund' },
  { id: 'viewing', label: 'Viewing' },
  { id: 'evidence', label: 'Evidence' },
  { id: 'notes', label: 'Notes and offers' },
  { id: 'who-buys', label: 'Which entity buys' },
];

export default function DealPage({ id, tab = 'brr' }) {
  const store = useStore();
  const { deals, assumptions, buyBox, updateDeal, deleteDeal, settings } = store;
  const deal = deals.find((d) => d.id === id);
  const evidence = useDealEvidence(deal, updateDeal);
  const a = useMemo(() => (deal ? analyseDeal(deal, assumptions, buyBox) : null), [deal, assumptions, buyBox]);

  if (!deal) {
    return (
      <EmptyState
        title="Deal not found"
        body="It may have been deleted."
        action={
          <Button variant="primary" onClick={() => navigate('/deals')}>
            Back to deals
          </Button>
        }
      />
    );
  }

  const update = (patch) => updateDeal(deal.id, patch);
  const stages = dealStages(settings);
  const stageIndex = stages.indexOf(deal.stage);
  const props = { deal, a, update, evidence, assumptions, buyBox };
  const activeTab = TABS.some((t) => t.id === tab) ? tab : 'brr';

  const remove = () => {
    if (window.confirm(`Delete ${deal.address}? This can't be undone.`)) {
      deleteDeal(deal.id);
      navigate('/deals');
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <div>
        <a href="#/deals" className="text-sm text-muted hover:text-ink">
          ← Deals
        </a>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">{deal.address}</h1>
              {deal.sample && <Tag title="Example deal with made-up figures. Delete it whenever you like.">Sample</Tag>}
              {a.passes ? <Tag tone="success">Passes buy box</Tag> : <Tag tone="danger">Misses buy box</Tag>}
            </div>
            <p className="mt-1 text-sm text-muted">
              {deal.postcode} · {deal.beds} bed {deal.propertyType} · {deal.floorArea ? `${deal.floorArea}m² · ` : ''}EPC {deal.epc || '—'} · {deal.tenure}
              {deal.tenure === 'leasehold' && deal.leaseYears ? ` (${deal.leaseYears} yrs)` : ''} · asking {gbpK(deal.askingPrice)}
              {deal.listingUrl && (
                <>
                  {' · '}
                  <a href={deal.listingUrl} target="_blank" rel="noreferrer" className="text-teal hover:underline">
                    Listing
                  </a>
                </>
              )}
            </p>
            <div className="mt-2">
              <SignalTags deal={deal} />
            </div>
            {serverConfigured() && deal.postcode && (
              <div className="mt-2">
                <AreaFlags postcode={deal.postcode} />
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 no-print">
            <DealActions deal={deal} update={update} />
            <Button onClick={() => navigate(`/deal/${deal.id}/pack`)}>Offer pack</Button>
            <Button variant="danger" onClick={remove}>
              Delete
            </Button>
          </div>
        </div>
      </div>

      <ol className="no-scrollbar flex items-center gap-1 overflow-x-auto text-sm" aria-label="Deal stage">
        {stages.filter((s) => s !== 'Dropped').map((s, i) => (
          <li key={s} className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => update({ stage: s })}
              aria-current={deal.stage === s ? 'step' : undefined}
              className={cx(
                'shrink-0 whitespace-nowrap rounded-md border px-2.5 py-1 font-medium transition',
                deal.stage === s
                  ? 'border-ink bg-ink text-white'
                  : i < stageIndex && deal.stage !== 'Dropped'
                    ? 'border-line bg-white text-ink hover:border-ink/30'
                    : 'border-line bg-white/60 text-muted hover:border-ink/30 hover:text-ink',
              )}
            >
              {s}
            </button>
            {i < 5 && <span className="text-muted/50">›</span>}
          </li>
        ))}
        <li className="ml-2 shrink-0">
          <button
            type="button"
            onClick={() => update({ stage: deal.stage === 'Dropped' ? 'Lead' : 'Dropped' })}
            className={cx('shrink-0 whitespace-nowrap rounded-md border px-2.5 py-1 text-sm font-medium', deal.stage === 'Dropped' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-transparent text-muted hover:text-rose-700')}
          >
            {deal.stage === 'Dropped' ? 'Dropped · reopen' : 'Drop'}
          </button>
        </li>
      </ol>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
        <Stat
          dark
          label="Money left in"
          value={gbpK(a.brr.moneyLeftIn)}
          tone={a.brr.moneyLeftIn <= buyBox.maxLeftIn ? 'success' : 'danger'}
          hint={`Target ≤ ${gbpK(buyBox.maxLeftIn)}`}
        />
        <Stat label="Capital recycled" value={pct(a.brr.recycledPct, 0)} hint={`${gbpK(a.brr.released)} of ${gbpK(a.brr.cashIn)} back`} />
        <Stat label="Cashflow after refi" value={`${gbpK(a.monthly)}/mo`} tone={a.monthly >= buyBox.minCashflow ? 'success' : a.monthly >= 0 ? 'warning' : 'danger'} hint="After tax" />
        <Stat
          label="Max offer"
          value={a.maxOffer ? gbpK(a.maxOffer) : '—'}
          tone={a.maxOffer >= (deal.askingPrice || 0) ? 'success' : 'neutral'}
          hint={deal.askingPrice ? `${a.maxOffer >= deal.askingPrice ? 'At or above' : pct(1 - a.maxOffer / deal.askingPrice, 0) + ' below'} asking` : ''}
        />
        <Stat label="Deal score" value={a.score} tone={scoreTone(a.score)} hint={a.ceiling.status === 'unknown' ? 'ARV not checked yet' : `ARV ${a.ceiling.status === 'over' ? 'over' : a.ceiling.status === 'near' ? 'near' : 'within'} street ceiling`} />
      </div>

      <Tabs tabs={TABS} active={activeTab} onChange={(t) => navigate(`/deal/${deal.id}/${t}`)} />

      <div>
        {activeTab === 'brr' && <BrrTab {...props} />}
        {activeTab === 'value-add' && <ValueAddTab {...props} />}
        {activeTab === 'cashflow' && <CashflowTab {...props} />}
        {activeTab === 'long-term' && <LongTermTab {...props} />}
        {activeTab === 'evidence' && <><EvidenceTab {...props} /><div className="mt-5"><DealArea deal={deal} /></div></>}
        {activeTab === 'notes' && <NotesTab {...props} />}
        {activeTab === 'who-buys' && <WhoBuysTab {...props} />}
        {activeTab === 'viewing' && <ViewingTab {...props} />}
        {activeTab === 'strategy' && <StrategyTab {...props} />}
      </div>
    </div>
  );
}
