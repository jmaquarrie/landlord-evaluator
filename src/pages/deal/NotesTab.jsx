import { useState } from 'react';
import { gbp, uid } from '../../lib/format.js';
import { EPC_BANDS, PROPERTY_TYPES } from '../../lib/defaults.js';
import { SIGNALS } from '../../lib/signals.js';
import { Button, Card, NumberInput, Select, TextArea, TextInput, Tag, Chip, Picker } from '../../components/ui.jsx';

const OFFER_STATUS = [
  { value: 'pending', label: 'Pending' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'countered', label: 'Countered' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'superseded', label: 'Superseded' },
];

import { useStore } from '../../state/store.jsx';
import { nextMilestone } from '../../lib/defaults.js';
import { dayMonth } from '../../os/format.js';
import { serverConfigured } from '../../os/api.js';
import { showToast } from '../../os/toast.js';
import VoiceNoteButton from '../../os/components/VoiceNoteButton.jsx';
export default function NotesTab({ deal, a, update }) {
  const {settings}=useStore();
  const [amount, setAmount] = useState(a.maxOffer || deal.askingPrice);
  const offers = deal.offers || [];
  const addOffer = () => {
    if (!(amount > 0)) return;
    update({ offers: [{ id: uid(), amount, date: new Date().toISOString().slice(0, 10), status: 'pending' }, ...offers], stage: deal.stage === 'Lead' || deal.stage === 'Viewed' ? 'Offered' : deal.stage });
  };
  const setOffer = (id, patch) => {
    const accepted = patch.status === 'accepted';
    const price = offers.find((o) => o.id === id)?.amount;
    update({
      ...(accepted && price > 0 && !deal.projectId && !deal.propertyId
        ? { purchasePrice: price, stage: nextMilestone(deal, settings, 'accepted') }
        : {}),
      offers: offers.map((o) => o.id === id ? { ...o, ...patch }
        : accepted && o.status === 'accepted' ? { ...o, status: 'superseded' } : o),
    });
  };
  const toggleSignal = (id) => update({ signals: (deal.signals || []).includes(id) ? deal.signals.filter((s) => s !== id) : [...(deal.signals || []), id] });

  return (
    <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
      <div className="space-y-3 sm:space-y-4">
        <Card title="Offers" subtitle={a.brr.directMortgage ? 'No max offer: this plan has no refinance.' : `Your max offer is ${a.maxOffer ? gbp(a.maxOffer) : '—'}.`}>
          <div className="flex items-end gap-2">
            <NumberInput className="flex-1" label="Offer amount" kind="money" value={amount} onChange={setAmount} />
            <Button variant="primary" onClick={() => { addOffer(); if (amount > 0) showToast(`Offer of ${gbp(amount)} logged`, { tone: 'success' }); }}>
              Log offer
            </Button>
          </div>
          {offers.length > 0 && (
            <ul className="mt-4 divide-y divide-line">
              {offers.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="font-medium tabular-nums">{gbp(o.amount)}</span>
                  <span className="text-muted">{dayMonth(o.date)}</span>
                  <Picker size="sm"
                    
                    value={o.status}
                    onChange={(e) => setOffer(o.id, { status: e.target.value })}
                    aria-label="Offer status"
                  >
                    {OFFER_STATUS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </Picker>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Agent">
          <div className="grid gap-3 sm:grid-cols-2">
            <TextInput label="Agent and branch" value={deal.agent} onChange={(v) => update({ agent: v })} />
            <TextInput label="Phone or email" value={deal.agentContact} onChange={(v) => update({ agentContact: v })} />
          </div>
        </Card>

        <Card
          title="Notes"
          actions={serverConfigured() && (
            <VoiceNoteButton
              contextType="deal"
              contextLabel={deal.address}
              onResult={(res) => update({ decisionReason: [deal.decisionReason, res.notes || res.summary].filter(Boolean).join('\n\n') })}
            />
          )}
        >
          <TextArea label="Decision and reasons" rows={3} value={deal.decisionReason||''} onChange={decisionReason=>update({decisionReason})}/>
          {(deal.decisions||[]).map((d,i)=><p className="text-xs text-muted" key={i}>{d.at?.slice(0,10)} · {d.from} → {d.to} {d.reason}</p>)}
          <TextArea rows={8} value={deal.notes} onChange={(v) => update({ notes: v })} placeholder="Viewing notes, what the agent said about the seller, works spotted…" />
        </Card>
      </div>

      <Card title="Property details">
        <div className="grid gap-3 sm:grid-cols-2">
          <TextInput className="sm:col-span-2" label="Address" value={deal.address} onChange={(v) => update({ address: v })} />
          <TextInput label="Postcode" value={deal.postcode} onChange={(v) => update({ postcode: v.toUpperCase() })} />
          <NumberInput label="Asking price" kind="money" value={deal.askingPrice} onChange={(v) => update({ askingPrice: v })} />
          <Select label="Property type" value={deal.propertyType} onChange={(v) => update({ propertyType: v })} options={[{value:'',label:'Unknown'},...PROPERTY_TYPES,
            ...(deal.propertyType && !PROPERTY_TYPES.some(t=>t.value===deal.propertyType)?[{value:deal.propertyType,label:deal.propertyType}]:[])]} />
          <NumberInput label="Bedrooms" value={deal.beds} onChange={(v) => update({ beds: v })} />
          <NumberInput label="Bathrooms" min={0} value={deal.baths} onChange={(baths)=>update({baths})}/>
          <NumberInput label="Floor area" suffix="m²" value={deal.floorArea} onChange={(v) => update({ floorArea: v })} />
          <Select label="EPC rating" value={deal.epc} onChange={(v) => update({ epc: v })} options={[{value:'',label:'Unknown'},...EPC_BANDS.map((b) => ({ value: b, label: b }))]} />
          <Select
            label="Tenure"
            value={deal.tenure}
            onChange={(v) => update({ tenure: v })}
            options={[
              { value: '', label: 'Unknown' },
              { value: 'freehold', label: 'Freehold' },
              { value: 'leasehold', label: 'Leasehold' },
            ]}
          />
          {deal.tenure === 'leasehold' && <NumberInput label="Lease years left" value={deal.leaseYears} onChange={(v) => update({ leaseYears: v })} />}
          <NumberInput label="Days on market" value={deal.listedDays} onChange={(v) => update({ listedDays: v })} />
          <Select
            label="Nation (for purchase tax)"
            value={deal.nation}
            onChange={(v) => update({ nation: v })}
            options={[
              { value: 'england', label: 'England or Northern Ireland' },
              { value: 'scotland', label: 'Scotland' },
              { value: 'wales', label: 'Wales' },
            ]}
          />
          <TextInput className="sm:col-span-2" label="Listing link" value={deal.listingUrl} onChange={(v) => update({ listingUrl: v })} />
        </div>
        <div className="mt-4">
          <div className="mb-2 text-xs font-medium text-muted">Signals</div>
          <div className="flex flex-wrap gap-1.5">
            {SIGNALS.map((s) => {
              const on = (deal.signals || []).includes(s.id);
              return (
                <Chip active={on}
                  key={s.id}
                  onClick={() => toggleSignal(s.id)}
                >
                  {s.label}
                </Chip>
              );
            })}
          </div>
        </div>
        {deal.sample && (
          <div className="mt-4">
            <Tag>Sample deal — edit it freely or delete it</Tag>
          </div>
        )}
      </Card>
    </div>
  );
}
