// Modal showing live amortised mortgage balance, 5-year schedule chart, and ERC break-even calculator.
import { useState } from 'react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Button, Card, DataTable, Field, FigureRow, Heading, Input, Modal, Stat, Tag } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { CHART, SERIES } from '../../lib/chartColours.js';
import { ercBreakEven } from '../../lib/finance/amortisation.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const gbp = (n) => (n == null ? '—' : `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const gbp0 = (n) => (n == null ? '—' : `£${Math.round(Number(n)).toLocaleString('en-GB')}`);

export default function LoanScheduleModal({ loan, onClose }) {
  const open = Boolean(loan?.id);
  const data = useLoad(
    () => (open ? api.get(`/api/loans/${loan.id}/schedule`, { months: 60 }) : Promise.resolve(null)),
    `loan-sched:${loan?.id || ''}`,
  );
  const [newRate, setNewRate] = useState('');
  const [fee, setFee] = useState('999');
  const [ercPct, setErcPct] = useState('');
  const [monthsLeft, setMonthsLeft] = useState('12');

  const d = data.data;
  const breakEven = d && newRate !== ''
    ? ercBreakEven({
      balance: d.estimatedBalance,
      currentRatePct: d.ratePct ?? loan.rate ?? 0,
      newRatePct: Number(newRate),
      ercPercent: ercPct !== '' ? Number(ercPct) : (d.ercPercent || 0),
      refinanceFeeGbp: Number(fee) || 0,
      monthsLeftOnFix: monthsLeft === '' ? 12 : Number(monthsLeft),
    })
    : null;

  const chartData = (d?.schedule || []).filter((_, i) => i % 3 === 0 || i === d.schedule.length - 1).map((r) => ({
    month: r.month,
    balance: r.closingBalance,
  }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={loan ? `${loan.lender} schedule` : 'Loan schedule'}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      <ErrorNotice error={data.error} onRetry={data.reload} />
      {!d ? <Loading /> : (
        <div className="space-y-4">
          <FigureRow label="Loan schedule summary">
            <Stat
              label={d.balanceIsEstimate ? 'Estimated balance' : 'Recorded balance'}
              value={gbp0(d.estimatedBalance)}
              hint={d.balanceIsEstimate ? `Estimate · paid ${gbp0(d.principalPaidSinceAnchor)} since ${d.balanceAsOf}` : (d.balanceAsOf ? `As of ${d.balanceAsOf}` : 'Add a balance date for live stepping')}
            />
            <Stat label="Monthly payment" value={gbp(d.monthlyPayment)} hint={d.repayment_type === 'repayment' ? 'Capital and interest' : 'Interest only'} />
            <Stat label="5-year interest" value={gbp0(d.totalInterest)} hint="Based on current / revert rate" />
            <Stat label="5-year principal" value={gbp0(d.totalPrincipal)} hint={d.repayment_type === 'repayment' ? 'Estimated capital repaid' : 'Interest only'} />
          </FigureRow>

          {chartData.length > 1 && (
            <Card title="Balance projection (5 years)" subtitle={d.balanceIsEstimate ? 'Estimate stepping monthly from recorded balance date' : 'Projection from recorded balance'}>
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={CHART.grid} />
                    <XAxis dataKey="month" tick={{ fontSize: 12, fill: CHART.axis }} axisLine={{ stroke: CHART.grid }} tickLine={false} />
                    <YAxis tickFormatter={(v) => `£${Math.round(v / 1000)}k`} tick={{ fontSize: 12, fill: CHART.axis }} axisLine={false} tickLine={false} width={56} />
                    <Tooltip content={<ChartTooltip formatter={(v, n) => [gbp0(v), n]} />} />
                    <Area type="monotone" dataKey="balance" name="Remaining balance" stroke={SERIES[0]} fill={SERIES[0]} fillOpacity={0.14} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          <Card title="ERC break-even calculator" subtitle="Check whether switching early beats waiting for the fix to end.">
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="New rate (%)">
                <Input type="number" step="0.05" value={newRate} onChange={(e) => setNewRate(e.target.value)} placeholder="e.g. 4.25" />
              </Field>
              <Field label="ERC (%)">
                <Input type="number" step="0.1" value={ercPct} onChange={(e) => setErcPct(e.target.value)} placeholder={d.ercPercent != null ? String(d.ercPercent) : '0'} />
              </Field>
              <Field label="Product fee (£)">
                <Input type="number" value={fee} onChange={(e) => setFee(e.target.value)} />
              </Field>
              <Field label="Months left">
                <Input type="number" value={monthsLeft} onChange={(e) => setMonthsLeft(e.target.value)} />
              </Field>
            </div>
            {breakEven && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink">
                <Tag tone={breakEven.worthSwitchingBeforeFixEnd ? 'success' : 'check'}>
                  {breakEven.worthSwitchingBeforeFixEnd ? 'Breaks even before fix ends' : 'Wait or check carefully'}
                </Tag>
                <span>
                  ERC {gbp0(breakEven.ercCost)} + fee {gbp0(breakEven.refinanceFeeGbp)} = {gbp0(breakEven.totalSwitchCost)} total · saves {gbp(breakEven.monthlySaving)}/mo
                  {breakEven.breakEvenMonths != null ? ` · breaks even in ${breakEven.breakEvenMonths} month${breakEven.breakEvenMonths === 1 ? '' : 's'}` : ' · no monthly saving'}
                </span>
              </div>
            )}
          </Card>

          <div className="space-y-2">
            <Heading as="h3" size="sub">First 12 months</Heading>
            <DataTable label="Amortisation schedule">
              <thead>
                <tr className="border-b border-line text-left text-xs font-semibold text-muted">
                  <th className="py-2 pr-3">Month</th>
                  <th className="py-2 pr-3 text-right">Rate</th>
                  <th className="py-2 pr-3 text-right">Payment</th>
                  <th className="py-2 pr-3 text-right">Interest</th>
                  <th className="py-2 pr-3 text-right">Principal</th>
                  <th className="py-2 text-right">Closing balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {(d.schedule || []).slice(0, 12).map((r) => (
                  <tr key={r.month}>
                    <td className="py-2 pr-3 font-medium text-ink">
                      {r.month} {r.isRevertRate && <Tag tone="check">Revert</Tag>}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums text-muted">{r.ratePct}%</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-ink">{gbp(r.payment)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-muted">{gbp(r.interest)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums text-ink">{gbp(r.principal)}</td>
                    <td className="py-2 text-right tabular-nums font-medium text-ink">{gbp0(r.closingBalance)}</td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        </div>
      )}
    </Modal>
  );
}
