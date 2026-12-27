import { useState } from 'react';
import { Button, NumberInput, Select, TextArea, TextInput, Heading, Chip } from './ui.jsx';
import { EPC_BANDS, PROPERTY_TYPES } from '../lib/defaults.js';
import { SIGNALS, parseListing } from '../lib/signals.js';
import { SCOPES, scopeEstimate } from '../lib/refurb.js';
import { isValidPostcode, lookupPostcode } from '../lib/data/postcodes.js';
import { useStore } from '../state/store.jsx';
import { navigate } from '../router.js';
import FormModal, { Fields, More, Rows } from '../os/components/FormModal.jsx';

const EMPTY = {
  address: '',
  postcode: '',
  askingPrice: undefined,
  propertyType: 'terraced',
  beds: 3,
  floorArea: null, // left empty, so a price per square foot is never worked out from a guess
  epc: 'D',
  tenure: 'freehold',
  leaseYears: undefined,
  listingUrl: '',
  listedDays: undefined,
  signals: [],
  refurbScope: 'medium',
  arv: undefined,
  rent: undefined,
};

/** What was typed goes with the popup, so the next one starts empty. */
export default function AddDealModal({ open, onClose }) {
  return open ? <DealForm onClose={onClose} /> : null;
}

function DealForm({ onClose }) {
  const { addDeal, settings } = useStore();
  const [form, setForm] = useState(EMPTY);
  const [paste, setPaste] = useState('');
  const [parsed, setParsed] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const readListing = (text = paste) => {
    const p = parseListing(text);
    const found = Object.entries(p).filter(([k, v]) => (k === 'signals' ? v.length : v !== undefined));
    setParsed(found.length);
    set({
      ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length))),
      signals: [...new Set([...form.signals, ...p.signals])],
    });
  };

  const toggleSignal = (id) => set({ signals: form.signals.includes(id) ? form.signals.filter((s) => s !== id) : [...form.signals, id] });

  const save = async () => {
    setError(null);
    if (!isValidPostcode(form.postcode)) return setError(new Error('Enter a full UK postcode, like FY5 2LX.'));
    setSaving(true);
    let nation = 'england';
    let postcode = form.postcode.toUpperCase().trim();
    try {
      const info = await lookupPostcode(postcode);
      if (info) {
        nation = info.nation;
        postcode = info.postcode;
      }
    } catch {
      // Lookup failed: keep England and the typed postcode.
    }
    const refurbCost = scopeEstimate(form.refurbScope, form.floorArea, settings.regionFactor);
    const id = addDeal({
      ...form,
      postcode,
      nation,
      purchasePrice: form.askingPrice,
      refurbCost,
      arv: form.arv || Math.round((form.askingPrice * 1.35) / 1000) * 1000,
      rent: form.rent || Math.round((form.askingPrice * 0.0075) / 25) * 25,
      estimated: { arv: !form.arv, rent: !form.rent },
      sample: false,
    });
    setSaving(false);
    onClose();
    navigate(`/deal/${id}`);
  };

  return (
    <FormModal owner={{ value: form.ownerId, onChange: (v) => set({ ownerId: v }) }} title="New deal" onClose={onClose} save={save} busy={saving} error={error}
      needs={[!form.address.trim() && 'an address', !form.postcode.trim() && 'a postcode', !(form.askingPrice > 0) && 'an asking price']}>
      <div>
        <TextArea label="Paste the listing" rows={3} value={paste} onChange={(v) => { setPaste(v); setParsed(null); }}
          onPaste={(e) => { const text = e.clipboardData?.getData('text'); if (text && !paste) { e.preventDefault(); setPaste(text); readListing(text); } }}
          placeholder="Paste the agent’s description and the details below fill themselves in" />
        {parsed !== null ? <p role="status" className="mt-1 text-xs text-muted">{parsed ? `Filled in ${parsed} detail${parsed === 1 ? '' : 's'}. Check them below.` : 'Nothing recognised. Fill in the details below.'}</p>
          : paste.trim() && <Button size="sm" className="mt-2" onClick={() => readListing()}>Read listing</Button>}
      </div>
      <TextInput label="Address or street" value={form.address} onChange={(v) => set({ address: v })} placeholder="14 Victoria Road, Cleveleys" />
      <Fields>
        <TextInput label="Postcode" value={form.postcode} onChange={(v) => set({ postcode: v })} placeholder="FY5 2LX" />
        <NumberInput label="Asking price" kind="money" value={form.askingPrice} onChange={(v) => set({ askingPrice: v })} />
        <Select label="Property type" value={form.propertyType} onChange={(v) => set({ propertyType: v })} options={PROPERTY_TYPES} />
        <NumberInput label="Bedrooms" value={form.beds} onChange={(v) => set({ beds: v })} min={0} max={12} />
      </Fields>
      <Rows>
        <More name="deal:works" label="Works, value and rent" hint="Estimated until you say">
          <Select label="Refurb scope" value={form.refurbScope} onChange={(v) => set({ refurbScope: v })}
            options={SCOPES.map((s) => ({ value: s.value, label: `${s.label} · ~£${(scopeEstimate(s.value, form.floorArea, settings.regionFactor) / 1000).toFixed(0)}k` }))} />
          <Fields>
            <NumberInput label="Value after works" kind="money" value={form.arv} onChange={(v) => set({ arv: v })} info="Leave blank to estimate, then check the Evidence tab" />
            <NumberInput label="Rent a month" kind="money" value={form.rent} onChange={(v) => set({ rent: v })} info="Leave blank to estimate" />
          </Fields>
        </More>
        <More name="deal" hint="Signals, floor area, EPC, tenure, link" values={[form.signals, form.floorArea, form.listedDays, form.listingUrl]}>
          <Fields>
            <NumberInput label="Floor area" suffix="m²" value={form.floorArea} onChange={(v) => set({ floorArea: v })} info="From the EPC or floorplan" />
            <Select label="EPC rating" value={form.epc} onChange={(v) => set({ epc: v })} options={EPC_BANDS.map((b) => ({ value: b, label: b }))} />
            <Select label="Tenure" value={form.tenure} onChange={(v) => set({ tenure: v })}
              options={[{ value: 'freehold', label: 'Freehold' }, { value: 'leasehold', label: 'Leasehold' }]} />
            {form.tenure === 'leasehold' && <NumberInput label="Lease years left" value={form.leaseYears} onChange={(v) => set({ leaseYears: v })} />}
            <NumberInput label="Days on market" value={form.listedDays} onChange={(v) => set({ listedDays: v })} />
            <TextInput label="Listing link" value={form.listingUrl} onChange={(v) => set({ listingUrl: v })} placeholder="https://" />
          </Fields>
          <div className="space-y-1.5">
            <Heading size="label">Signals</Heading>
            <div className="flex flex-wrap gap-1.5">
              {SIGNALS.map((s) => <Chip active={form.signals.includes(s.id)} key={s.id} onClick={() => toggleSignal(s.id)}>{s.label}</Chip>)}
            </div>
          </div>
        </More>
      </Rows>
    </FormModal>
  );
}
