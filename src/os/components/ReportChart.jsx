// Shared Recharts visualisation renderer for the Custom Report Builder and Dashboard pinned cards.
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { cx } from '../../components/ui.jsx';

// The first eight are checked together for colour-blind separation and contrast (docs/ui/STYLE-GUIDE.md).
export const REPORT_PALETTE = [
  '#C2410C', // Brand orange
  '#2F6FB3', // Blue
  '#0F8A6C', // Green
  '#8B5CF6', // Violet
  '#B7791F', // Ochre
  '#0891B2', // Cyan
  '#DB2777', // Pink
  '#4D7C0F', // Olive
  '#64748B', // Slate
  '#EF4444', // Red
  '#15221D', // Ink
  '#A855F7', // Purple
];

const AXIS_TICK = { fontSize: 11, fill: '#64707D' };
const GRID_COLOR = '#E6EAF0';

export function formatReportValue(value, format = 'number', { compact = false } = {}) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (format === 'currency') {
    const abs = Math.abs(n);
    const sign = n < 0 ? '−' : '';
    if (compact && abs >= 1_000_000) return `${sign}£${(abs / 1_000_000).toFixed(1)}m`;
    if (compact && abs >= 10_000) return `${sign}£${Math.round(abs / 1000)}k`;
    return `${sign}£${abs.toLocaleString('en-GB', { maximumFractionDigits: abs < 100 ? 2 : 0 })}`;
  }
  if (format === 'percent') {
    const pct = Math.abs(n) <= 1 ? n * 100 : n;
    return `${pct.toFixed(1)}%`;
  }
  if (compact && Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}m`;
  if (compact && Math.abs(n) >= 10_000) return `${Math.round(n / 1000)}k`;
  return n.toLocaleString('en-GB', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 });
}

export function formatCellValue(value, type = 'text') {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (type === 'boolean') return value ? 'Yes' : 'No';
  if (type === 'currency') return formatReportValue(value, 'currency');
  if (type === 'percent') return formatReportValue(value, 'percent');
  if (type === 'number') return formatReportValue(value, 'number');
  if (type === 'date') {
    const s = String(value);
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s.length === 10 ? `${s}T00:00:00Z` : s);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
      }
    }
    return s;
  }
  return String(value);
}

const tooltipStyle = {
  borderRadius: 12,
  borderColor: '#E6EAF0',
  boxShadow: '0 8px 24px -8px rgba(15, 26, 22, 0.16)',
  fontSize: 12,
};

function shortLabel(val, max = 18) {
  const s = String(val ?? '—');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export default function ReportChart({ result, chartTypeOverride = null, height = 300, compact = false, onRecordClick = null }) {
  if (!result) return null;
  const chartType = chartTypeOverride || result.config?.chartType || 'bar';
  const rows = result.rows || [];
  const series = result.series || [];
  const primaryFormat = series[0]?.format || result.metrics?.[0]?.format || 'number';

  if (chartType === 'kpi') {
    const metrics = result.metrics || [];
    return (
      <div className={cx('grid gap-2.5', metrics.length <= 1 ? 'grid-cols-1' : metrics.length === 2 ? 'grid-cols-2' : 'grid-cols-2 lg:grid-cols-3')}>
        {metrics.map((m, idx) => (
          <div
            key={m.key}
            className="flex flex-col justify-center rounded-2xl border border-line bg-paper/60 px-4 py-4"
          >
            <div className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted">{m.label}</div>
            <div className={cx('mt-1 font-display font-bold tabular-nums tracking-tight', compact ? 'text-2xl' : 'text-3xl sm:text-4xl', idx === 0 ? 'text-brand' : 'text-ink')}>
              {formatReportValue(result.totals?.[m.key] ?? 0, m.format)}
            </div>
            <div className="mt-1 text-[11px] text-muted">
              Across {(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} matching {result.objectLabel?.toLowerCase() || 'records'}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (chartType === 'table' || result.mode === 'table') {
    const columns = result.columns || [];
    if (!rows.length) {
      return <p className="py-8 text-center text-xs text-muted">No matching records for the current filters and date range.</p>;
    }
    const maxRows = compact ? rows.slice(0, 8) : rows;
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-y border-line bg-paper/70 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted">
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={cx('whitespace-nowrap px-2.5 py-2 font-semibold', ['number', 'currency', 'percent'].includes(c.type) && 'text-right')}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {maxRows.map((row, rIdx) => {
              const href = result.recordHref && row.__id ? result.recordHref.replace('{id}', encodeURIComponent(row.__id)) : null;
              const clickable = Boolean(href || onRecordClick);
              return (
                <tr
                  key={row.__id || rIdx}
                  onClick={clickable ? () => {
                    if (onRecordClick) onRecordClick(row, href);
                    else if (href) window.location.hash = href.replace(/^#/, '');
                  } : undefined}
                  className={cx('border-b border-line/70 last:border-b-0', clickable && 'cursor-pointer transition hover:bg-paper/60')}
                >
                  {columns.map((c, ci) => (
                    <td
                      key={c.key}
                      className={cx(
                        'max-w-[260px] truncate px-2.5 py-1.5',
                        ['number', 'currency', 'percent'].includes(c.type) && 'text-right tabular-nums',
                        ci === 0 && 'font-medium text-ink',
                      )}
                      title={row[c.key] != null ? String(row[c.key]) : undefined}
                    >
                      {formatCellValue(row[c.key], c.type)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {compact && rows.length > maxRows.length && (
          <div className="border-t border-line px-3 py-1.5 text-[11px] text-muted">
            Showing {maxRows.length} of {rows.length} rows — open the report to view all.
          </div>
        )}
      </div>
    );
  }

  if (!rows.length) {
    return <p className="py-10 text-center text-xs text-muted">No data matches these filters yet. Try broadening the date range or clearing a filter.</p>;
  }

  if (chartType === 'pivot') {
    const isBreakdown = result.mode === 'breakdown';
    const dimLabel = result.groupBy?.label || 'Group';
    const colTotals = {};
    let grandTotal = 0;
    for (const s of series) colTotals[s.key] = 0;
    for (const r of rows) {
      for (const s of series) colTotals[s.key] += Number(r[s.key] || 0);
      if (isBreakdown) grandTotal += Number(r.__total || 0);
    }
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-y border-line bg-paper/70 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted">
              <th className="whitespace-nowrap px-3 py-2">{dimLabel}</th>
              {series.map((s) => (
                <th key={s.key} className="whitespace-nowrap px-3 py-2 text-right">{s.label}</th>
              ))}
              {isBreakdown && <th className="whitespace-nowrap px-3 py-2 text-right text-ink">Total</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.dimension} className="border-b border-line/70 last:border-b-0 hover:bg-paper/40">
                <td className="px-3 py-1.5 font-medium text-ink">{r.dimension}</td>
                {series.map((s) => (
                  <td key={s.key} className="px-3 py-1.5 text-right tabular-nums text-ink/85">
                    {formatReportValue(r[s.key] ?? 0, s.format)}
                  </td>
                ))}
                {isBreakdown && (
                  <td className="px-3 py-1.5 text-right font-semibold tabular-nums text-ink">
                    {formatReportValue(r.__total ?? 0, primaryFormat)}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-line bg-paper/70 font-semibold text-ink">
              <td className="px-3 py-2">Total</td>
              {series.map((s) => (
                <td key={s.key} className="px-3 py-2 text-right tabular-nums">
                  {formatReportValue(colTotals[s.key] ?? 0, s.format)}
                </td>
              ))}
              {isBreakdown && (
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatReportValue(grandTotal, primaryFormat)}
                </td>
              )}
            </tr>
          </tfoot>
        </table>
      </div>
    );
  }

  if (chartType === 'donut') {
    const metricKey = series[0]?.key || 'metric_0';
    const pieData = rows
      .map((r) => ({ name: r.dimension, value: Math.max(0, Number(r[metricKey] ?? 0)) }))
      .filter((d) => d.value > 0);
    const total = pieData.reduce((acc, d) => acc + d.value, 0);
    if (!pieData.length) {
      return <p className="py-10 text-center text-xs text-muted">Donut charts need positive values to display.</p>;
    }
    return (
      <div style={{ height }} className="relative w-full">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="48%"
              innerRadius={compact ? '52%' : '56%'}
              outerRadius={compact ? '78%' : '80%'}
              paddingAngle={2}
              isAnimationActive={false}
            >
              {pieData.map((entry, idx) => (
                <Cell key={entry.name} fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]} />
              ))}
            </Pie>
            <Tooltip
              formatter={(v) => [
                `${formatReportValue(v, primaryFormat)} (${total > 0 ? Math.round((Number(v) / total) * 100) : 0}%)`,
                series[0]?.label || 'Value',
              ]}
              contentStyle={tooltipStyle}
            />
            {!compact && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pb-5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-muted">Total</span>
          <span className={cx('font-display font-bold tabular-nums text-ink', compact ? 'text-base' : 'text-xl')}>
            {formatReportValue(total, primaryFormat, { compact: true })}
          </span>
        </div>
      </div>
    );
  }

  if (chartType === 'hbar') {
    const hHeight = Math.max(height, Math.min(540, rows.length * 30 + 50));
    return (
      <div style={{ height: compact ? height : hHeight }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 6, right: 20, left: 6, bottom: 4 }}>
            <CartesianGrid stroke={GRID_COLOR} horizontal={false} />
            <XAxis type="number" tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
            <YAxis type="category" dataKey="dimension" width={compact ? 92 : 132} tickFormatter={(v) => shortLabel(v, compact ? 13 : 20)} tick={AXIS_TICK} axisLine={false} tickLine={false} />
            <Tooltip
              formatter={(v, name) => {
                const s = series.find((x) => x.label === name || x.key === name);
                return [formatReportValue(v, s?.format || primaryFormat), name];
              }}
              cursor={{ fill: '#F7F8FA' }}
              contentStyle={tooltipStyle}
            />
            {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 11 }} />}
            {series.map((s, idx) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (chartType === 'line') {
    return (
      <div style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
            <CartesianGrid stroke={GRID_COLOR} vertical={false} />
            <XAxis dataKey="dimension" tickFormatter={(v) => shortLabel(v, 14)} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
            <YAxis tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={false} tickLine={false} width={compact ? 52 : 68} />
            <Tooltip
              formatter={(v, name) => {
                const s = series.find((x) => x.label === name || x.key === name);
                return [formatReportValue(v, s?.format || primaryFormat), name];
              }}
              contentStyle={tooltipStyle}
            />
            {series.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 11 }} />}
            {series.map((s, idx) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
                strokeWidth={2.5}
                dot={{ r: 3 }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (chartType === 'area') {
    return (
      <div style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
            <CartesianGrid stroke={GRID_COLOR} vertical={false} />
            <XAxis dataKey="dimension" tickFormatter={(v) => shortLabel(v, 14)} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
            <YAxis tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={false} tickLine={false} width={compact ? 52 : 68} />
            <Tooltip
              formatter={(v, name) => {
                const s = series.find((x) => x.label === name || x.key === name);
                return [formatReportValue(v, s?.format || primaryFormat), name];
              }}
              contentStyle={tooltipStyle}
            />
            {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 11 }} />}
            {series.map((s, idx) => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
                fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
                fillOpacity={0.18}
                strokeWidth={2}
                isAnimationActive={false}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    );
  }

  // Default: 'bar' or 'stacked_bar'
  const stacked = chartType === 'stacked_bar';
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} barGap={2} barCategoryGap="20%" margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
          <CartesianGrid stroke={GRID_COLOR} vertical={false} />
          <XAxis dataKey="dimension" tickFormatter={(v) => shortLabel(v, 14)} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
          <YAxis tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={false} tickLine={false} width={compact ? 52 : 68} />
          <Tooltip
            formatter={(v, name) => {
              const s = series.find((x) => x.label === name || x.key === name);
              return [formatReportValue(v, s?.format || primaryFormat), name];
            }}
            cursor={{ fill: '#F7F8FA' }}
            contentStyle={tooltipStyle}
          />
          {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 11 }} />}
          {series.map((s, idx) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId={stacked ? 'stack' : undefined}
              fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
              radius={stacked ? (idx === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]) : [4, 4, 0, 0]}
              isAnimationActive={false}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
