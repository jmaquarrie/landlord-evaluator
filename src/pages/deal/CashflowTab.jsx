import { useMemo } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { breakEvenRent, calcBrr, holdYear, project } from '../../lib/finance/deal.js';
import { gbp, gbpK, pct } from '../../lib/format.js';
import { Card, Metric, NumberInput, Segmented, cx, TextButton } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { CHART } from '../../lib/chartColours.js';

function BarRow({ label, value, max, tone = 'cost' }) {
  const width = max > 0 ? Math.min(100, (Math.abs(value) / max) * 100) : 0;
  const color = { income: 'bg-emerald-600', cost: 'bg-rose-400', net: value >= 0 ? 'bg-emerald-600' : 'bg-rose-600' }[tone];
  return (
    <div className="grid grid-cols-[minmax(0,170px)_minmax(0,1fr)_88px] items-center gap-3 py-1.5 text-sm">
      <span className={tone === 'net' ? 'font-semibold text-ink' : 'text-muted'}>{label}</span>
      <div className="h-2 rounded-sm bg-paper">
        <div className={cx('h-2 rounded-sm', color)} style={{ width: `${width}%` }} />
      </div>
      <span className={cx('text-right tabular-nums', tone === 'net' && 'font-semibold', tone === 'net' && value < 0 && 'text-rose-700')}>{gbp(value)}</span>
    </div>
  );
}

export default function CashflowTab({ deal, a, update }) {
  const A = a.A;
  const isDirectInput = deal.monthsToRefi !== undefined && deal.monthsToRefi !== null && deal.monthsToRefi !== '' && Number(deal.monthsToRefi) === 0;
  const inputs = useMemo(
    () => (isDirectInput ? { ...a.inputs, monthsToRefi: 0 } : a.inputs),
    [a.inputs, isDirectInput],
  );
  const brr = useMemo(() => (inputs.monthsToRefi === 0 ? calcBrr(inputs, A) : a.brr), [inputs, A, a.brr]);
  const y = useMemo(
    () =>
      inputs.monthsToRefi === 0
        ? holdYear({ monthlyRent: inputs.rent, loan: brr.refiLoan, balance: brr.refiLoan, rate: A.refi.rate, A, serviceCharge: inputs.serviceCharge })
        : a.y1,
    [inputs, brr, A, a.y1],
  );
  const m = (v) => v / 12;
  const overrides = deal.overrides || {};
  const setOverride = (section, patch) => update({ overrides: { ...overrides, [section]: { ...(overrides[section] || {}), ...patch } } });
  const chart = useMemo(
    () => project(inputs, A, { years: 25 }).rows.slice(1).map((r) => ({ year: `Y${r.year}`, cashflow: Math.round(r.cashflow) })),
    [inputs, A],
  );
  const left = brr.moneyLeftIn;
  const breakEven = useMemo(() => breakEvenRent(inputs, A), [inputs, A]);
  const duringWorks = brr.months > 0 ? (brr.holding + brr.bridgeInterest) / brr.months : 0;

  const lines = [
    ['Voids', -y.voids],
    [a.strategyIncome?.strategy === 'sa' ? 'Platform, management and cleaning' : 'Letting and management', -y.management],
    ['Maintenance', -y.maintenance],
    ['Insurance', -y.insurance],
    [a.strategyIncome ? 'Bills, licensing and compliance' : 'Compliance and licensing', -y.compliance],
    ...(y.serviceCharge ? [['Service charge and ground rent', -y.serviceCharge]] : []),
    [A.refi.repayment === 'repayment' ? 'Mortgage payment' : 'Mortgage interest', -y.debtService],
    [A.buyer.type === 'company' ? 'Corporation tax' : 'Income tax (Section 24)', -y.tax],
  ];

  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="Who owns it"
          value={A.buyer.type}
          onChange={(v) => setOverride('buyer', { type: v })}
          options={[
            { value: 'company', label: 'Ltd company' },
            { value: 'individual', label: 'Personal' },
          ]}
        />
        <Segmented
          label="Mortgage type"
          value={A.refi.repayment}
          onChange={(v) => setOverride('refi', { repayment: v })}
          options={[
            { value: 'interest_only', label: 'Interest only' },
            { value: 'repayment', label: 'Repayment' },
          ]}
        />
        {(overrides.buyer || overrides.refi?.repayment) && (
          <TextButton onClick={() => update({ overrides: { ...overrides, buyer: undefined, refi: undefined } })}>
            Use my default settings
          </TextButton>
        )}
        <span className="text-xs text-muted">Applies to this deal only, including stamp duty and lender checks.</span>
      </div>

      <div className="grid gap-3 sm:gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
        <Card
          title="Where each month's rent goes"
          subtitle={`${brr.directMortgage ? 'Direct mortgage (no refinance)' : 'After refinance'}, year 1 · ${A.buyer.type === 'company' ? 'limited company' : 'personal ownership'}`}
        >
          <BarRow label="Rent" value={m(y.gross)} max={m(y.gross)} tone="income" />
          {lines.map(([label, v]) => (
            <BarRow key={label} label={label} value={m(v)} max={m(y.gross)} />
          ))}
          <div className="mt-1 border-t border-line pt-1">
            <BarRow label="Net to you" value={m(y.net)} max={m(y.gross)} tone="net" />
          </div>
          {A.buyer.type === 'individual' && (
            <p className="mt-3 text-xs text-muted">
              Mortgage interest gets a {A.buyer.propertyRates2027 ? '22' : '20'}% tax credit.
            </p>
          )}
        </Card>

        <div className="space-y-3 sm:space-y-4">
          <Card title="Quick what-if">
            <div className="grid gap-3">
              {a.strategyIncome ? (
                <p className="text-sm text-muted">
                  Income {gbp(a.inputs.rent)}/mo from the {a.strategyIncome.strategy === 'hmo' ? 'room rents' : 'nightly rate'}.{' '}
                  <a href={`#/deal/${deal.id}/strategy`} className="font-medium text-brand hover:underline">Change</a>
                </p>
              ) : (
                <NumberInput label="Rent per month" kind="money" value={deal.rent} onChange={(v) => update({ rent: v })} />
              )}
              <NumberInput label="Mortgage rate" kind="percent" value={A.refi.rate} onChange={(v) => setOverride('refi', { rate: v })} />
            </div>
          </Card>
          <div className="grid grid-cols-2 gap-3">
            <Metric label="In your pocket" value={`${gbpK(m(y.net))}/mo`} tone={y.net >= 0 ? 'success' : 'danger'} />
            <Metric label="Per year" value={gbpK(y.net)} />
            <Metric
              label={`Return on ${gbpK(Math.max(0, left))} left in`}
              value={left <= 0 ? (y.net > 0 ? 'Infinite' : '—') : pct(y.net / left, 0)}
              hint={left <= 0 ? 'All your cash came back' : 'Cash-on-cash'}
            />
            <Metric label="Break-even rent" value={`${gbpK(breakEven)}/mo`} hint={`${pct(1 - breakEven / (inputs.rent || 1), 0)} headroom`} />
          </div>
          <div className="panel-inset px-4 py-3 text-sm text-muted">
            {brr.directMortgage
              ? 'Direct mortgage (no refinance): mortgage starts on day 1 with no bridging interest or holding period.'
              : <>During works: about <strong className="text-ink">{gbp(duringWorks)}/mo</strong> in holding costs{brr.bridge > 0 && (brr.purchaseMode === 'remortgage' ? ' and mortgage interest' : ' and bridging interest (rolled up into the bridge)')}. It's already counted in money left in.</>}
          </div>
        </div>
      </div>

      <Card title="After-tax cashflow by year" subtitle={`Rent +${pct(A.growth.rent, 1)}/yr · ${A.growth.fixYears}-yr fix, then ${pct(A.growth.rateAfterFix, 1)}`}>
        <div style={{ height: 220 }}>
          <ResponsiveContainer>
            <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis dataKey="year" tick={{ fontSize: 11, fill: CHART.axis }} stroke={CHART.grid} interval={1} />
              <YAxis tickFormatter={gbpK} tick={{ fontSize: 11, fill: CHART.axis }} stroke={CHART.grid} width={52} />
              <Tooltip content={<ChartTooltip formatter={(v) => [gbp(v), 'After-tax cashflow']} />} cursor={{ fill: CHART.hover }} />
              <Bar isAnimationActive={false} dataKey="cashflow" radius={[3, 3, 0, 0]}>
                {chart.map((d) => (
                  <Cell key={d.year} fill={d.cashflow >= 0 ? '#10b981' : '#f43f5e'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}
