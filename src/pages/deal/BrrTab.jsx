import { useEffect, useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { calcBrr, maxOffer, modelOfferPoints, stressTests } from '../../lib/finance/deal.js';
import { purchaseTaxName } from '../../lib/finance/tax.js';
import { lenderFlags } from '../../lib/signals.js';
import { gbp, gbpK, pct } from '../../lib/format.js';
import { Button, Card, Notice, NumberInput, Row, Segmented, Tag, cx, verdictTone } from '../../components/ui.jsx';
import RefurbEstimator from '../../components/RefurbEstimator.jsx';
import { useStore } from '../../state/store.jsx';
import { api, serverConfigured } from '../../os/api.js';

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
  const purchaseMode = deal.purchaseMode === 'mortgage' || isDirectLegacy ? 'mortgage' : 'refinance';
  const hasExplicitMonths =
    deal.monthsToRefi !== undefined &&
    deal.monthsToRefi !== null &&
    deal.monthsToRefi !== '' &&
    Number.isFinite(Number(deal.monthsToRefi));
  const effectiveMonths =
    purchaseMode === 'mortgage' ? 0 : hasExplicitMonths ? Math.max(0, Number(deal.monthsToRefi)) : a.inputs.monthsToRefi;

  const effectiveInputs = useMemo(
    () => ({ ...a.inputs, purchaseMode, monthsToRefi: effectiveMonths }),
    [a.inputs, purchaseMode, effectiveMonths],
  );
  const b = useMemo(() => calcBrr(effectiveInputs, A), [effectiveInputs, A]);
  const effMaxOffer = useMemo(() => maxOffer(effectiveInputs, A, buyBox.maxLeftIn), [effectiveInputs, A, buyBox.maxLeftIn]);
  const refiCompare = useMemo(() => {
    if (!b.directMortgage || !(b.arv > b.price)) return null;
    const refiInputs = { ...effectiveInputs, purchaseMode: 'refinance', monthsToRefi: 6 };
    const refi1mInputs = { ...effectiveInputs, purchaseMode: 'refinance', monthsToRefi: 1 };
    return {
      brr1m: calcBrr(refi1mInputs, A),
      max1m: maxOffer(refi1mInputs, A, buyBox.maxLeftIn),
      brr6m: calcBrr(refiInputs, A),
      max6m: maxOffer(refiInputs, A, buyBox.maxLeftIn),
    };
  }, [b.directMortgage, b.arv, b.price, effectiveInputs, A, buyBox.maxLeftIn]);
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
              <div className="mb-1 text-[11px] font-medium text-muted">Purchase financing mode</div>
              <Segmented
                size="sm"
                label="Purchase financing mode"
                value={purchaseMode}
                onChange={(mode) => {
                  if (mode === 'mortgage') {
                    update({ purchaseMode: 'mortgage', monthsToRefi: 0, mortgageDeposit: deal.mortgageDeposit ?? 1 - A.refi.ltv });
                  } else {
                    update({ purchaseMode: 'refinance', monthsToRefi: deal.monthsToRefi > 0 ? deal.monthsToRefi : 6 });
                  }
                }}
                options={[
                  { value: 'mortgage', label: 'Buy with mortgage directly' },
                  { value: 'refinance', label: 'Bridge / cash, then refinance later' },
                ]}
              />
            </div>
            <NumberInput
              label="Purchase price"
              kind="money"
              value={deal.purchasePrice}
              onChange={(v) => update({ purchasePrice: v })}
              hint={deal.askingPrice ? `Asking ${gbp(deal.askingPrice)}` : undefined}
            />
            {b.directMortgage && <NumberInput label="My deposit" kind="percent" min={0} max={1}
              value={deal.mortgageDeposit == null && b.price ? b.deposit/b.price : b.depositRate} onChange={v => update({ mortgageDeposit: v })}
              hint={`${gbp(b.deposit)} cash · ${gbp(b.refiLoan)} mortgage`} />}
            {b.directMortgage && b.refiLoan > Math.min(b.icrLoan,b.price*A.refi.ltv) + 0.01 &&
              <p className="text-xs text-amber-800">Requested loan exceeds the rent or LTV limit. Estimated minimum deposit {gbp(b.price - Math.min(b.icrLoan,b.price*A.refi.ltv))}.</p>}
            <div>
              <NumberInput label="Refurb cost" kind="money" value={deal.refurbCost} onChange={(v) => update({ refurbCost: v })} hint={`+${pct(A.refurb.contingencyPct, 0)} contingency added`} />
              <button type="button" className="mt-1 text-xs font-medium text-brand hover:underline" onClick={() => setShowEstimator((s) => !s)}>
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
            {purchaseMode === 'refinance' && (
              <NumberInput
                label="Months to refinance"
                value={deal.monthsToRefi}
                onChange={(v) => update({ monthsToRefi: v })}
                min={0}
                max={24}
                suffix="mo"
                hint={effectiveMonths === 0 ? '0 months bridge (immediate refinance)' : 'Length of bridge / refurb before refinance'}
              />
            )}
            {deal.tenure === 'leasehold' ? (
              <NumberInput label="Service charge and ground rent" kind="money" suffix="/mo" value={deal.serviceCharge} onChange={(v) => update({ serviceCharge: v })} />
            ) : (
              <div className={cx('rounded-lg bg-paper px-3 py-2 text-xs text-muted', purchaseMode === 'mortgage' && 'sm:col-span-2')}>
                {b.directMortgage
                  ? `Direct mortgage from day 1 · ${pct(b.price ? b.refiLoan/b.price : 0, 1)} LTV at ${pct(A.refi.rate, 1)}${A.refi.productFeePct ? ` · ${pct(A.refi.productFeePct, 1)} arrangement fee` : ''} · no bridge or refinance fees.`
                  : `Bridging ${pct(A.bridging.ltv, 0)} at ${pct(A.bridging.monthlyRate, 2)}/mo · refinance ${pct(A.refi.ltv, 0)} LTV at ${pct(A.refi.rate, 1)}.`}{' '}
                <a href="#/assumptions" className="font-medium text-brand hover:underline">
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

        {needsAppraisal ? <Card title="Before modelling returns" info="Complete the deal inputs to see your cashflow, maximum offer and stress test.">
          <ul className="space-y-2 text-sm text-brand">
            <li><a href={'#/deal/'+deal.id+'/evidence'}>Check local sold prices and the EPC →</a></li>
            <li><a href="#/rents">Compare asking rents →</a></li>
            <li><a href={'#/deal/'+deal.id+'/viewing'}>Plan a viewing →</a></li>
          </ul>
        </Card> : <Card title="Cash waterfall" subtitle={`${A.buyer.type === 'company' ? 'Limited company' : 'Personal'} purchase · ${b.directMortgage ? 'Direct mortgage (day 1)' : `${b.months}-month refurb`}`}>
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
          {b.directMortgage ? (
            <div className="mt-3 space-y-2 rounded-lg bg-paper px-3 py-2 text-xs text-ink/80">
              <p>
                Day-1 BTL mortgages lend on purchase price (not ARV) with no refinance, so all{' '}
                <strong className="tabular-nums">{gbp(b.cashIn)}</strong> stays in as equity (no-refi max offer for ≤{' '}
                {gbpK(buyBox.maxLeftIn)} left in is{' '}
                <strong className="tabular-nums">{effMaxOffer ? gbp(effMaxOffer) : 'not achievable'}</strong>).
              </p>
              {refiCompare && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                  <span>
                    Refinance comparison ({gbpK(b.arv)} ARV): after 1 mo, cash back{' '}
                    <strong className="tabular-nums">{gbp(refiCompare.brr1m.released)}</strong> · max offer{' '}
                    <strong className="tabular-nums">{refiCompare.max1m ? gbp(refiCompare.max1m) : '—'}</strong> (or after 6 mo:{' '}
                    <strong className="tabular-nums">{refiCompare.max6m ? gbp(refiCompare.max6m) : '—'}</strong>).
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => update({ purchaseMode: 'refinance', monthsToRefi: 1 })}>
                      Switch to 1-mo refinance
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => update({ purchaseMode: 'refinance', monthsToRefi: 6 })}>
                      Switch to 6-mo refinance
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-3 rounded-lg bg-paper px-3 py-2 text-sm text-ink/80">
              Max offer for ≤ {gbpK(buyBox.maxLeftIn)} left in: <strong className="tabular-nums">{effMaxOffer ? gbp(effMaxOffer) : 'not achievable at these numbers'}</strong>
              {effMaxOffer > 0 && deal.purchasePrice !== effMaxOffer && (
                <Button size="sm" variant="ghost" className="ml-2" onClick={() => update({ purchasePrice: effMaxOffer })}>
                  Use as purchase price
                </Button>
              )}
            </div>
          )}
        </Card>}
      </div>

      {!needsAppraisal && <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <Card title="Stress test" info="Does the deal survive when things go wrong?">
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
          subtitle={`Compare offer prices around ${deal.askingPrice ? `asking (${gbp(deal.askingPrice)})` : gbp(baseOfferPrice)} · ${b.directMortgage ? 'Direct mortgage (day 1)' : `${b.months}-month BRR`} · Target IRR ≥ ${targetIrrPct}%`}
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
              <table className="w-full min-w-[600px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted">
                    <th className="pb-2 font-medium">Offer</th>
                    <th className="pb-2 text-right font-medium">Offer price</th>
                    <th className="pb-2 text-right font-medium">{purchaseTaxName(A.buyer.nation)}</th>
                    <th className="pb-2 text-right font-medium">Cash left in</th>
                    <th className="pb-2 text-right font-medium">Cashflow</th>
                    <th className="pb-2 text-right font-medium">ROI %</th>
                    <th className="pb-2 text-right font-medium" title="10-year annualised IRR on equity left in, including net sale proceeds at year 10">10y IRR</th>
                    <th className="pb-2 text-right font-medium">Yield %</th>
                    <th className="pb-2 text-right font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {offerRows.map((r) => (
                    <tr
                      key={r.key}
                      className={r.isCurrent ? 'border-t border-line bg-brand-soft/40 font-medium' : 'border-t border-line'}
                    >
                      <td className="py-2">
                        <span className="text-ink">{r.label}</span>
                        {r.isCurrent && <Tag tone="accent" className="ml-1.5">Active</Tag>}
                      </td>
                      <td className="py-2 text-right tabular-nums">{gbp(r.offerPrice)}</td>
                      <td className="py-2 text-right tabular-nums text-muted">{gbp(r.stampDuty)}</td>
                      <td className={`py-2 text-right tabular-nums ${r.moneyLeftIn <= buyBox.maxLeftIn ? 'text-emerald-700 font-medium' : 'text-rose-700'}`}>
                        {gbp(r.moneyLeftIn)}
                      </td>
                      <td className={`py-2 text-right tabular-nums ${r.monthly >= 0 ? 'text-ink' : 'text-rose-700'}`}>
                        {gbp(r.monthly)}/mo
                      </td>
                      <td className="py-2 text-right tabular-nums">
                        {r.roiPct != null ? `${r.roiPct.toFixed(1)}%` : r.netYearly > 0 ? 'Infinite' : '—'}
                      </td>
                      <td
                        className={cx(
                          'py-2 text-right tabular-nums',
                          r.irrInfinite || r.meetsTargetIrr
                            ? 'font-medium text-brand'
                            : r.irrPct != null
                              ? 'text-rose-700'
                              : 'text-muted',
                        )}
                      >
                        {r.irrInfinite ? 'Infinite' : r.irrPct != null ? `${r.irrPct.toFixed(1)}%` : '—'}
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
              <div className="mb-1 text-xs font-medium text-muted">Offer price vs Cash left in, ROI &amp; 10y IRR</div>
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <ComposedChart data={offerRows} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
                    <CartesianGrid stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="offerPrice" tickFormatter={gbpK} tick={{ fontSize: 11, fill: '#5B6660' }} stroke="#E7E5DD" />
                    <YAxis yAxisId="left" tickFormatter={gbpK} tick={{ fontSize: 11, fill: '#5B6660' }} stroke="#E7E5DD" width={54} />
                    <YAxis yAxisId="right" orientation="right" tickFormatter={(v) => `${v}%`} tick={{ fontSize: 11, fill: '#64707D' }} stroke="#E7E5DD" width={42} />
                    <Tooltip
                      formatter={(val, name) => {
                        if (name === 'Cash left in') return [gbp(val), name];
                        if (name === 'Monthly cashflow') return [`${gbp(val)}/mo`, name];
                        return [`${val}%`, name];
                      }}
                      labelFormatter={(v) => `Offer price: ${gbp(v)}`}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine
                      yAxisId="right"
                      y={targetIrrPct}
                      stroke="#D97706"
                      strokeDasharray="3 3"
                      label={{ value: `Target ${targetIrrPct}%`, position: 'insideTopRight', fill: '#B45309', fontSize: 10 }}
                    />
                    <Bar yAxisId="left" isAnimationActive={false} dataKey="moneyLeftIn" name="Cash left in" fill="#18221D" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="right" isAnimationActive={false} type="monotone" dataKey="roiPct" name="ROI %" stroke="#C2410C" strokeWidth={2.5} dot={{ r: 3 }} connectNulls />
                    <Line yAxisId="right" isAnimationActive={false} type="monotone" dataKey="irrPct" name="10y IRR %" stroke="#7C3AED" strokeDasharray="4 3" strokeWidth={2} dot={{ r: 3 }} connectNulls />
                    <Line yAxisId="left" isAnimationActive={false} type="monotone" dataKey="monthly" name="Monthly cashflow" stroke="#2F6FB3" strokeWidth={2} dot={{ r: 2.5 }} />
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
