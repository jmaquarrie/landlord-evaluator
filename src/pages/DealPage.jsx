import { AttachmentsPanel } from '../os/components.jsx';
import RecordRecipe from '../os/components/RecordRecipe.jsx';
import { useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { gbpK, pct } from '../lib/format.js';
import { dealStages } from '../lib/defaults.js';
import { api,serverConfigured } from '../os/api.js';
import { confirmDialog } from '../os/ConfirmDialog.jsx';
import DealActions from './deal/DealActions.jsx';
import { AreaFlags } from '../os/pages/PlanningPage.jsx';
import { Button, Modal, TextInput, EmptyState, Notice, Stat, Tabs, Tag, cx, scoreTone } from '../components/ui.jsx';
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
  { id: 'files', label:'Files' },
  { id: 'notes', label: 'Notes and offers' },
  { id: 'who-buys', label: 'Which entity buys' },
];

function AgentDetails({deal,update}) {
  const [draft,setDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const fields={agent:'Agency',agentName:'Contact name',agentEmail:'Email',agentPhone:'Phone',agentAddress:'Branch address',agentWebsite:'Website'};
  const url=deal.listingUrl||deal.url;
  async function find(){
    setBusy(true);setError('');
    try{
      const found=await api.post('/api/ai/listing-contact',{url});
      setDraft(current=>current && {...found,...current});
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <>
    <Button onClick={()=>{setError('');setDraft(Object.fromEntries(Object.keys(fields).filter(k=>deal[k]).map(k=>[k,deal[k]])));}}>Listing contact · Find with AI</Button>
    {draft && <Modal open title="Listing contact" onClose={()=>setDraft(null)} footer={<Button variant="primary" disabled={busy} onClick={()=>{update(draft);setDraft(null);}}>Save details</Button>}>
      <div className="space-y-3">
        {url ? <Button disabled={busy} onClick={find}>{busy?'Checking listing…':'Find missing details with AI'}</Button> : <p>Add a listing URL for AI lookup.</p>}
        <p className="text-xs text-muted">Check against the listing before saving. Recipes can use these fields as record tags.</p>
        {error && <p role="alert">{error}</p>}
        {Object.entries(fields).map(([key,label])=><TextInput key={key} label={label} value={draft[key]||''} onChange={v=>setDraft({...draft,[key]:v})}/>)}
      </div>
    </Modal>}
  </>;
}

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

  const remove = async () => {
    if (!(await confirmDialog({
      title: 'Delete deal',
      message: `Delete ${deal.address}? This can't be undone.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    deleteDeal(deal.id);
    navigate('/deals');
  };

  return (
    <div className="space-y-3">
      <div>
        <a href="#/deals" className="mb-1 inline-block text-sm text-muted hover:text-ink lg:hidden">
          ← Deals
        </a>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-lg font-bold leading-tight tracking-tight text-ink sm:text-xl">{deal.address}</h1>

              {deal.sample && <Tag title="Example deal with made-up figures. Delete it whenever you like.">Sample</Tag>}
              {a.needsAppraisal ? <Tag tone="warning">Needs appraisal</Tag> : a.passes ? <Tag tone="success">Passes buy box</Tag> : <Tag tone="danger">Misses buy box</Tag>}
            </div>
            <p className="mt-0.5 text-[13px] text-muted">
              {[deal.postcode, deal.beds != null && deal.beds+' bed', deal.baths != null && deal.baths+' bath',deal.propertyType,deal.floorArea && deal.floorArea+'m²','EPC '+(deal.epc||'—'),deal.tenure].filter(Boolean).join(' · ')}
              {deal.tenure === 'leasehold' && deal.leaseYears ? ` (${deal.leaseYears} yrs)` : ''} · asking {gbpK(deal.askingPrice)}
              {deal.listingUrl && (
                <>
                  {' · '}
                  <a href={deal.listingUrl} target="_blank" rel="noreferrer" className="text-brand hover:underline">
                    Listing
                  </a>
                </>
              )}
            </p>
            <div className="mt-1.5">
              <SignalTags deal={deal} />
            </div>
            {deal.research && <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-brand">From Opportunities · {deal.research.searches?.join(', ')}</summary>
              <blockquote className="my-2 border-l-2 border-brand pl-3 text-muted">“{deal.research.quote}”</blockquote>
              <div className="flex flex-wrap gap-4 text-brand underline">
                <a href={'#/deal-inbox/'+deal.research.id}>Original inbox listing</a>
                <a href={'#/deal/'+deal.id+'/notes'}>Check property details</a>
              </div>
            </details>}
            {serverConfigured() && deal.postcode && (
              <div className="mt-2">
                <AreaFlags postcode={deal.postcode} />
              </div>
            )}
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 no-print">
            <RecordRecipe type="deal" record={deal}>
            <DealActions deal={deal} needsAppraisal={a.needsAppraisal} />
            <Button disabled={a.needsAppraisal} onClick={() => navigate(`/deal/${deal.id}/pack`)}>Offer pack</Button>
            {!deal.projectId && !deal.propertyId && <Button variant="danger" onClick={remove}>Delete</Button>}
            {serverConfigured() && <AgentDetails deal={deal} update={update}/>}
            </RecordRecipe>
          </div>
        </div>
      </div>

      <ol className="no-scrollbar flex items-center gap-1 overflow-x-auto text-xs" aria-label="Deal stage">
        {stages.filter((s) => s !== 'Dropped').map((s, i) => (
          <li key={s} className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => update({ stage: s })}
              aria-current={deal.stage === s ? 'step' : undefined}
              className={cx(
                'shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 font-medium transition',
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
            className={cx('shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 font-medium', deal.stage === 'Dropped' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-transparent text-muted hover:text-rose-700')}
          >
            {deal.stage === 'Dropped' ? 'Dropped · reopen' : 'Drop'}
          </button>
        </li>
      </ol>

      {a.needsAppraisal?<Notice tone="warning">
        <a href={'#/deal/'+deal.id+'/brr'} className="font-semibold underline">Finish the appraisal</a> · Enter {a.missing.map(k=>({purchasePrice:'purchase price',rent:'monthly rent',arv:'value after works',refurbCost:'refurb cost',monthsToRefi:'months to refinance (under BRR › Deal inputs, or select direct mortgage)'})[k]).join(', ')}.
        {' '}Check any missing listing details before making an offer.
      </Notice>:<div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Stat
          dark
          label="Money left in"
          value={gbpK(a.brr.moneyLeftIn)}
          tone={a.brr.directMortgage ? 'neutral' : (a.brr.moneyLeftIn <= buyBox.maxLeftIn ? 'success' : 'danger')}
          hint={a.brr.directMortgage ? 'Day-1 mortgage (no refi)' : `Target ≤ ${gbpK(buyBox.maxLeftIn)}`}
        />
        {a.brr.directMortgage ? (
          <Stat
            label="Equity after works"
            value={gbpK(a.brr.equityAfterRefi)}
            hint={`${gbpK(a.brr.refiLoan)} day-1 loan`}
          />
        ) : (
          <Stat label="Capital recycled" value={pct(a.brr.recycledPct, 0)} hint={`${gbpK(a.brr.released)} of ${gbpK(a.brr.cashIn)} back`} />
        )}
        <Stat label={a.brr.directMortgage ? 'Monthly cashflow' : 'Cashflow after refi'} value={`${gbpK(a.monthly)}/mo`} tone={a.monthly >= buyBox.minCashflow ? 'success' : a.monthly >= 0 ? 'warning' : 'danger'} hint="After tax" />
        {a.brr.directMortgage ? (
          <Stat
            label="Gross yield"
            value={pct(a.grossYield, 1)}
            tone={a.grossYield >= buyBox.minYield ? 'success' : 'warning'}
            hint={`Target ≥ ${pct(buyBox.minYield, 1)}`}
          />
        ) : (
          <Stat
            label="Max offer"
            value={a.maxOffer ? gbpK(a.maxOffer) : '—'}
            tone={a.maxOffer >= (deal.askingPrice || 0) ? 'success' : 'neutral'}
            hint={deal.askingPrice ? `${a.maxOffer >= deal.askingPrice ? 'At or above' : pct(1 - a.maxOffer / deal.askingPrice, 0) + ' below'} asking` : ''}
          />
        )}
        <Stat label="Deal score" value={a.score} tone={scoreTone(a.score)} hint={a.ceiling.status === 'unknown' ? 'ARV not checked yet' : `ARV ${a.ceiling.status === 'over' ? 'over' : a.ceiling.status === 'near' ? 'near' : 'within'} street ceiling`} />
      </div>}

      <Tabs tabs={TABS} active={activeTab} onChange={(t) => navigate(`/deal/${deal.id}/${t}`)} />

      <div>
        {a.needsAppraisal && ['cashflow','long-term','value-add','who-buys'].includes(activeTab)
          ? <p className="text-sm text-muted">Complete the deal inputs to compare returns and buyers. <a className="text-brand underline" href={'#/deal/'+deal.id+'/brr'}>Add figures →</a></p>
          : <>
        {activeTab === 'brr' && <BrrTab {...props} />}
        {activeTab === 'value-add' && <ValueAddTab {...props} />}
        {activeTab === 'cashflow' && <CashflowTab {...props} />}
        {activeTab === 'long-term' && <LongTermTab {...props} />}
        {activeTab === 'evidence' && <><EvidenceTab {...props} /><div className="mt-5"><DealArea deal={deal} /></div></>}
        {activeTab === 'files' && (serverConfigured() ? <AttachmentsPanel recordType="deal" recordId={deal.id} canWrite title="Deal files" /> : <Notice>Connect to NectarOS to attach files.</Notice>)}
        {activeTab === 'notes' && <NotesTab {...props} />}
        {activeTab === 'who-buys' && <WhoBuysTab {...props} />}
        {activeTab === 'viewing' && <ViewingTab {...props} />}
        {activeTab === 'strategy' && <StrategyTab {...props} />}
        </>}
      </div>
    </div>
  );
}
