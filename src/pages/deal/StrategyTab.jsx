// How the deal earns: a single let (the rent on the BRR tab), an HMO let room by room, or
// serviced accommodation let by the night. The numbers feed the BRR, cashflow and long-term tabs.
import { STRATEGY_DEFAULTS, hmoIncome, saIncome, strategyOf } from '../../lib/finance/strategy.js';
import { gbp, pct } from '../../lib/format.js';
import { Button, Card, Metric, NumberInput, Notice, Row, Segmented, TextInput } from '../../components/ui.jsx';

const OPTIONS = [
  { value: 'single', label: 'Single let' },
  { value: 'hmo', label: 'HMO (by the room)' },
  { value: 'sa', label: 'Serviced accommodation' },
];

export default function StrategyTab({ deal, a, update }) {
  const strategy = strategyOf(deal);
  const hmo = { ...STRATEGY_DEFAULTS.hmo, ...(deal.hmo || {}) };
  const sa = { ...STRATEGY_DEFAULTS.sa, ...(deal.sa || {}) };
  const setHmo = (patch) => update({ hmo: { ...hmo, ...patch } });
  const setSa = (patch) => update({ sa: { ...sa, ...patch } });

  const choose = (v) => {
    const patch = { strategy: v };
    // Start an HMO with one room per bedroom, at a guess from the long-let rent.
    if (v === 'hmo' && !(deal.hmo?.rooms?.length)) {
      const beds = Math.max(3, Number(deal.beds) || 3);
      const guess = Math.round(((Number(deal.rent) || 0) / beds) * 1.6 / 5) * 5 || 450;
      patch.hmo = { ...hmo, rooms: Array.from({ length: beds }, (_, i) => ({ name: `Room ${i + 1}`, rent: guess })) };
    }
    update(patch);
  };

  return (
    <div className="space-y-5">
      <Segmented label="Strategy" value={strategy} onChange={choose} options={OPTIONS} />
      {strategy === 'single' && (
        <Notice>
          A single let uses the rent on the BRR tab. Choose HMO or serviced accommodation to work the deal out room by room or night by night.
          Check the area first: an Article 4 direction can stop a house becoming an HMO, and some councils limit short lets.
        </Notice>
      )}
      {strategy === 'hmo' && <HmoCard hmo={hmo} setHmo={setHmo} a={a} />}
      {strategy === 'sa' && <SaCard sa={sa} setSa={setSa} a={a} longLet={Number(deal.rent) || 0} />}
    </div>
  );
}

function HmoCard({ hmo, setHmo, a }) {
  const inc = hmoIncome(hmo);
  const rooms = hmo.rooms || [];
  const setRoom = (i, patch) => setHmo({ rooms: rooms.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <Card title="Rooms" subtitle="Rent per room per month, bills included.">
        <div className="space-y-2">
          {rooms.map((r, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_140px_auto] items-end gap-2">
              <TextInput label={i === 0 ? 'Room' : undefined} value={r.name} onChange={(v) => setRoom(i, { name: v })} />
              <NumberInput label={i === 0 ? 'Rent' : undefined} kind="money" suffix="/mo" value={r.rent} onChange={(v) => setRoom(i, { rent: v })} />
              <Button size="sm" onClick={() => setHmo({ rooms: rooms.filter((_, j) => j !== i) })} aria-label={`Remove ${r.name}`}>Remove</Button>
            </div>
          ))}
          <Button size="sm" onClick={() => setHmo({ rooms: [...rooms, { name: `Room ${rooms.length + 1}`, rent: inc.averageRoomRent || 450 }] })}>Add room</Button>
        </div>
        <div className="mt-5 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
          <NumberInput label="Bills" kind="money" suffix="/mo" value={hmo.billsPerMonth} onChange={(v) => setHmo({ billsPerMonth: v })} hint="Energy, water, broadband, council tax" />
          <NumberInput label="HMO licence" kind="money" suffix="/yr" value={hmo.licencePerYear} onChange={(v) => setHmo({ licencePerYear: v })} />
          <NumberInput label="Fire safety" kind="money" suffix="/yr" value={hmo.fireSafetyPerYear} onChange={(v) => setHmo({ fireSafetyPerYear: v })} />
          <NumberInput label="Furnishing (one-off)" kind="money" value={hmo.furnishing} onChange={(v) => setHmo({ furnishing: v })} hint="Added to the works" />
          <NumberInput label="Empty rooms" kind="percent" value={hmo.voidPct} onChange={(v) => setHmo({ voidPct: v })} />
          <NumberInput label="Management" kind="percent" value={hmo.managementPct} onChange={(v) => setHmo({ managementPct: v })} />
        </div>
      </Card>
      <Summary a={a} gross={inc.grossMonthly} lines={inc.lines} extra={`${inc.roomCount} rooms, average ${gbp(inc.averageRoomRent)}`} />
    </div>
  );
}

function SaCard({ sa, setSa, a, longLet }) {
  const inc = saIncome(sa);
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
      <Card title="Nightly income" subtitle="Average across the year: high and low seasons together.">
        <div className="grid gap-3 sm:grid-cols-2">
          <NumberInput label="Average nightly rate" kind="money" value={sa.nightlyRate} onChange={(v) => setSa({ nightlyRate: v })} />
          <NumberInput label="Occupancy" kind="percent" value={sa.occupancyPct} onChange={(v) => setSa({ occupancyPct: v })} hint={`${inc.nightsPerMonth.toFixed(1)} nights a month`} />
          <NumberInput label="Average stay" suffix="nights" value={sa.avgStayNights} onChange={(v) => setSa({ avgStayNights: v })} hint={`${inc.staysPerMonth.toFixed(1)} changeovers a month`} />
          <NumberInput label="Cleaning and laundry" kind="money" suffix="/stay" value={sa.cleaningPerStay} onChange={(v) => setSa({ cleaningPerStay: v })} />
          <NumberInput label="Platform fees" kind="percent" value={sa.platformFeePct} onChange={(v) => setSa({ platformFeePct: v })} />
          <NumberInput label="Management" kind="percent" value={sa.managementPct} onChange={(v) => setSa({ managementPct: v })} hint="0 if you run it yourself" />
          <NumberInput label="Utilities and consumables" kind="money" suffix="/mo" value={sa.utilitiesPerMonth} onChange={(v) => setSa({ utilitiesPerMonth: v })} />
          <NumberInput label="Council tax or business rates" kind="money" suffix="/yr" value={sa.councilTaxOrRatesPerYear} onChange={(v) => setSa({ councilTaxOrRatesPerYear: v })} />
          <NumberInput label="Licence or registration" kind="money" suffix="/yr" value={sa.licencePerYear} onChange={(v) => setSa({ licencePerYear: v })} />
          <NumberInput label="Furnishing (one-off)" kind="money" value={sa.furnishing} onChange={(v) => setSa({ furnishing: v })} hint="Added to the works" />
          <NumberInput label="Rent the lender counts" kind="money" suffix="/mo" value={sa.lenderRent} onChange={(v) => setSa({ lenderRent: v })}
            hint={sa.lenderRent ? 'From the lender or broker' : `Blank uses the long-let rent (${gbp(longLet)})`} />
        </div>
      </Card>
      <Summary a={a} gross={inc.grossMonthly} lines={[...inc.lines, { label: `Platform, management and cleaning (${pct(inc.managementPct, 0)} of income)`, yearly: null }]}
        extra={`Cleaning about ${gbp(inc.cleaningMonthly)} a month`} />
    </div>
  );
}

function Summary({ a, gross, lines, extra }) {
  const y = a.y1;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        <Metric label="Income" value={`${gbp(gross)}/mo`} hint={extra} />
        <Metric label="In your pocket" value={`${gbp(y.net / 12)}/mo`} tone={y.net >= 0 ? 'success' : 'danger'} hint="After costs, mortgage and tax" />
        <Metric label="Money left in" value={gbp(a.brr.moneyLeftIn)} />
        <Metric label="Rent the lender counts" value={`${gbp(a.brr.refiRent)}/mo`} hint={a.brr.limitedBy === 'rent' ? 'Caps the refinance' : 'Value caps the refinance'} />
      </div>
      <Card title="Extra running costs" subtitle="On top of insurance, maintenance and compliance from your assumptions.">
        {lines.map((l) => <Row key={l.label} label={l.label} value={l.yearly === null ? '' : `${gbp(l.yearly)}/yr`} />)}
      </Card>
    </div>
  );
}
