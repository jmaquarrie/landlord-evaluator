import { useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { calcBrr, holdYear, maxOffer, stressTests } from '../../lib/finance/deal.js';
import { purchaseTaxName } from '../../lib/finance/tax.js';
import { lenderFlags } from '../../lib/signals.js';
import { gbp, gbpK, pct } from '../../lib/format.js';
import { Button, Card, Notice, NumberInput, Row, Tag, verdictTone } from '../../components/ui.jsx';
import RefurbEstimator from '../../components/RefurbEstimator.jsx';
import { useStore } from '../../state/store.jsx';

const OFFER_OFFSETS = [
  { delta: -0.2, label: '−20%' },
  { delta: -0.15, label: '−15%' },
  { delta: -0.1, label: '−10%' },
  { delta: -0.05, label: '−5%' },
  { delta: 0, label: 'Asking' },
  { delta: 0.05, label: '+5%' },
];

export default function BrrTab({ deal, a, update, buyBox }) {
  const { settings } = useStore();
  const [showEstimator, setShowEstimator] = useState(false);
  const [customOffer, setCustomOffer] = useState('');
  const A = a.A;
  const isDirectInput = deal.monthsToRefi !== undefined && deal.monthsToRefi !== null && deal.monthsToRefi !== '' && Number(deal.monthsToRefi) === 0;
  const effectiveInputs = useMemo(
    () => (isDirectInput ? { ...a.inputs, monthsToRefi: 0 } : a.inputs),
    [a.inputs, isDirectInput],
  );
  const b = useMemo(
    () => (effectiveInputs.monthsToRefi === 0 ? calcBrr(effectiveInputs, A) : a.brr),
    [effectiveInputs, A, a.brr],
  );
  const effMaxOffer = useMemo(
    () => (effectiveInputs.monthsToRefi === 0 ? maxOffer(effectiveInputs, A, buyBox.maxLeftIn) : a.maxOffer),
    [effectiveInputs, A, buyBox.maxLeftIn, a.maxOffer],
  );
  const needsAppraisal = Boolean(deal.research && a.missing.some((k) => !(k === 'monthsToRefi' && isDirectInput)));
  const stress = useMemo(() => stressTests(effectiveInputs, A, buyBox.maxLeftIn), [effectiveInputs, A, buyBox.maxLeftIn]);
  const flags = lenderFlags({ ...deal, ...effectiveInputs }).filter(
    (f) => !(b.directMortgage && f.startsWith('Under 6 months')),
  );
  const ev = deal.evidence;

  const baseOfferPrice = Number(deal.askingPrice) || Number(deal.purchasePrice) || 0;
  const offerRows = useMemo(() => {
    if (!(baseOfferPrice > 0) || needsAppraisal) return [];
    const points = OFFER_OFFSETS.map((o) => ({
      key: String(o.delta),
      label: deal.askingPrice ? o.label : o.delta === 0 ? 'Current' : o.label,
      offerPrice: Math.round(baseOfferPrice * (1 + o.delta)),
    }));
    const customNum = Number(customOffer);
    if (Number.isFinite(customNum) && customNum > 0) {
      points.push({ key: 'custom', label: 'Custom', offerPrice: Math.round(customNum), isCustom: true });
    }
    return points.map((pt) => {
      const simInputs = { ...effectiveInputs, purchasePrice: pt.offerPrice };
      const simBrr = calcBrr(simInputs, A);
      const simY1 = holdYear({
        monthlyRent: simInputs.rent,
        loan: simBrr.refiLoan,
        balance: simBrr.refiLoan,
        rate: A.refi.rate,
        A,
        serviceCharge: simInputs.serviceCharge,
      });
      const monthly = simY1.net / 12;
      const roi = simBrr.moneyLeftIn > 0 ? (simY1.net / simBrr.moneyLeftIn) * 100 : null;
      const grossYield = pt.offerPrice > 0 ? (simInputs.rent * 12) / pt.offerPrice : 0;
      return {
        ...pt,
        stampDuty: simBrr.stampDuty,
        moneyLeftIn: Math.round(simBrr.moneyLeftIn),
        monthly: Math.round(monthly),
        roiPct: roi != null ? Math.round(roi * 10) / 10 : null,
        netYearly: simY1.net,
        grossYield,
        isCurrent: Math.round(Number(deal.purchasePrice) || 0) === pt.offerPrice,
      };
    });
  }, [baseOfferPrice, needsAppraisal, deal.askingPrice, deal.purchasePrice, customOffer, effectiveInputs, A]);

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Card title="Deal inputs" subtitle="Change any figure and everything updates.">
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberInput
              label="Purchase price"
              kind="money"
              value={deal.purchasePrice}
              onChange={(v) => update({ purchasePrice: v })}
              hint={deal.askingPrice ? `Asking ${gbp(deal.askingPrice)}` : undefined}
            />
            <div>
              <NumberInput label="Refurb cost" kind="money" value={deal.refurbCost} onChange={(v) => update({ refurbCost: v })} hint={`+${pct(A.refurb.contingencyPct, 0)} contingency added`} />
              <button type="button" className="mt-1 text-xs font-medium text-teal hover:underline" onClick={() => setShowEstimator((s) => !s)}>
                {showEstimator ? 'Hide estimator' : 'Estimate works'}
              </button>
            </div>
            <NumberInput
              label="ARV (value after works)"
              kind="money"
              value={deal.arv}
              onChange={(v) => update({ arv: v, estimated: { ...deal.estimated, arv: false } })}
              hint={
                deal.estimated?.arv
                  ? `Estimated from asking price${ev?.doneUp ? ` — done-up sales on the street ~${gbpK(ev.doneUp)}` : ' — check the Evidence tab'}`
                  : ev?.ceiling
                    ? `Street ceiling ${gbpK(ev.ceiling)} · done-up ~${gbpK(ev.doneUp)}`
                    : undefined
              }
            />
            <NumberInput
              label={a.strategyIncome ? 'Long-let rent per month' : 'Rent per month'}
              kind="money"
              value={deal.rent}
              onChange={(v) => update({ rent: v, estimated: { ...deal.estimated, rent: false } })}
              hint={a.strategyIncome
                ? `${a.strategyIncome.strategy === 'hmo' ? 'HMO' : 'SA'} income ${gbp(a.inputs.rent)}/mo is used (Strategy tab); lender counts ${gbp(b.refiRent)}/mo`
                : deal.estimated?.rent ? 'Estimated — check local asking rents' : undefined}
            />
            <NumberInput
              label="Months to refinance"
              value={deal.monthsToRefi}
              onChange={(v) => update({ monthsToRefi: v })}
              min={0}
              max={24}
              suffix="mo"
              hint={b.directMortgage ? 'Direct mortgage (no refinance)' : 'Use 0 for a direct mortgage (no bridge)'}
            />
            {deal.tenure === 'leasehold' ? (
              <NumberInput label="Service charge and ground rent" kind="money" suffix="/mo" value={deal.serviceCharge} onChange={(v) => update({ serviceCharge: v })} />
            ) : (
              <div className="rounded-lg bg-paper px-3 py-2 text-xs text-muted">
                {b.directMortgage
                  ? `Direct mortgage (no refinance) · ${pct(A.refi.ltv, 0)} LTV at ${pct(A.refi.rate, 1)} from day 1.`
                  : `Bridging ${pct(A.bridging.ltv, 0)} at ${pct(A.bridging.monthlyRate, 2)}/mo · refinance ${pct(A.refi.ltv, 0)} LTV at ${pct(A.refi.rate, 1)}.`}{' '}
                <a href="#/assumptions" className="font-medium text-teal hover:underline">
                  Change
                </a>
              </div>
            )}
          </div>
          {showEstimator && (
            <div className="mt-5 border-t border-line pt-4">
              <RefurbEstimator
                deal={deal}
                regionFactor={settings.regionFactor}
                onChange={update}
                onUse={(cost) => {
                  update({ refurbCost: cost });
                  setShowEstimator(false);
                }}
              />
            </div>
          )}
        </Card>

        {needsAppraisal ? <Card title="Before modelling returns" subtitle="Complete the deal inputs to see your cashflow, maximum offer and stress test.">
          <ul className="space-y-2 text-sm text-teal">
            <li><a href={'#/deal/'+deal.id+'/evidence'}>Check local sold prices and the EPC →</a></li>
            <li><a href="#/rents">Compare asking rents →</a></li>
            <li><a href={'#/deal/'+deal.id+'/viewing'}>Plan a viewing →</a></li>
          </ul>
        </Card> : <Card title="Cash waterfall" subtitle={`${A.buyer.type === 'company' ? 'Limited company' : 'Personal'} purchase · ${b.directMortgage ? 'Direct mortgage (no refinance)' : `${b.months}-month refurb`}`}>
          {b.directMortgage ? (
            <>
              <Row
                label={`Deposit (${pct(b.price > 0 ? 1 - b.refiLoan / b.price : 1 - A.refi.ltv, 0)})`}
                value={gbp(b.deposit)}
                hint={`${gbpK(b.refiLoan)} day-1 mortgage${b.limitedBy === 'rent' ? ' · capped by rent' : ''}`}
                tone={b.limitedBy === 'rent' ? 'warning' : undefined}
              />
              <Row label={purchaseTaxName(A.buyer.nation)} value={gbp(b.stampDuty)} hint={A.buyer.type === 'company' || A.buyer.ownsOtherHome ? 'incl. surcharge' : undefined} />
              <Row label="Legals, survey and fees" value={gbp(b.purchaseFees)} />
              {b.works > 0 && <Row label="Refurb with contingency" value={gbp(b.works)} />}
              <Row label="Total cash in" value={gbp(b.cashIn)} strong />
              <Row label="Money left in" value={gbp(b.moneyLeftIn)} strong tone={b.moneyLeftIn <= buyBox.maxLeftIn ? 'success' : 'danger'} />
            </>
          ) : (
            <>
              <Row label={A.bridging.use ? `Deposit (${pct(1 - A.bridging.ltv, 0)})` : 'Purchase (cash)'} value={gbp(b.deposit)} />
              <Row label={purchaseTaxName(A.buyer.nation)} value={gbp(b.stampDuty)} hint={A.buyer.type === 'company' || A.buyer.ownsOtherHome ? 'incl. surcharge' : undefined} />
              <Row label="Legals, survey and fees" value={gbp(b.purchaseFees)} />
              {A.bridging.use && <Row label="Bridging fees and interest" value={gbp(b.bridgeFees + b.bridgeInterest)} hint={`${gbpK(b.bridge)} loan`} />}
              <Row label="Refurb with contingency" value={gbp(b.works)} />
              <Row label="Holding costs" value={gbp(b.holding)} hint={`${b.months} months`} />
              <Row label="Total cash in" value={gbp(b.cashIn)} strong />
              <Row label={`Refinance at ${pct(A.refi.ltv, 0)} of ${gbpK(b.arv)}`} value={gbp(b.refiLoan)} hint={b.limitedBy === 'rent' ? 'capped by rent' : undefined} tone={b.limitedBy === 'rent' ? 'warning' : undefined} />
              {A.bridging.use && <Row label="Repay bridge" value={gbp(-b.bridge)} />}
              <Row label="Refinance fees" value={gbp(-b.refiFees)} />
              <Row label="Cash back at refinance" value={gbp(b.released)} tone="success" />
              <Row label="Money left in" value={gbp(b.moneyLeftIn)} strong tone={b.moneyLeftIn <= buyBox.maxLeftIn ? 'success' : 'danger'} />
            </>
          )}
          <div className="mt-3 rounded-lg bg-paper px-3 py-2 text-sm text-ink/80">
            Max offer for ≤ {gbpK(buyBox.maxLeftIn)} left in: <strong className="tabular-nums">{effMaxOffer ? gbp(effMaxOffer) : 'not achievable at these numbers'}</strong>
            {effMaxOffer > 0 && deal.purchasePrice !== effMaxOffer && (
              <Button size="sm" variant="ghost" className="ml-2" onClick={() => update({ purchasePrice: effMaxOffer })}>
                Use as purchase price
              </Button>
            )}
          </div>
        </Card>}
      </div>

      {!needsAppraisal && <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <Card title="Stress test" subtitle="Does the deal survive when things go wrong?">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="pb-2 font-medium">Scenario</th>
                <th className="pb-2 text-right font-medium">Left in</th>
                <th className="pb-2 text-right font-medium">Cashflow</th>
                <th className="pb-2 text-right font-medium">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {stress.map((s) => (
                <tr key={s.id} className="border-t border-line">
                  <td className="py-2 text-ink/80">{s.label}</td>
                  <td className="py-2 text-right tabular-nums">{gbpK(s.moneyLeftIn)}</td>
                  <td className="py-2 text-right tabular-nums">{gbpK(s.monthly)}/mo</td>
                  <td className="py-2 text-right">
                    <Tag tone={verdictTone(s.verdict)}>{{ works: 'Works', tight: 'Tight', fails: 'Fails' }[s.verdict]}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted">
            Works: within target and cash positive. Tight: up to {gbpK(Math.max(5000, buyBox.maxLeftIn))} over.
          </p>
        </Card>

        <Card title="Lender checks" subtitle={b.directMortgage ? 'What could affect the day-1 mortgage.' : 'What could stop the refinance.'}>
          <div className="space-y-2">
            <Notice tone={b.icrCover >= b.requiredIcr ? 'success' : 'danger'}>
              Rental cover {pct(b.icrCover, 0)} at a {pct(A.refi.icrStressRate, 1)} stress rate — lender needs {pct(b.requiredIcr, 0)}.
              {b.limitedBy === 'rent' && ` The loan is capped at ${gbp(b.icrLoan)} by rent, not by value.`}
            </Notice>
            {flags.length === 0 ? (
              <Notice tone="success">No common lender red flags found.</Notice>
            ) : (
              flags.map((f) => (
                <Notice key={f} tone="warning">
                  {f}
                </Notice>
              ))
            )}
            {a.ceiling.status === 'over' && (
              <Notice tone="danger">
                ARV is above anything sold on this street. A surveyor may cap it near {gbp(a.ceiling.surveyorArv)} — see Value-add options and Evidence.
              </Notice>
            )}
          </div>
        </Card>
      </div>}

      {!needsAppraisal && offerRows.length > 0 && (
        <Card
          title="Price offer modelling report"
          subtitle={`Compare offer prices around ${deal.askingPrice ? `asking (${gbp(deal.askingPrice)})` : gbp(baseOfferPrice)} · ${b.directMortgage ? 'Direct mortgage (no refinance)' : `${b.months}-month BRR`}`}
          actions={
            <div className="w-44">
              <NumberInput
                label="Custom offer"
                kind="money"
                value={customOffer === '' ? undefined : Number(customOffer)}
                onChange={(v) => setCustomOffer(v ? String(v) : '')}
              />
            </div>
          }
        >
          <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="pb-2 font-medium">Offer</th>
                    <th className="pb-2 text-right font-medium">Offer price</th>
                    <th className="pb-2 text-right font-medium">{purchaseTaxName(A.buyer.nation)}</th>
                    <th className="pb-2 text-right font-medium">Cash left in</th>
                    <th className="pb-2 text-right font-medium">Cashflow</th>
                    <th className="pb-2 text-right font-medium">ROI %</th>
                    <th className="pb-2 text-right font-medium">Yield %</th>
                    <th className="pb-2 text-right font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {offerRows.map((r) => (
                    <tr
                      key={r.key}
                      className={r.isCurrent ? 'border-t border-line bg-teal-soft/40 font-medium' : 'border-t border-line'}
                    >
                      <td className="py-2">
                        <span className="text-ink">{r.label}</span>
                        {r.isCurrent && <Tag tone="accent" className="ml-1.5">Active</Tag>}
                      </td>
                      <td className="py-2 text-right tabular-nums">{gbp(r.offerPrice)}</td>
                      <td className="py-2 text-right tabular-nums text-muted">{gbp(r.stampDuty)}</td>
                      <td className={`py-2 text-right tabular-nums ${r.moneyLeftIn <= buyBox.maxLeftIn ? 'text-teal font-medium' : 'text-rose-700'}`}>
                        {gbp(r.moneyLeftIn)}
                      </td>
                      <td className={`py-2 text-right tabular-nums ${r.monthly >= 0 ? 'text-ink' : 'text-rose-700'}`}>
                        {gbp(r.monthly)}/mo
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {r.roiPct != null ? `${r.roiPct.toFixed(1)}%` : r.netYearly > 0 ? 'Infinite' : '—'}
                      </td>
                      <td className="py-2 text-right tabular-nums">{pct(r.grossYield, 1)}</td>
                      <td className="py-2 text-right">
                        {!r.isCurrent && (
                          <Button size="sm" variant="ghost" onClick={() => update({ purchasePrice: r.offerPrice })}>
                            Use
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="min-w-0">
              <div className="mb-1 text-xs font-medium text-muted">Offer price vs Cash left in &amp; ROI / Cashflow</div>
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <ComposedChart data={offerRows} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
                    <CartesianGrid stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="offerPrice" tickFormatter={gbpK} tick={{ fontSize: 11, fill: '#5B6660' }} stroke="#E7E5DD" />
                    <YAxis yAxisId="left" tickFormatter={gbpK} tick={{ fontSize: 11, fill: '#5B6660' }} stroke="#E7E5DD" width={54} />
                    <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#0B7A5E' }} stroke="#E7E5DD" width={42} />
                    <Tooltip
                      formatter={(val, name) => {
                        if (name === 'Cash left in') return [gbp(val), name];
                        if (name === 'Monthly cashflow') return [`${gbp(val)}/mo`, name];
                        return [`${val}%`, name];
                      }}
                      labelFormatter={(v) => `Offer price: ${gbp(v)}`}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar yAxisId="left" isAnimationActive={false} dataKey="moneyLeftIn" name="Cash left in" fill="#18221D" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="right" isAnimationActive={false} type="monotone" dataKey="roiPct" name="ROI %" stroke="#0B7A5E" strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                    <Line yAxisId="left" isAnimationActive={false} type="monotone" dataKey="monthly" name="Monthly cashflow" stroke="#84cc16" strokeWidth={2} dot={{ r: 2.5 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
