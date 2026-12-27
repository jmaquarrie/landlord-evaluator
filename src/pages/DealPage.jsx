import SourceEmails from '../os/components/SourceEmails.jsx';
import { AttachmentsPanel } from '../os/components.jsx';
import RecordOwner from '../os/components/RecordOwner.jsx';
import RecordRecipe from '../os/components/RecordRecipe.jsx';
import { useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { dealReturns } from '../lib/finance/deal.js';
import { useTargetIrr } from '../os/useTargetIrr.js';
import { gbp, gbpK, pct } from '../lib/format.js';
import { SQ_FT, pricePerSqFt } from '../lib/floorArea.js';
import { dealStages } from '../lib/defaults.js';
import { api,serverConfigured } from '../os/api.js';
import { confirmDialog } from '../os/ConfirmDialog.jsx';
import { dropPatch, editDropReason } from '../os/dropDeal.js';
import { useSession } from '../os/session.jsx';
import ComposeEmail from '../os/components/ComposeEmail.jsx';
import RecordEmails from '../os/components/RecordEmails.jsx';
import RecordCalls from '../os/components/RecordCalls.jsx';
import DealActions from './deal/DealActions.jsx';
import { AreaFlags } from '../os/pages/PlanningPage.jsx';
import { Button, TextInput, EmptyState, Notice, Sections, Stat, Answer, LinePicture, Tabs, Tag, cx, BackLink, Heading, FigureRow, TextButton, Info } from '../components/ui.jsx';
import { DealScore } from '../components/DealScore.jsx';
import RentAnalysis from './deal/RentAnalysis.jsx';
import SignalTags from '../components/SignalTags.jsx';
import { navigate } from '../router.js';
import { showToast } from '../os/toast.js';
import { DEAL_TABS, findSection } from '../lib/pageSections.js';
import { useDealEvidence } from '../lib/data/useDealEvidence.js';
import BrrTab from './deal/BrrTab.jsx';
import ValueAddTab from './deal/ValueAddTab.jsx';
import CashflowTab from './deal/CashflowTab.jsx';
import LongTermTab from './deal/LongTermTab.jsx';
import EvidenceTab from './deal/EvidenceTab.jsx';
import NotesTab from './deal/NotesTab.jsx';
import NegotiateModal from './deal/NegotiateModal.jsx';
import WhoBuysTab from './deal/WhoBuysTab.jsx';
import ViewingTab from './deal/ViewingTab.jsx';
import StrategyTab from './deal/StrategyTab.jsx';
import { DealArea } from '../os/pages/AreaPage.jsx';
import FormModal, { Fields, More } from '../os/components/FormModal.jsx';


const AGENT_FIELDS={agent:'Agency',agentName:'Contact name',agentEmail:'Email',agentPhone:'Phone',agentAddress:'Branch address',agentWebsite:'Website'};
const savedAgent=deal=>{
  const d=Object.fromEntries(Object.keys(AGENT_FIELDS).filter(k=>deal[k]).map(k=>[k,deal[k]]));
  // Notes has one box for a phone or an email.
  const typed=String(deal.agentContact||'').match(/[\w.+-]+@[\w.-]+\.[a-z]+/i);
  return typed && !d.agentEmail ? {...d,agentEmail:typed[0]} : d;
};

/** Who is selling: found on the listing with AI, or typed in. `forEmail`: opened by Email agent with no address saved. */
function ListingContact({deal,forEmail,onSave,close}) {
  const [draft,setDraft]=useState(()=>savedAgent(deal));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const url=deal.listingUrl||deal.url;
  const noEmail=forEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(draft.agentEmail||'').trim());
  async function find(){
    setBusy(true);setError(null);
    try{
      const found=await api.post('/api/ai/listing-contact',{url});
      setDraft(current=>({...found,...current}));
    }catch(e){setError(e);}finally{setBusy(false);}
  }
  const box=key=><TextInput key={key} label={AGENT_FIELDS[key]} type={key==='agentEmail' ? 'email' : key==='agentPhone' ? 'tel' : 'text'} value={draft[key]||''} onChange={v=>setDraft({...draft,[key]:v})}/>;
  return <FormModal title="Listing contact" onClose={close} busy={busy} busyLabel="Checking…" error={error} needs={noEmail && 'the agent’s email address'}
    save={()=>onSave({...draft,...(draft.agentEmail && {agentEmail:draft.agentEmail.trim()})})} saveLabel={forEmail ? 'Save and write email' : 'Save'}>
    <Fields>{['agent','agentName','agentEmail','agentPhone'].map(box)}</Fields>
    {url && <div className="flex items-center gap-2"><Button size="sm" disabled={busy} onClick={find}>{busy?'Checking listing…':'Find with AI'}</Button><Info>Fills in what is missing from the listing. Check it before saving.</Info></div>}
    <More name="listing-contact" hint="Branch address, website" values={[draft.agentAddress,draft.agentWebsite]}>{['agentAddress','agentWebsite'].map(box)}</More>
  </FormModal>;
}

const MISSING = {
  purchasePrice: 'purchase price', rent: 'monthly rent', arv: 'value after works', refurbCost: 'refurb cost',
  monthsToRefi: 'months to refinance (under BRR › Deal inputs, or choose Keep mortgage)',
};

/** What the deal returns, measured as in Finance › Reports, against what you want from one. */
function DealReturns({ a }) {
  const target = useTargetIrr();
  const r = useMemo(() => dealReturns(a.inputs, a.A), [a.inputs, a.A]);
  return (
    <FigureRow label="Returns">
      <Stat label="Net yield" value={pct(r.netYield, 1)} hint={`After costs, on ${gbpK(r.cost)} all in`} info="Rent less running costs, before the mortgage, divided by the price, works and buying costs." />
      <Stat label="Cash on cash" value={r.allCashOut ? 'All cash out' : pct(r.cashOnCash, 1)} tone={r.yearly < 0 ? 'danger' : 'neutral'} hint={r.allCashOut ? `${gbp(r.yearly)} a year` : `${gbp(r.yearly)} a year on ${gbpK(r.leftIn)}`} info="A year’s cash after the mortgage and tax, divided by your money left in." />
      <Stat label={`${r.years}-year IRR`} value={r.irr == null ? '—' : pct(r.irr, 1)} tone={r.irr == null ? 'neutral' : r.irr >= target ? 'success' : 'warning'} hint={`Target ${pct(target, 0)}`} info="The yearly return on all your cash, counting when it goes in and comes back, then a sale. After tax." />
      <Stat label={`NPV at ${pct(r.need, 0)}`} value={gbp(r.npv)} tone={r.npv < 0 ? 'danger' : 'success'} hint={r.npv < 0 ? 'Less than an index fund' : 'More than an index fund'} info={`What the deal is worth to you today above putting the same cash in an index fund at ${pct(r.need, 0)} a year.`} />
    </FigureRow>
  );
}

/** What to do about this deal: the most to offer, or what it pays each month when the first mortgage is kept. */
function DealAnswer({ deal, a, buyBox, perSqFt, actions }) {
  if (a.needsAppraisal) {
    return (
      <Answer label="Before you offer" tone="warning" title="Finish the appraisal"
        body={<>Enter {a.missing.map((k) => MISSING[k]).join(', ')}. Check any missing listing details before making an offer.</>}
        actions={<Button href={`#/deal/${deal.id}/brr`}>Add the figures</Button>} />
    );
  }
  const { brr, monthly, maxOffer: most } = a;
  const asking = Number(deal.askingPrice) || 0;
  const price = a.inputs.purchasePrice;
  const target = buyBox.maxLeftIn;
  const monthlyTone = monthly >= buyBox.minCashflow ? 'success' : monthly >= 0 ? 'warning' : 'danger';
  const sqFt = <Stat label="Price per sq ft" value={perSqFt ? gbp(perSqFt) : '—'}
    hint={perSqFt ? `${Math.round(deal.floorArea * SQ_FT)} sq ft (${Number(deal.floorArea)} m²)`
      : <a className="text-brand underline" href={`#/deal/${deal.id}/notes`}>Add the floor area</a>} />;

  if (brr.directMortgage) {
    return (
      <Answer label="Left each month, after tax" tone={monthlyTone} figure={gbp(monthly)} unit="a month"
        title={monthly >= buyBox.minCashflow ? `Meets your target of ${gbp(buyBox.minCashflow)}` : monthly >= 0 ? `Under your target of ${gbp(buyBox.minCashflow)}` : 'It costs you money every month'}
        body={`Mortgage kept, no refinance. ${gbpK(brr.moneyLeftIn)} of your money stays in at ${gbp(price)}.`}
        actions={actions}
        figures={<>
          <Stat label="Money left in" value={gbpK(brr.moneyLeftIn)} hint="Mortgage kept, no refinance" />
          <Stat label="Equity after works" value={gbpK(brr.equityAfterRefi)} hint={`${gbpK(brr.refiLoan)} day-1 loan`} />
          <Stat label="Gross yield" value={pct(a.grossYield, 1)} tone={a.grossYield >= buyBox.minYield ? 'success' : 'warning'} hint={`Target ≥ ${pct(buyBox.minYield, 1)}`} />
          {sqFt}
        </>} />
    );
  }

  const against = asking || price;
  const name = asking ? 'the asking price' : 'your price';
  const under = against > 0 ? 1 - most / against : 0;
  const tone = !most ? 'danger' : under <= 0 ? 'success' : under <= 0.15 ? 'warning' : 'danger';
  const ends = [most, against].filter(Boolean);
  return (
    <Answer label="Most to offer" tone={tone} figure={most ? gbp(most) : 'No price works'}
      info={`The highest price that leaves no more than ${gbp(target)} of your money in after the refinance.`}
      title={!most ? 'Even a very low price leaves too much of your money in'
        : under <= 0 ? `${asking ? 'The asking price' : 'Your price'} works` : `${pct(under, 0)} under ${name}${under <= 0.15 ? ', so haggle' : ', a long way off'}`}
      body={`At ${gbp(price)} it leaves ${gbpK(brr.moneyLeftIn)} in. Your target is ${gbpK(target)} or less.`}
      picture={most > 0 && <LinePicture min={Math.min(...ends) * 0.7} max={Math.max(...ends) * 1.08} limit={most}
        says={`The most to offer is ${gbp(most)}. ${asking ? 'The asking price' : 'Your price'} is ${gbp(against)}.`}
        marks={[{ at: against, label: asking ? 'Asking' : 'Your price', value: gbp(against) }, { at: most, label: 'Most to offer', value: gbp(most), below: true }]} />}
      actions={actions}
      figures={<>
        <Stat label="Money left in" value={gbpK(brr.moneyLeftIn)} tone={brr.moneyLeftIn <= target ? 'success' : 'danger'} hint={`Target ≤ ${gbpK(target)}`} />
        <Stat label="Capital recycled" value={pct(brr.recycledPct, 0)} hint={`${gbpK(brr.released)} of ${gbpK(brr.cashIn)} back`} />
        <Stat label="Cashflow after refi" value={`${gbpK(monthly)}/mo`} tone={monthlyTone} hint="After tax" />
        {sqFt}
      </>} />
  );
}

// With no part named in the address the page opens at the top, not scrolled down to BRR.
export default function DealPage({ id, tab = 'numbers' }) {
  const store = useStore();
  const { deals, assumptions, buyBox, updateDeal, deleteDeal, settings, syncNow } = store;
  const session = useSession();
  const isOwner = serverConfigured() && session.status === 'ready' && session.isOwner;
  const [contact, setContact] = useState(null); // 'details', 'ask' (an address is needed first) or 'email'
  const [negotiating, setNegotiating] = useState(false);
  const deal = deals.find((d) => d.id === id);
  const evidence = useDealEvidence(deal, updateDeal);
  const a = useMemo(() => (deal ? analyseDeal(deal, assumptions, buyBox) : null), [deal, assumptions, buyBox]);

  if (!deal) {
    return (
      <EmptyState as="h1"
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
  const perSqFt = pricePerSqFt(deal);
  const props = { deal, a, update, evidence, assumptions, buyBox };
  const tabs = DEAL_TABS.filter((t) => !t.area || session.can(t.area));
  const { tab: activeTab, section } = findSection(tabs, tab);
  const emailAgent = !deal.sample && <Button size="sm" onClick={() => setContact(deal.agentEmail ? 'email' : 'ask')}>Email agent</Button>;
  const ownersOnly = (what) => <Notice>{serverConfigured() ? `Only account owners can see ${what}.` : `Connect to NectarOS to see ${what}.`}</Notice>;
  // Once the purchase has begun the price is the project's.
  const negotiate = !a.needsAppraisal && a.inputs.purchasePrice > 0 && !deal.projectId && !deal.propertyId ? () => setNegotiating(true) : null;
  const drop = async () => {
    const patch = await dropPatch(deal);
    if (patch) update(patch);
  };
  const moveTo = (stage) => {
    if (stage === deal.stage) return;
    const was = deal.stage;
    update({ stage });
    showToast(`Moved to ${stage}`, { tone: 'success', action: { label: 'Undo', onClick: () => updateDeal(deal.id, { stage: was }) } });
  };
  const editReason = async () => {
    const patch = await editDropReason(deal);
    if (patch) update(patch);
  };
  const parts = {
    brr: () => <BrrTab {...props} />,
    cashflow: () => <CashflowTab {...props} />,
    'long-term': () => <LongTermTab {...props} />,
    strategy: () => <StrategyTab {...props} />,
    'value-add': () => <ValueAddTab {...props} />,
    'who-buys': () => <WhoBuysTab {...props} />,
    viewing: () => <ViewingTab {...props} />,
    evidence: () => <div className="space-y-3 sm:space-y-4"><EvidenceTab {...props} /><RentAnalysis deal={deal} update={update} card /><DealArea deal={deal} /></div>,
    emails: () => (isOwner ? <RecordEmails key={deal.id} query={{ deal_id: deal.id }} empty="No emails about this property yet. Ones to and from the agent that name its address show here." actions={emailAgent} /> : ownersOnly('emails')),
    calls: () => (isOwner ? <RecordCalls key={deal.id} query={{ deal_id: deal.id }} empty="No calls about this property yet. Calls to or from the agent that mention its address show here." /> : ownersOnly('calls')),
    notes: () => <NotesTab {...props} negotiate={negotiate} />,
    files: () => (serverConfigured() ? <AttachmentsPanel recordType="deal" recordId={deal.id} canWrite title="Files" /> : <Notice>Connect to NectarOS to attach files.</Notice>),
  };

  const remove = async () => {
    if (!(await confirmDialog({
      title: `Delete ${deal.address}?`,
      message: 'You can’t undo this.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    deleteDeal(deal.id);
    navigate('/deals');
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      <div>
        <BackLink className="lg:hidden" href="#/deals">Deals</BackLink>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Heading as="h1" size="page">{deal.address}</Heading>

              {deal.sample && <Tag title="Example deal with made-up figures. Delete it whenever you like.">Sample</Tag>}
              {a.needsAppraisal ? <Tag tone="warning">Needs appraisal</Tag> : a.passes ? <Tag tone="success">Passes buy box</Tag> : <Tag tone="danger">Misses buy box</Tag>}
            </div>
            <p className="mt-0.5 text-sm text-muted">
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
            <SourceEmails type="deals" id={deal.id} className="mt-1.5" />
            {deal.research && <details className="mt-2 text-sm">
              <summary>From Opportunities · {deal.research.searches?.join(', ')}</summary>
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
          <div className="flex shrink-0 items-center gap-3 sm:flex-col sm:items-end">
            <div className="flex flex-wrap gap-2 no-print">
              {!deal.sample && <RecordOwner path="deals" id={deal.id} owner={deal.ownerId} onSaved={() => syncNow().catch(() => {})} />}
              <RecordRecipe type="deal" record={deal} last={!deal.projectId && !deal.propertyId && <Button variant="danger" onClick={remove}>Delete</Button>}>
              <DealActions deal={deal} needsAppraisal={a.needsAppraisal} />
              {negotiate && <Button onClick={negotiate}>Negotiate price</Button>}
              <Button disabled={a.needsAppraisal} onClick={() => navigate(`/deal/${deal.id}/pack`)}>Offer pack</Button>
              {serverConfigured() && session.can('work') && !deal.projectId && (
                <Button
                  onClick={async () => {
                    try {
                      const proj = await api.post('/api/projects', { name: `Purchase & refurb · ${deal.address}`, deal_id: deal.id, stage: 'planning' });
                      update({ projectId: proj.id });
                      navigate(`/project/${proj.id}`);
                    } catch { /* surfaced by API toast if needed */ }
                  }}
                >
                  Start project
                </Button>
              )}
              {serverConfigured() && <Button onClick={()=>setContact('details')}>Listing contact · Find with AI</Button>}
              {isOwner && session.can('email') && !deal.sample && <Button onClick={()=>setContact(deal.agentEmail ? 'email' : 'ask')}>Email agent</Button>}
              </RecordRecipe>
            </div>
            <DealScore score={a.score} parts={a.scoreParts} needsAppraisal={a.needsAppraisal} />
          </div>
        </div>
      </div>

      <ol className="no-scrollbar flex items-center gap-1 overflow-x-auto text-xs" aria-label="Deal stage">
        {stages.filter((s) => s !== 'Dropped').map((s, i) => (
          <li key={s} className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => moveTo(s)}
              aria-current={deal.stage === s ? 'step' : undefined}
              className={cx(
                'shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 font-medium transition',
                deal.stage === s
                  ? 'border-solid bg-solid text-white'
                  : i < stageIndex && deal.stage !== 'Dropped'
                    ? 'border-line bg-surface text-ink hover:border-ink/30'
                    : 'border-line bg-surface/60 text-muted hover:border-ink/30 hover:text-ink',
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
            onClick={() => (deal.stage === 'Dropped' ? update({ stage: 'Lead' }) : drop())}
            className={cx('shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 font-medium', deal.stage === 'Dropped' ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-transparent text-muted hover:text-rose-700')}
          >
            {deal.stage === 'Dropped' ? 'Dropped · reopen' : 'Drop'}
          </button>
        </li>
      </ol>
      {deal.stage === 'Dropped' && <p className="text-sm text-muted">
        {deal.dropReason ? <>Dropped because: <span className="text-ink">{deal.dropReason}</span> </> : 'No reason given for dropping this deal. '}
        <TextButton onClick={editReason}>{deal.dropReason ? 'Change' : 'Add a reason'}</TextButton>
      </p>}

      <DealAnswer deal={deal} a={a} buyBox={buyBox} perSqFt={perSqFt} actions={deal.stage !== 'Dropped' && <>
        <Button href={`#/deal/${deal.id}/notes`}>Log offer</Button>
        {isOwner && !deal.sample && <Button onClick={() => setContact(deal.agentEmail ? 'email' : 'ask')}>Email agent</Button>}
      </>} />
      {!a.needsAppraisal && <DealReturns a={a} />}

      <Tabs tabs={tabs} active={activeTab.id} onChange={(t) => navigate(`/deal/${deal.id}/${t}`)} />

      {negotiating && <NegotiateModal deal={deal} a={a} update={update} target={buyBox.maxLeftIn} close={() => setNegotiating(false)} />}
      {['details', 'ask'].includes(contact) && <ListingContact deal={deal} forEmail={contact === 'ask'} close={() => setContact(null)}
        onSave={(details) => { update(details); setContact(contact === 'ask' ? 'email' : null); }} />}
      {contact === 'email' && <ComposeEmail dealId={deal.id} name={deal.agentName || deal.agent || 'agent'} email={deal.agentEmail} beforeSend={() => syncNow()} close={() => setContact(null)}
        startSubject={[deal.address, deal.postcode].filter((x, i) => x && (!i || !String(deal.address).includes(x))).join(', ')}
        startBody={`Hello${deal.agentName ? ` ${deal.agentName.trim().split(/\s+/)[0]}` : ''},\n\n`} />}

      <Sections key={activeTab.id} name={`deal:${activeTab.id}`} sections={activeTab.sections} wanted={section}>{(part) => (
        a.needsAppraisal && ['cashflow','long-term','value-add','who-buys'].includes(part)
          ? <p className="text-sm text-muted">Complete the deal inputs to compare returns and buyers. <a className="text-brand underline" href={'#/deal/'+deal.id+'/brr'}>Add figures</a></p>
          : parts[part]()
      )}</Sections>
    </div>
  );
}
