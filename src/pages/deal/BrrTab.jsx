import { useEffect, useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { calcBrr, maxOffer, modelOfferPoints, stressTests } from '../../lib/finance/deal.js';
import { MAX_REMORTGAGE_MONTHS, monthsForMode, remortgageMonths } from '../../lib/defaults.js';
import { purchaseTaxName } from '../../lib/finance/tax.js';
import { lenderFlags } from '../../lib/signals.js';
import { gbp, gbpK, pct } from '../../lib/format.js';
import { Button, Card, Notice, NumberInput, Row, Segmented, Tag, cx, verdictTone, TextButton, DataTable } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import RentAnalysis from './RentAnalysis.jsx';
import RefurbEstimator from '../../components/RefurbEstimator.jsx';
import { useStore } from '../../state/store.jsx';
import { api, serverConfigured } from '../../os/api.js';
import { CHART, SERIES } from '../../lib/chartColours.js';

const OFFER_OFFSETS = [
  { delta: -0.2, label: '−20%' },
  { delta: -0.15, label: '−15%' },
  { delta: -0.1, label: '−10%' },
  { delta: -0.05, label: '−5%' },
  { delta: 0, label: 'Asking' },
  { delta: 0.05, label: '+5%' },
];
const MODES = [
  { value: 'mortgage', label: 'Keep mortgage' },
  { value: 'remortgage', label: 'Remortgage later' },
  { value: 'refinance', label: 'Bridge or cash' },
];
const monthsText = (n) => `${n} month${n === 1 ? '' : 's'}`;

export default function BrrTab({ deal, a, update, buyBox }) {
  const { settings, setBuyBox } = useStore();
  const [showEstimator, setShowEstimator] = useState(false);
  const [showRent, setShowRent] = useState(false);
  const [customOffer, setCustomOffer] = useState('');
  const [serverBrrTargets, setServerBrrTargets] = useState(null);
  const hasServer = serverConfigured();

  useEffect(() => {
    if (!hasServer) return undefined;
    let live = true;
    api.get('/api/config/settings')
      .then((all) => {
        if (live && all?.brr_targets) setServerBrrTargets(all.brr_targets);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [hasServer]);

  const A = a.A;
  const isDirectLegacy =
    deal.purchaseMode == null &&
    deal.monthsToRefi !== undefined &&
    deal.monthsToRefi !== null &&
    deal.monthsToRefi !== '' &&
    Number(deal.monthsToRefi) === 0;
  const purchaseMode = deal.purchaseMode === 'mortgage' || isDirectLegacy ? 'mortgage' : deal.purchaseMode === 'remortgage' ? 'remortgage' : 'refinance';
  const hasExplicitMonths =
    deal.monthsToRefi !== undefined &&
    deal.monthsToRefi !== null &&
    deal.monthsToRefi !== '' &&
    Number.isFinite(Number(deal.monthsToRefi));
  const effectiveMonths =
    purchaseMode === 'mortgage' ? 0 : purchaseMode === 'remortgage' ? a.inputs.monthsToRefi || remortgageMonths(A) : hasExplicitMonths ? Math.max(0, Number(deal.monthsToRefi)) : a.inputs.monthsToRefi;

  const effectiveInputs = useMemo(
    () => ({ ...a.inputs, purchaseMode, monthsToRefi: effectiveMonths }),
    [a.inputs, purchaseMode, effectiveMonths],
  );
  const b = useMemo(() => calcBrr(effectiveInputs, A), [effectiveInputs, A]);
  const effMaxOffer = useMemo(() => maxOffer(effectiveInputs, A, buyBox.maxLeftIn), [effectiveInputs, A, buyBox.maxLeftIn]);
  const atMax = effMaxOffer > 0 ? calcBrr({ ...effectiveInputs, purchasePrice: effMaxOffer }, A) : null;
  // With the mortgage kept there is no refinance to work back from, so show the plans that have one.
  const plans = useMemo(() => {
    if (!b.directMortgage || !(b.arv > 0)) return [];
    return ['remortgage', 'refinance'].map((mode) => {
      const months = monthsForMode(mode, deal.monthsToRefi, A);
      const label = `${mode === 'remortgage' ? 'Remortgage' : A.bridging.use ? 'Bridge, then refinance' : 'Cash, then refinance'} after ${monthsText(months)}`;
      const inputs = { ...effectiveInputs, purchaseMode: mode, monthsToRefi: months, earlyRepaymentPct: Number(deal.earlyRepaymentPct) || 0 };
      return { mode, label, left: calcBrr(inputs, A).moneyLeftIn, max: maxOffer(inputs, A, buyBox.maxLeftIn) };
    });
  }, [b.directMortgage, b.arv, effectiveInputs, A, buyBox.maxLeftIn, deal.earlyRepaymentPct, deal.monthsToRefi]);
  const setMode = (mode) => update(mode === 'mortgage'
    ? { purchaseMode: mode, monthsToRefi: 0, mortgageDeposit: deal.mortgageDeposit ?? 1 - A.refi.ltv }
    : { purchaseMode: mode, monthsToRefi: monthsForMode(mode, deal.monthsToRefi, A), ...(mode === 'remortgage' ? { mortgageDeposit: deal.mortgageDeposit ?? 1 - A.refi.ltv } : {}) });
  const firstLoan = b.directMortgage ? b.refiLoan : b.bridge;
  const buysWithMortgage = purchaseMode !== 'refinance';
  const needsAppraisal = Boolean(
    deal.research && a.missing.some((k) => !(k === 'monthsToRefi' && (purchaseMode === 'mortgage' || effectiveMonths === 0))),
  );
  const stress = useMemo(() => stressTests(effectiveInputs, A, buyBox.maxLeftIn), [effectiveInputs, A, buyBox.maxLeftIn]);
  const flags = lenderFlags({ ...deal, ...effectiveInputs }).filter(
    (f) => !(b.directMortgage && f.startsWith('Under 6 months')),
  );
  const ev = deal.evidence;

  const rawTargetIrr = serverBrrTargets?.targetIrr ?? settings.brrTargets?.targetIrr ?? 0.20;
  const targetIrr = Number.isFinite(Number(rawTargetIrr)) && Number(rawTargetIrr) > 0 ? Number(rawTargetIrr) : 0.20;
  const targetIrrPct = Math.round(targetIrr * 1000) / 10;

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
    return modelOfferPoints(effectiveInputs, A, points, { holdYears: 10, targetIrr }).map((row) => ({
      ...row,
      isCurrent: Math.round(Number(deal.purchasePrice) || 0) === row.offerPrice,
    }));
  }, [baseOfferPrice, needsAppraisal, deal.askingPrice, deal.purchasePrice, customOffer, effectiveInputs, A, targetIrr]);

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <Card title="Deal inputs" info="Change any figure and everything updates.">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <div className="mb-1 text-2xs font-medium text-muted">How you buy it</div>
              <Segmented
                size="sm"
                label="How you buy it"
                value={purchaseMode}
                onChange={setMode}
                options={MODES}
              />
            </div>
            <NumberInput
              label="Purchase price"
              kind="money"
              value={deal.purchasePrice}
              onChange={(v) => update({ purchasePrice: v })}
              hint={deal.askingPrice ? `Asking ${gbp(deal.askingPrice)}` : undefined}
            />
            {buysWithMortgage && <NumberInput label="What I’m putting in (% of price)" kind="percent" min={0} max={1}
              value={deal.mortgageDeposit == null && b.price ? b.deposit/b.price : b.depositRate} onChange={v => update({ mortgageDeposit: v })}
              hint={`${gbp(b.deposit)} from you · ${gbp(firstLoan)} mortgage${deal.mortgageDeposit == null ? ' · estimate, enter your own' : ''}`} />}
            {buysWithMortgage && firstLoan > Math.min(b.icrLoan,b.price*A.refi.ltv) + 0.01 &&
              <p className="text-xs text-amber-800">Requested loan exceeds the rent or LTV limit. Estimated minimum deposit {gbp(b.price - Math.min(b.icrLoan,b.price*A.refi.ltv))}.</p>}
            <div>
              <NumberInput label="Refurb cost" kind="money" value={deal.refurbCost} onChange={(v) => update({ refurbCost: v })} hint={`+${pct(A.refurb.contingencyPct, 0)} contingency added`} />
              <TextButton className="mt-1" onClick={() => setShowEstimator((s) => !s)}>
                {showEstimator ? 'Hide estimator' : 'Estimate works'}
              </TextButton>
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
            <NumberInput label="Bedrooms" value={deal.beds} onChange={(v) => update({ beds: Math.round(v) })} min={0} max={20} step={1} />
            <NumberInput label="Bathrooms" value={deal.baths} onChange={(v) => update({ baths: Math.round(v) })} min={0} max={20} step={1} />
            <div>
              <NumberInput
                label={a.strategyIncome ? 'Long-let rent per month' : 'Rent per month'}
                kind="money"
                value={deal.rent}
                onChange={(v) => update({ rent: v, estimated: { ...deal.estimated, rent: false } })}
                hint={a.strategyIncome
                  ? `${a.strategyIncome.strategy === 'hmo' ? 'HMO' : 'SA'} income ${gbp(a.inputs.rent)}/mo is used (Strategy tab); lender counts ${gbp(b.refiRent)}/mo`
                  : deal.estimated?.rent ? 'Estimated — check local asking rents' : undefined}
              />
              {hasServer && <TextButton className="mt-1" onClick={() => setShowRent((s) => !s)}>{showRent ? 'Hide rent estimate' : 'Estimate rent'}</TextButton>}
            </div>
            {purchaseMode !== 'mortgage' && (
              <NumberInput
                label="Months to refinance"
                value={purchaseMode === 'remortgage' ? effectiveMonths : deal.monthsToRefi}
                onChange={(v) => update({ monthsToRefi: v })}
                min={purchaseMode === 'remortgage' ? 1 : 0}
                max={purchaseMode === 'remortgage' ? MAX_REMORTGAGE_MONTHS : 24}
                suffix="mo"
                hint={effectiveMonths < 6 ? 'Most lenders want 6 months’ ownership first' : 'From buying to the new mortgage'}
              />
            )}
            {purchaseMode === 'remortgage' && (
              <NumberInput label="Early repayment charge" kind="percent" min={0} max={1} value={Number(deal.earlyRepaymentPct) || 0}
                onChange={(v) => update({ earlyRepaymentPct: v })} hint={b.exitCharge > 0 ? `${gbp(b.exitCharge)} to leave the first mortgage` : 'Check the first mortgage has none, or add it'} />
            )}
            <NumberInput label="Money to leave in" kind="money" min={0} value={buyBox.maxLeftIn} onChange={(v) => setBuyBox({ maxLeftIn: Number(v) || 0 })}
              hint="Your target on every deal" />
            {deal.tenure === 'leasehold' ? (
              <NumberInput label="Service charge and ground rent" kind="money" suffix="/mo" value={deal.serviceCharge} onChange={(v) => update({ serviceCharge: v })} />
            ) : (
              <div className={cx('rounded-lg bg-paper px-3 py-2 text-xs text-muted', buysWithMortgage && 'sm:col-span-2')}>
                {b.directMortgage
                  ? `Mortgage from day 1 · ${pct(b.price ? b.refiLoan/b.price : 0, 1)} LTV at ${pct(A.refi.rate, 1)}${A.refi.productFeePct ? ` · ${pct(A.refi.productFeePct, 1)} arrangement fee` : ''} · no bridge or refinance fees.`
                  : purchaseMode === 'remortgage' ? `First mortgage at ${pct(A.refi.rate, 1)}, then ${pct(A.refi.ltv, 0)} of the value after works at the same rate. It is taken as empty for ${monthsText(b.emptyMonths)}${b.letMonths > 0 ? `, then let for ${monthsText(b.letMonths)}. Profit from that rent is not counted` : ''}.`
                  : !A.bridging.use ? `Bought with cash · refinance ${pct(A.refi.ltv, 0)} LTV at ${pct(A.refi.rate, 1)}.`
                  : `Bridging ${pct(A.bridging.ltv, 0)} at ${pct(A.bridging.monthlyRate, 2)}/mo · refinance ${pct(A.refi.ltv, 0)} LTV at ${pct(A.refi.rate, 1)}.`}{' '}
                <a href="#/assumptions" className="font-medium text-brand hover:underline">
                  Change
                </a>
              </div>
            )}
          </div>
          {showRent && <div className="mt-5 border-t border-line pt-4"><RentAnalysis deal={deal} update={update} onUsed={() => setShowRent(false)} /></div>}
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

        {needsAppraisal ? <Card title="Before modelling returns" info="Complete the deal inputs to see your cashflow, maximum offer and stress test.">
          <ul className="space-y-2 text-sm text-brand">
            <li><a href={'#/deal/'+deal.id+'/evidence'}>Check local sold prices and the EPC</a></li>
            <li><a href="#/rents">Compare asking rents</a></li>
            <li><a href={'#/deal/'+deal.id+'/viewing'}>Plan a viewing</a></li>
          </ul>
        </Card> : <Card title="Cash waterfall" subtitle={`${A.buyer.type === 'company' ? 'Limited company' : 'Personal'} purchase · ${b.directMortgage ? 'mortgage kept' : `${purchaseMode === 'remortgage' ? 'remortgage' : 'refinance'} after ${monthsText(b.months)}`}`}>
          {b.directMortgage ? (
            <>
              <Row
                label={`Deposit (${pct(b.price > 0 ? 1 - b.refiLoan / b.price : 1 - A.refi.ltv, 0)})`}
                value={gbp(b.deposit)}
                hint={`${gbpK(b.refiLoan)} day-1 mortgage${b.refiLoan > b.icrLoan ? ' · check rent cover' : b.limitedBy === 'rent' ? ' · capped by rent' : ''}`}
                tone={b.limitedBy === 'rent' ? 'warning' : undefined}
              />
              <Row label={purchaseTaxName(A.buyer.nation)} value={gbp(b.stampDuty)} hint={A.buyer.type === 'company' || A.buyer.ownsOtherHome ? 'incl. surcharge' : undefined} />
              <Row label="Legals, survey and fees" value={gbp(b.purchaseFees)} />
              {b.works > 0 && <Row label="Refurb with contingency" value={gbp(b.works)} />}
              {b.mortgageFee > 0 && <Row label={`Mortgage arrangement fee (${pct(A.refi.productFeePct, 1)})`} value={gbp(b.mortgageFee)} />}
              <Row label="Total cash in" value={gbp(b.cashIn)} strong />
              <Row label="Money left in" value={gbp(b.moneyLeftIn)} strong hint="No refinance — deposit and fees stay in" />
              <Row
                label="Equity after works"
                value={gbp(b.equityAfterRefi)}
                hint={`${gbpK(b.arv || b.price)} value − ${gbpK(b.refiLoan)} loan`}
                tone="success"
              />
            </>
          ) : (
            <>
              <Row label={b.bridge > 0 ? `Deposit (${pct(b.deposit / b.price, 0)})` : 'Purchase (cash)'} value={gbp(b.deposit)} hint={purchaseMode === 'remortgage' ? `${gbpK(b.bridge)} first mortgage` : undefined} />
              <Row label={purchaseTaxName(A.buyer.nation)} value={gbp(b.stampDuty)} hint={A.buyer.type === 'company' || A.buyer.ownsOtherHome ? 'incl. surcharge' : undefined} />
              <Row label="Legals, survey and fees" value={gbp(b.purchaseFees)} />
              {b.bridge > 0 && <Row label={purchaseMode === 'remortgage' ? 'Mortgage interest while empty' : 'Bridging fees and interest'} value={gbp(b.bridgeFees + b.bridgeInterest)} hint={purchaseMode === 'remortgage' ? monthsText(b.emptyMonths) : `${gbpK(b.bridge)} loan`} />}
              {b.mortgageFee > 0 && <Row label={`First mortgage fee (${pct(A.refi.productFeePct, 1)})`} value={gbp(b.mortgageFee)} />}
              <Row label="Refurb with contingency" value={gbp(b.works)} />
              <Row label="Holding costs" value={gbp(b.holding)} hint={monthsText(b.emptyMonths)} />
              {b.letShortfall > 0 && <Row label="Rent shortfall until the remortgage" value={gbp(b.letShortfall)} hint={monthsText(b.letMonths)} tone="warning" />}
              <Row label="Total cash in" value={gbp(b.cashIn)} strong />
              <Row label={`Refinance at ${pct(A.refi.ltv, 0)} of ${gbpK(b.arv)}`} value={gbp(b.refiLoan)} hint={b.limitedBy === 'rent' ? 'capped by rent' : undefined} tone={b.limitedBy === 'rent' ? 'warning' : undefined} />
              {b.bridge > 0 && <Row label={purchaseMode === 'remortgage' ? 'Repay first mortgage' : 'Repay bridge'} value={gbp(-b.bridge)} />}
              {b.exitCharge > 0 && <Row label="Early repayment charge" value={gbp(-b.exitCharge)} />}
              <Row label="Refinance fees" value={gbp(-b.refiFees)} />
              <Row label="Cash back at refinance" value={gbp(b.released)} tone="success" />
              <Row label="Money left in" value={gbp(b.moneyLeftIn)} strong tone={b.moneyLeftIn <= buyBox.maxLeftIn ? 'success' : 'danger'} />
            </>
          )}
          {b.directMortgage ? (
            <div className="mt-3 space-y-2 rounded-lg bg-paper px-3 py-2 text-sm text-ink/80">
              <p>You keep the first mortgage, so nothing is borrowed against the {gbpK(b.arv || b.price)} value and no cash comes back. There is no max offer without a refinance.</p>
              {plans.map((p) => (
                <div key={p.mode} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
                  <span><span className="block font-medium text-ink">{p.label}</span>
                    <span className="tabular-nums">{gbp(p.left)} left in · max offer {p.max ? gbp(p.max) : 'not achievable'}</span></span>
                  <Button size="sm" onClick={() => setMode(p.mode)}>Use this plan</Button>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-3 space-y-1 rounded-lg bg-paper px-3 py-2 text-sm text-ink/80">
              <div>
                Max offer for ≤ {gbpK(buyBox.maxLeftIn)} left in: <strong className="tabular-nums">{effMaxOffer ? gbp(effMaxOffer) : 'not achievable at these numbers'}</strong>
                {effMaxOffer > 0 && deal.purchasePrice !== effMaxOffer && (
                  <Button size="sm" variant="ghost" className="ml-2" onClick={() => update({ purchasePrice: effMaxOffer })}>
                    Use as purchase price
                  </Button>
                )}
              </div>
              {atMax && <p className="text-xs tabular-nums text-muted">At that price: {gbp(atMax.cashIn)} in, {gbp(atMax.released)} back, {gbp(atMax.moneyLeftIn)} left in.</p>}
              {atMax && b.months < 6 && <p className="text-xs text-amber-800">This needs a lender who will use the new value after {monthsText(b.months)}. Most want 6.</p>}
            </div>
          )}
        </Card>}
      </div>

      {!needsAppraisal && <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <Card title="Stress test" info="Does the deal survive when things go wrong?">
          <DataTable flush>
            <thead>
              <tr>
                <th>Scenario</th>
                <th className="text-right">Left in</th>
                <th className="text-right">Cashflow</th>
                <th className="text-right">Verdict</th>
              </tr>
            </thead>
            <tbody>
              {stress.map((s) => (
                <tr key={s.id}>
                  <td className="text-ink/80">{s.label}</td>
                  <td className="text-right tabular-nums">{gbpK(s.moneyLeftIn)}</td>
                  <td className="text-right tabular-nums">{gbpK(s.monthly)}/mo</td>
                  <td className="text-right">
                    <Tag tone={verdictTone(s.verdict)}>{{ works: 'Works', tight: 'Tight', fails: 'Fails' }[s.verdict]}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
          <p className="mt-3 text-xs text-muted">
            Works: within target and cash positive. Tight: up to {gbpK(Math.max(5000, buyBox.maxLeftIn))} over.
          </p>
        </Card>

        <Card title="Lender checks" subtitle={b.directMortgage ? 'What could affect the mortgage.' : 'What could stop the refinance.'}>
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
          subtitle={`Compare offer prices around ${deal.askingPrice ? `asking (${gbp(deal.askingPrice)})` : gbp(baseOfferPrice)} · ${b.directMortgage ? 'mortgage kept' : `refinance after ${monthsText(b.months)}`} · Target IRR ≥ ${targetIrrPct}%`}
          actions={
            <div className="flex flex-wrap items-end gap-2">
              <Tag tone="accent" title="Configured in Settings › Rules and thresholds">
                Target IRR {targetIrrPct}%
              </Tag>
              <div className="w-44">
                <NumberInput
                  label="Custom offer"
                  kind="money"
                  value={customOffer === '' ? undefined : Number(customOffer)}
                  onChange={(v) => setCustomOffer(v ? String(v) : '')}
                />
              </div>
            </div>
          }
        >
          <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <div className="overflow-x-auto">
              <DataTable flush className="min-w-[600px]">
                <thead>
                  <tr>
                    <th>Offer</th>
                    <th className="text-right">Offer price</th>
                    <th className="text-right">{purchaseTaxName(A.buyer.nation)}</th>
                    <th className="text-right">Cash left in</th>
                    <th className="text-right">Cashflow</th>
                    <th className="text-right">ROI %</th>
                    <th className="text-right" title="10-year annualised IRR on equity left in, including net sale proceeds at year 10">10y IRR</th>
                    <th className="text-right">Yield %</th>
                    <th className="text-right" />
                  </tr>
                </thead>
                <tbody>
                  {offerRows.map((r) => (
                    <tr
                      key={r.key}
                      className={r.isCurrent ? 'bg-brand-soft/40 font-medium' : ''}
                    >
                      <td>
                        <span className="text-ink">{r.label}</span>
                        {r.isCurrent && <Tag tone="accent" className="ml-1.5">Active</Tag>}
                      </td>
                      <td className="text-right tabular-nums">{gbp(r.offerPrice)}</td>
                      <td className="text-right tabular-nums text-muted">{gbp(r.stampDuty)}</td>
                      <td className={`py-2 text-right tabular-nums ${r.moneyLeftIn <= buyBox.maxLeftIn ? 'text-emerald-700 font-medium' : 'text-rose-700'}`}>
                        {gbp(r.moneyLeftIn)}
                      </td>
                      <td className={`py-2 text-right tabular-nums ${r.monthly>= 0 ? 'text-ink' : 'text-rose-700'}`}>
                        {gbp(r.monthly)}/mo
                      </td>
                      <td className="text-right tabular-nums">
                        {r.roiPct != null ? `${r.roiPct.toFixed(1)}%` : r.netYearly > 0 ? 'Infinite' : '—'}
                      </td>
                      <td
                        className={cx(
                          'text-right tabular-nums',
                          r.irrInfinite || r.meetsTargetIrr
                            ? 'font-medium text-emerald-700'
                            : r.irrPct != null
                              ? 'text-rose-700'
                              : 'text-muted',
                        )}
                      >
                        {r.irrInfinite ? 'Infinite' : r.irrPct != null ? `${r.irrPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="text-right tabular-nums">{pct(r.grossYield, 1)}</td>
                      <td className="text-right">
                        {!r.isCurrent && (
                          <Button size="sm" variant="ghost" onClick={() => update({ purchasePrice: r.offerPrice })}>
                            Use
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>

            <div className="min-w-0">
              <div className="mb-1 text-xs font-medium text-muted">Offer price vs Cash left in, ROI &amp; 10y IRR</div>
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <ComposedChart data={offerRows} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
                    <CartesianGrid stroke={CHART.grid} vertical={false} />
                    <XAxis dataKey="offerPrice" tickFormatter={gbpK} tick={{ fontSize: 11, fill: CHART.axis }} stroke={CHART.grid} />
                    <YAxis yAxisId="left" tickFormatter={gbpK} tick={{ fontSize: 11, fill: CHART.axis }} stroke={CHART.grid} width={54} />
                    <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: CHART.axis }} stroke={CHART.grid} width={42} />
                    <Tooltip
                      content={
                        <ChartTooltip
                          formatter={(val, name) => {
                            if (name === 'Cash left in') return [gbp(val), name];
                            if (name === 'Monthly cashflow') return [`${gbp(val)}/mo`, name];
                            return [`${val}%`, name];
                          }}
                          labelFormatter={(v) => `Offer price: ${gbp(v)}`}
                        />
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine
                      yAxisId="right"
                      y={targetIrrPct}
                      stroke="#D97706"
                      strokeDasharray="3 3"
                      label={{ value: `Target ${targetIrrPct}%`, position: 'insideTopRight', fill: CHART.checkText, fontSize: 10 }}
                    />
                    <Bar yAxisId="left" isAnimationActive={false} dataKey="moneyLeftIn" name="Cash left in" fill={CHART.ink} radius={[3, 3, 0, 0]} />
                    <Line yAxisId="right" isAnimationActive={false} type="monotone" dataKey="roiPct" name="ROI %" stroke={CHART.out} strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                    <Line yAxisId="right" isAnimationActive={false} type="monotone" dataKey="irrPct" name="10y IRR %" stroke={SERIES[3]} strokeDasharray="4 3" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                    <Line yAxisId="left" isAnimationActive={false} type="monotone" dataKey="monthly" name="Monthly cashflow" stroke={SERIES[1]} strokeWidth={2} dot={{ r: 2.5 }} />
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
