import {startCall,newSms} from '../os/components/DirectCall.jsx';
import SourceEmails from '../os/components/SourceEmails.jsx';
import { AttachmentsPanel } from '../os/components.jsx';
import ShareLinksPanel from '../os/components/ShareLinksPanel.jsx';
import RecordSummary from '../os/components/RecordSummary.jsx';
import RecordActions from '../os/components/RecordActions.jsx';
import RecordPage, { Details } from '../os/components/RecordPage.jsx';
import RecordOwner from '../os/components/RecordOwner.jsx';
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { analyseDeal } from '../lib/analyse.js';
import { dealReturns } from '../lib/finance/deal.js';
import { useTargetIrr } from '../os/useTargetIrr.js';
import { gbp, gbpK, pct, stored } from '../lib/format.js';
import { SQ_FT, pricePerSqFt } from '../lib/floorArea.js';
import { dealStages } from '../lib/defaults.js';
import { api, serverConfigured, useLoad } from '../os/api.js';
import { confirmDialog } from '../os/ConfirmDialog.jsx';
import { dropPatch, editDropReason } from '../os/dropDeal.js';
import { useSession } from '../os/session.jsx';
import DealActions from './deal/DealActions.jsx';
import { AreaFlags } from '../os/pages/PlanningPage.jsx';
import { Button, FigureRow, TextInput, EmptyState, Glyph, Notice, Row, Sections, Stat, Answer, LinePicture, Tag, cx, Heading, TextButton, Info } from '../components/ui.jsx';
import { DealScore } from '../components/DealScore.jsx';
import SignalTags from '../components/SignalTags.jsx';
import { navigate } from '../router.js';
import { showToast } from '../os/toast.js';
import { showTool } from '../lib/workspaceFocus.js';
import { DEAL_TABS, findSection, tabsFor } from '../lib/pageSections.js';
import { useDealEvidence } from '../lib/data/useDealEvidence.js';
import FormModal, { Fields, More } from '../os/components/FormModal.jsx';
import { SkeletonCards } from '../os/components.jsx';

const AiCallModal=lazy(()=>import('../os/components/AiCallModal.jsx'));
const ComposeEmail = lazy(() => import('../os/components/ComposeEmail.jsx'));
const RecordEmails = lazy(() => import('../os/components/RecordEmails.jsx'));
const RecordCalls = lazy(() => import('../os/components/RecordCalls.jsx'));
const RentAnalysis = lazy(() => import('./deal/RentAnalysis.jsx'));
const BrrTab = lazy(() => import('./deal/BrrTab.jsx'));
const ValueAddTab = lazy(() => import('./deal/ValueAddTab.jsx'));
const CashflowTab = lazy(() => import('./deal/CashflowTab.jsx'));
const LongTermTab = lazy(() => import('./deal/LongTermTab.jsx'));
const EvidenceTab = lazy(() => import('./deal/EvidenceTab.jsx'));
const NotesTab = lazy(() => import('./deal/NotesTab.jsx'));
const NegotiateModal = lazy(() => import('./deal/NegotiateModal.jsx'));
const WhoBuysTab = lazy(() => import('./deal/WhoBuysTab.jsx'));
const ViewingTab = lazy(() => import('./deal/ViewingTab.jsx'));
const StrategyTab = lazy(() => import('./deal/StrategyTab.jsx'));
const DealArea = lazy(() => import('../os/pages/AreaPage.jsx').then((m) => ({ default: m.DealArea })));


const AGENT_FIELDS={agent:'Agency',agentName:'Contact name',agentEmail:'Email',agentPhone:'Phone',agentAddress:'Branch address',agentWebsite:'Website'};
const savedAgent=deal=>{
  const d=Object.fromEntries(Object.keys(AGENT_FIELDS).filter(k=>deal[k]).map(k=>[k,deal[k]]));
  // Notes has one box for a phone or an email.
  const typed=String(deal.agentContact||'').match(/[\w.+-]+@[\w.-]+\.[a-z]+/i);
  return typed && !d.agentEmail ? {...d,agentEmail:typed[0]} : d;
};

const phoneEnd=v=>String(v||'').replace(/\D/g,'').slice(-10);
/** The person in Contacts with the listing's email or phone, or null. */
async function contactFor({agentEmail,agentPhone}) {
  const mail=String(agentEmail||'').trim().toLowerCase(), phone=phoneEnd(agentPhone);
  for (const q of [mail,agentPhone].filter(Boolean)) {
    const found=(await api.get('/api/contacts',{q})).find(c=>(mail && String(c.email||'').toLowerCase()===mail) || (phone.length===10 && phoneEnd(c.phone)===phone));
    if (found) return found;
  }
  return null;
}

/** Who is selling: found on the listing with AI, or typed in. `forEmail`: opened by Email agent with no address saved. */
function ListingContact({deal,forEmail,look,onSave,close}) {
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
  const started=useRef(false);
  useEffect(()=>{if(look && url && !started.current){started.current=true;find();}}); // the menu's own words asked for it, so it starts at once
  const box=key=><TextInput key={key} label={AGENT_FIELDS[key]} type={key==='agentEmail' ? 'email' : key==='agentPhone' ? 'tel' : 'text'} value={draft[key]||''} onChange={v=>setDraft({...draft,[key]:v})}/>;
  return <FormModal title="Listing contact" onClose={close} busy={busy} busyLabel="Checking…" error={error} needs={noEmail && 'the agent’s email address'}
    save={()=>onSave({...draft,...(draft.agentEmail && {agentEmail:draft.agentEmail.trim()})})} saveLabel={forEmail ? 'Save and write email' : 'Save'}>
    <Fields>{['agent','agentName','agentEmail','agentPhone'].map(box)}</Fields>
    {url && <div className="flex items-center gap-2"><Button disabled={busy} onClick={find}>{busy?'Checking listing…':'Find with AI'}</Button><Info>Fills in what is missing from the listing. Check it before saving.</Info></div>}
    <More name="listing-contact" hint="Branch address, website" values={[draft.agentAddress,draft.agentWebsite]}>{['agentAddress','agentWebsite'].map(box)}</More>
  </FormModal>;
}

const MISSING = {
  purchasePrice: 'purchase price', rent: 'monthly rent', arv: 'value after works', refurbCost: 'refurb cost',
  monthsToRefi: 'months to refinance (under BRR › Deal inputs)',
};

/** The figures behind the answer: six to judge it by, and the rest one press away. Returns are measured as in Finance › Reports. */
function DealFigures({ deal, a, buyBox, perSqFt }) {
  const target = useTargetIrr();
  const [all, setAll] = useState(false);
  const r = useMemo(() => dealReturns(a.inputs, a.A), [a.inputs, a.A]);
  const { brr, monthly } = a;
  const monthlyTone = monthly >= buyBox.minCashflow ? 'success' : monthly >= 0 ? 'warning' : 'danger';
  return (
    <div className="space-y-2">
      <FigureRow three label="Key figures">
        <Stat label="Purchase price" value={gbp(a.inputs.purchasePrice)} />
        <Stat label="Cash required" value={gbp(brr.cashIn)} hint="Before refinancing" />
        <Stat label="Total investment" value={gbp(r.cost)} hint="Price, works and buying costs" />
        <Stat label="Money left in" value={gbpK(brr.moneyLeftIn)} tone={brr.moneyLeftIn <= buyBox.maxLeftIn ? 'success' : 'danger'} hint={`Target ≤ ${gbpK(buyBox.maxLeftIn)}`} />
        <Stat label="Cash each month" value={gbp(monthly)} tone={monthlyTone} hint={`Refinanced, after tax. Target ${gbp(buyBox.minCashflow)}`} />
        <Stat label="Cash on cash" value={r.allCashOut ? 'All cash out' : pct(r.cashOnCash, 1)} tone={r.yearly < 0 ? 'danger' : 'neutral'} hint={r.allCashOut ? `${gbp(r.yearly)} a year` : `${gbp(r.yearly)} a year on ${gbpK(r.leftIn)}`} info="A year’s cash after the mortgage and tax, divided by your money left in." />
        {all && <>
        <Stat label="Net yield" value={pct(r.netYield, 1)} hint={`After costs, on ${gbpK(r.cost)} all in`} info="Rent less running costs, before the mortgage, divided by the price, works and buying costs." />
        <Stat label={`${r.years}-year IRR`} value={r.irr == null ? '—' : pct(r.irr, 1)} tone={r.irr == null ? 'neutral' : r.irr >= target ? 'success' : 'warning'} hint={`Target ${pct(target, 0)}`} info="The yearly return on all your cash, counting when it goes in and comes back, then a sale. After tax." />
        <Stat label="Price per sq ft" value={perSqFt ? gbp(perSqFt) : '—'}
          hint={perSqFt ? `${Math.round(deal.floorArea * SQ_FT)} sq ft (${Number(deal.floorArea)} m²)` : <a className="underline" href={`#/deal/${deal.id}/notes`}>Add the floor area</a>} />
          <Stat label="Capital recycled" value={pct(brr.recycledPct, 0)} hint={`${gbpK(brr.released)} of ${gbpK(brr.cashIn)} back`} />
          <Stat label={`NPV at ${pct(r.need, 0)}`} value={gbp(r.npv)} tone={r.npv < 0 ? 'danger' : 'success'} hint={r.npv < 0 ? 'Less than an index fund' : 'More than an index fund'} info={`What the deal is worth to you today above putting the same cash in an index fund at ${pct(r.need, 0)} a year.`} />
        </>}
      </FigureRow>
      <TextButton aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? 'Hide advanced analysis' : 'Advanced analysis'}</TextButton>
    </div>
  );
}

/** What to do about this deal: the most to offer. */
function DealAnswer({ deal, a, buyBox, actions }) {
  if (a.needsAppraisal) {
    return (
      <Answer label="Before you offer" tone="warning" title="Finish the appraisal"
        body={<>Enter {a.missing.map((k) => MISSING[k]).join(', ')}. Check any missing listing details before making an offer.</>}
        actions={<Button href={`#/deal/${deal.id}/brr`}>Add the figures</Button>} />
    );
  }
  const { brr, maxOffer: most } = a;
  const asking = Number(deal.askingPrice) || 0;
  const price = a.inputs.purchasePrice;
  const target = buyBox.maxLeftIn;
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
      actions={actions} />
  );
}

// With no part named in the address the page opens at the top, not scrolled down to BRR.
export default function DealPage({ id, tab = 'numbers' }) {
  const store = useStore();
  const { deals, assumptions, buyBox, updateDeal, deleteDeal, settings, syncNow } = store;
  const session = useSession();
  const isOwner = serverConfigured() && session.status === 'ready' && session.isOwner;
  const [purpose,setPurpose]=useState('');
  const [contact, setContact] = useState(null); // 'details', 'ask' (an address is needed first) or 'email'
  const [negotiating, setNegotiating] = useState(false);
  const deal = deals.find((d) => d.id === id);
  const hasContact = Boolean(deal && Object.keys(savedAgent(deal)).some((k) => ['agentName', 'agentEmail', 'agentPhone'].includes(k)));
  const known = useLoad(async () => (hasContact && serverConfigured() ? contactFor(savedAgent(deal)) : null), `deal-contact-${id}-${deal?.agentEmail || deal?.agentContact || ''}-${deal?.agentPhone || ''}`);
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
  const tabs = tabsFor(DEAL_TABS, session).map(t=>({...t,sections:t.sections.filter(s=>showTool(session.preferences,s.id,tab))}));
  const { tab: activeTab, section } = findSection(tabs, tab);
  const listing=[deal.listingUrl,deal.listing_url,deal.sourceUrl,deal.research?.url,deal.url].find(u=>/^https?:\/\//i.test(u));
  const agent={contactId:known.data?.id,name:deal.agentName||deal.agent||'Agent',phone:deal.agentPhone||known.data?.phone,dealId:deal.id};
  const requestSent=()=>{if(purpose==='book')update({awaitingViewing:true});else if(purpose==='cancel')update({awaitingViewing:false})};
  const canEmail = isOwner && !deal.sample;
  const emailAgent = canEmail && <>
    <Button onClick={()=>{setPurpose('');setContact(deal.agentEmail?'email':'ask')}}>Email agent</Button>
    {session.can('calls')&&<>
      <Button onClick={()=>agent.phone?startCall(agent):setContact('details')}>Call agent</Button>
      {session.can('recipes')&&<Button onClick={()=>{setPurpose('');setContact(agent.phone?'ai':'details')}}>AI call agent</Button>}
      <Button onClick={()=>newSms(agent.contactId,agent.phone)}>New SMS</Button>
    </>}
  </>;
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
    files: () => (serverConfigured() ? (
      <div className="space-y-3 sm:space-y-4">
        <AttachmentsPanel recordType="deal" recordId={deal.id} canWrite title="Files" />
        {(deal.entity_id || session.entity?.id) && (
          <ShareLinksPanel entityId={deal.entity_id || session.entity?.id} kind="deal_pack" recordId={deal.id} defaultTitle={deal.address || 'Deal pack'} />
        )}
      </div>
    ) : <Notice>Connect to NectarOS to attach files.</Notice>),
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

  const row = (label, value) => value != null && value !== '' && <Row key={label} label={label} value={value} />;
  const plain = 'text-ink underline decoration-edge underline-offset-2';
  const steps = (
    <section aria-label="Stage" className="panel p-3 sm:p-4">
      <Heading as="h2" className="mb-1 max-lg:sr-only">Stage</Heading>
      <ol className="no-scrollbar flex items-center gap-1 overflow-x-auto text-sm lg:flex-col lg:items-stretch lg:gap-0" aria-label="Deal stage">
        {stages.filter((s) => s !== 'Dropped').map((s, i) => {
          const done = i < stageIndex && deal.stage !== 'Dropped';
          const on = deal.stage === s;
          return (
            <li key={s} className="shrink-0">
              <button type="button" onClick={() => moveTo(s)} aria-current={on ? 'step' : undefined}
                className={cx('flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-left transition hover:bg-paper lg:-mx-2', on ? 'bg-paper font-semibold text-ink lg:bg-transparent' : done ? 'text-ink' : 'text-muted hover:text-ink')}>
                <span aria-hidden="true" className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-md', on ? 'bg-solid text-white' : done ? 'bg-emerald-50 text-emerald-700' : 'bg-paper text-muted')}>
                  <Glyph name={done ? 'check' : on ? 'right' : 'clock'} className="!h-3 !w-3" />
                </span>
                {s}
              </button>
            </li>
          );
        })}
        <li className="shrink-0">
          <button type="button" onClick={() => (deal.stage === 'Dropped' ? update({ stage: 'Lead' }) : drop())}
            className={cx('flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2 py-1.5 text-left lg:-mx-2', deal.stage === 'Dropped' ? 'bg-rose-50 text-rose-700' : 'text-muted hover:bg-paper hover:text-rose-700')}>
            <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center"><Glyph name="ban" className="!h-3 !w-3" /></span>
            {deal.stage === 'Dropped' ? 'Dropped · reopen' : 'Drop'}
          </button>
        </li>
      </ol>
      {deal.stage === 'Dropped' && <p className="mt-1.5 text-sm text-muted">
        {deal.dropReason ? <>Dropped because: <span className="text-ink">{deal.dropReason}</span> </> : 'No reason given for dropping this deal. '}
        <TextButton onClick={editReason}>{deal.dropReason ? 'Change' : 'Add a reason'}</TextButton>
      </p>}
    </section>
  );

  return (
    <RecordPage name={deal.address} icon="home" tabs={tabs} active={activeTab.id} onTab={(t) => navigate(`/deal/${deal.id}/${t}`)}
      subtitle={[deal.postcode, `asking ${gbpK(deal.askingPrice)}`].filter(Boolean).join(' · ')}
      tags={<>
        {deal.sample && <Tag title="Example deal with made-up figures. Delete it whenever you like.">Sample</Tag>}
        {a.needsAppraisal ? <Tag tone="warning">Needs appraisal</Tag> : a.passes ? <Tag tone="success">Passes buy box</Tag> : <Tag tone="danger">Misses buy box</Tag>}
        <SignalTags deal={deal} />
      </>}
      actions={<>
        {emailAgent}
        <RecordActions type="deal" record={deal} canWrite onLocalSave={update} last={!deal.projectId && !deal.propertyId && <Button variant="danger" onClick={remove}>Delete</Button>}>
          <DealActions deal={deal} needsAppraisal={a.needsAppraisal} />
          {negotiate && <Button onClick={negotiate}>Negotiate price</Button>}
          <Button disabled={a.needsAppraisal} onClick={() => navigate(`/deal/${deal.id}/pack`)}>Offer pack</Button>
          {serverConfigured() && (known.data ? <Button href={`#/contact/${known.data.id}`}>Open contact</Button>
            : <Button onClick={() => setContact('details')}>{hasContact ? 'Open contact' : 'Find contact with AI'}</Button>)}
        </RecordActions>
        {!deal.sample && <RecordOwner path="deals" id={deal.id} owner={deal.ownerId} onSaved={() => syncNow().catch(() => {})} />}
        <span className="ml-auto"><DealScore score={a.score} parts={a.scoreParts} needsAppraisal={a.needsAppraisal} /></span>
      </>}
      note={<>
        <SourceEmails type="deals" id={deal.id} />
        {deal.research && <details className="text-sm">
          <summary>From Opportunities · {deal.research.searches?.join(', ')}</summary>
          <blockquote className="my-2 border-l-2 border-line pl-3 text-muted">“{deal.research.quote}”</blockquote>
          <div className="flex flex-wrap gap-4">
            <a className={plain} href={`#/deal-inbox/${deal.research.id}`}>Original opportunity listing</a>
            <a className={plain} href={`#/deal/${deal.id}/notes`}>Check property details</a>
          </div>
        </details>}
        {serverConfigured() && deal.postcode && <AreaFlags postcode={deal.postcode} />}
      </>}
      steps={steps}
      details={<Details show={8} rows={[
        row('Listing',listing?<a className={plain+' break-all'} href={listing} target="_blank" rel="noreferrer">{listing}</a>:'Not recorded'),
        deal.awaitingViewing&&row('Viewing',<Tag tone="warning">Awaiting booking</Tag>),
        row('Asking', gbp(deal.askingPrice)),
        row('Type', deal.propertyType && stored(deal.propertyType)),
        row('Bedrooms', deal.beds),
        row('Bathrooms', deal.baths),
        row('Size', deal.floorArea && `${deal.floorArea} m²`),
        row('EPC', deal.epc || '—'),
        row('Tenure', deal.tenure && `${deal.tenure[0].toUpperCase()}${deal.tenure.slice(1)}${deal.tenure === 'leasehold' && deal.leaseYears ? ` (${deal.leaseYears} years)` : ''}`),
        row('Agent', deal.agent || deal.agentName),
        row('Phone', deal.agentPhone && <a className={plain} href={`tel:${deal.agentPhone}`}>{deal.agentPhone}</a>),
        row('Email', deal.agentEmail),

      ]} />}>
      {activeTab.id === 'numbers' && <>
        {!deal.sample && serverConfigured() && <RecordSummary type="deal" id={deal.id} />}
        <DealAnswer deal={deal} a={a} buyBox={buyBox} actions={deal.stage !== 'Dropped' && <>
          <Button href={`#/deal/${deal.id}/notes`}>Log offer</Button>
          {negotiate && <Button onClick={negotiate}>Negotiate price</Button>}
        </>} />
        {!a.needsAppraisal && <DealFigures deal={deal} a={a} buyBox={buyBox} perSqFt={perSqFt} />}
      </>}

      {negotiating && (
        <Suspense fallback={null}>
          <NegotiateModal deal={deal} a={a} update={update} target={buyBox.maxLeftIn} close={() => setNegotiating(false)} />
        </Suspense>
      )}
      {['details', 'ask'].includes(contact) && <ListingContact deal={deal} forEmail={contact === 'ask'} look={contact === 'details' && !hasContact} close={() => setContact(null)}
        onSave={(details) => { update(details); setContact(contact === 'ask' ? 'email' : null); }} />}
      {contact==='ai'&&<Suspense fallback={null}><AiCallModal start={agent} purpose={purpose} setPurpose={setPurpose} address={deal.address} onPlaced={requestSent} onClose={()=>setContact(null)}/></Suspense>}
      {contact === 'email' && (
        <Suspense fallback={null}>
          <ComposeEmail purpose={purpose} setPurpose={setPurpose} onSent={requestSent} dealId={deal.id} name={deal.agentName || deal.agent || 'agent'} email={deal.agentEmail} beforeSend={() => syncNow()} close={() => setContact(null)}
            startSubject={[deal.address, deal.postcode].filter((x, i) => x && (!i || !String(deal.address).includes(x))).join(', ')}
            startBody={`Hello${deal.agentName ? ` ${deal.agentName.trim().split(/\s+/)[0]}` : ''},\n\n`} />
        </Suspense>
      )}

      <Sections key={activeTab.id} name={`deal:${activeTab.id}`} sections={activeTab.sections.filter((s) => s.id !== 'numbers')} wanted={section}>{(part) => (
        a.needsAppraisal && ['cashflow','long-term','value-add','who-buys'].includes(part)
          ? <p className="text-sm text-muted">Complete the deal inputs to compare returns and buyers. <a className="text-ink underline decoration-edge underline-offset-2" href={'#/deal/'+deal.id+'/brr'}>Add figures</a></p>
          : <Suspense fallback={<SkeletonCards count={2} />}>{parts[part]()}</Suspense>
      )}</Sections>
    </RecordPage>
  );
}
