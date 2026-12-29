// Shared Recharts visualisation renderer for the Custom Report Builder and Dashboard pinned cards.
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  ComposedChart,
  CartesianGrid,
  Cell,
  Label,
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
import { cx, DataTable } from '../../components/ui.jsx';
import { ChartTooltip } from '../../components/ChartTooltip.jsx';
import { CHART, SERIES } from '../../lib/chartColours.js';
import { adds, groupLabel, withTotals } from '../../lib/reportLabels.js';
import { stored } from '../../lib/format.js';

// The first eight are checked together for colour-blind separation and contrast (docs/ui/STYLE-GUIDE.md).
export const REPORT_PALETTE = SERIES;

const AXIS_TICK = { fontSize: 12, fill: CHART.axis };
const GRID_COLOR = CHART.grid;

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
    return `${n.toLocaleString('en-GB', { maximumFractionDigits: 2 })}%`;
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
  if (type === 'select') return stored(value);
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

function shortLabel(val, max = 18) {
  const s = String(val ?? '—');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export default function ReportChart({ result, chartTypeOverride = null, height = 300, compact = false, onRecordClick = null, onPick = null }) {
  if (!result) return null;
  const chartType = chartTypeOverride || result.config?.chartType || 'bar';
  const table = chartType === 'table' || result.mode === 'table';
  const rows = table ? result.rows || [] : (result.rows || []).map((r) => ({ ...r, __group: r.dimension, dimension: groupLabel(r.dimension, result.groupBy?.type) }));
  const series = (result.series || []).map((s) => (result.breakDownBy ? { ...s, label: groupLabel(s.label, result.breakDownBy.type) } : s));
  const counting = (result.metrics || []).slice(0, result.breakDownBy ? 1 : undefined).every((m) => /^count/.test(m.agg)); // whole numbers only up the side
  const primaryFormat = series[0]?.format || result.metrics?.[0]?.format || 'number';

  // What was clicked: a whole group, or one colour of it when the report is split.
  const pick = onPick && !table ? (row, s) => {
    const split = result.breakDownBy && s ? s : null;
    onPick({ group: result.groupBy && row ? row.__group : null, split: split?.key ?? null, label: [result.groupBy && row?.dimension, split?.label].filter(Boolean).join(' · ') });
  } : null;
  const onBar = (s) => (pick ? { cursor: 'pointer', onClick: (d) => pick(d?.payload || d, s) } : {});
  const onPoint = (s) => ({ r: 5, ...(pick && { cursor: 'pointer', onClick: (d, e) => { e?.stopPropagation?.(); pick(d.payload, s); } }) });
  const onPlot = pick ? { style: { cursor: 'pointer' }, onClick: (at) => { const row = rows[at?.activeTooltipIndex]; if (row) pick(row, series.length === 1 ? series[0] : null); } } : {};
  const pickable = ({ row, s, children }) => (pick ? <button type="button" data-reads="" className="hover:underline" onClick={() => pick(row, s)}>{children}</button> : children);

  if (chartType === 'kpi') {
    const metrics = result.metrics || [];
    return (
      <div className="overflow-hidden rounded-xl border border-line bg-surface">
        <div className={cx('-ml-px -mt-px grid', metrics.length <= 1 ? 'grid-cols-1' : metrics.length === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}>
          {metrics.map((m, idx) => (
            <div
              key={m.key}
              data-figure=""
              className="flex flex-col justify-center border-l border-t border-line bg-surface px-4 py-3"
            >
              <div className="truncate text-xs font-medium leading-snug text-muted">{m.label}</div>
              <div className={cx('mt-1 font-display font-semibold leading-tight tabular-nums tracking-tight', compact ? 'text-xl' : 'text-4xl', idx === 0 ? 'text-brand' : 'text-ink')}>
                {pickable({ children: formatReportValue(result.totals?.[m.key] ?? 0, m.format) })}
              </div>
              <div className="mt-1 text-xs leading-snug text-muted">
                Across {(result.totals?.totalRecords ?? 0).toLocaleString('en-GB')} matching {result.objectLabel?.toLowerCase() || 'records'}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (table) {
    const columns = result.columns || [];
    if (!rows.length) {
      return <p className="py-8 text-center text-xs text-muted">No matching records for the current filters and date range.</p>;
    }
    const shown = compact ? 8 : rows.length; // the rest are there for a printed report, which has every row
    return (
      <div>
        <DataTable>
          <thead>
            <tr className="border-t border-line">
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={cx('whitespace-nowrap', ['number', 'currency', 'percent'].includes(c.type) && 'text-right')}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rIdx) => {
              const href = result.recordHref && row.__id ? result.recordHref.replace('{id}', encodeURIComponent(row.__id)) : null;
              const clickable = Boolean(href || onRecordClick);
              return (
                <tr
                  key={row.__id || rIdx}
                  hidden={rIdx >= shown}
                  onClick={clickable ? () => {
                    if (onRecordClick) onRecordClick(row, href);
                    else if (href) window.location.hash = href.replace(/^#/, '');
                  } : undefined}
                  className={cx(clickable && 'cursor-pointer hover:bg-paper/60')}
                >
                  {columns.map((c, ci) => (
                    <td
                      key={c.key}
                      className={cx(
                        'max-w-[260px] truncate',
                        ['number', 'currency', 'percent'].includes(c.type) && 'text-right tabular-nums',
                        ci === 0 && 'font-medium text-ink',
                      )}
                      title={row[c.key] != null ? String(row[c.key]) : undefined}
                    >
                      {ci === 0 && href ? <a className="hover:underline" href={href} onClick={(e) => e.stopPropagation()}>{formatCellValue(row[c.key], c.type)}</a> : formatCellValue(row[c.key], c.type)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </DataTable>
        {result.totals?.totalRecords > rows.length && (
          <p data-print="" hidden={compact} className="border-t border-line px-3 py-1.5 text-xs leading-snug text-muted">
            The first {rows.length} of {result.totals.totalRecords.toLocaleString('en-GB')} records.
          </p>
        )}
        {compact && rows.length > shown && (
          <div className="no-print border-t border-line px-3 py-1.5 text-xs leading-snug text-muted">
            Showing {shown} of {rows.length} rows — open the report to view all.
          </div>
        )}
      </div>
    );
  }

  if (!rows.length) {
    return <p className="py-10 text-center text-xs text-muted">No data matches these filters yet. Try broadening the date range or clearing a filter.</p>;
  }

  // What a screen reader says for the picture. The Data view has every figure.
  const said = { role: 'img', 'aria-label': `Chart. ${rows.slice(0, 12).map((r) => `${r.dimension}: ${series.map((x) => formatReportValue(r[x.key] ?? 0, x.format)).join(', ')}`).join('; ')}` };

  if (chartType === 'pivot') {
    const dimLabel = result.groupBy?.label || 'Group';
    const { across, bottom, total, name } = withTotals(result); // an average is never added up
    return (
      <DataTable>
        <thead>
          <tr className="border-t border-line">
            <th className="whitespace-nowrap">{dimLabel}</th>
            {series.map((s) => (
              <th key={s.key} className="whitespace-nowrap text-right">{s.label}</th>
            ))}
            {across && <th className="whitespace-nowrap text-right text-ink">Total</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.dimension} className="hover:bg-paper/40">
              <td className="font-medium text-ink">{pickable({ row: r, children: r.dimension })}</td>
              {series.map((s) => (
                <td key={s.key} className="text-right tabular-nums text-ink/85">
                  {pickable({ row: r, s, children: formatReportValue(r[s.key] ?? 0, s.format) })}
                </td>
              ))}
              {across && (
                <td className="text-right font-semibold tabular-nums text-ink">
                  {formatReportValue(r.__total ?? 0, primaryFormat)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-line bg-paper/70 font-semibold text-ink">
            <td>{name}</td>
            {series.map((s) => (
              <td key={s.key} className="text-right tabular-nums">
                {formatReportValue(bottom[s.key], s.format)}
              </td>
            ))}
            {across && (
              <td className="text-right tabular-nums">
                {formatReportValue(total, primaryFormat)}
              </td>
            )}
          </tr>
        </tfoot>
      </DataTable>
    );
  }

  if (chartType === 'donut') {
    const metricKey = series[0]?.key || 'metric_0';
    const pieData = rows
      .map((r) => ({ row: r, name: r.dimension, value: Math.max(0, Number(r[metricKey] ?? 0)) }))
      .filter((d) => d.value > 0);
    const whole = adds(result.metrics?.[0]);
    const total = whole ? pieData.reduce((acc, d) => acc + d.value, 0) : result.totals?.[metricKey] ?? 0;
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
              cy="50%"
              innerRadius={compact ? '52%' : '56%'}
              outerRadius={compact ? '78%' : '80%'}
              paddingAngle={2}
              isAnimationActive={false}
              {...(pick && { cursor: 'pointer', onClick: (d) => pick(d?.payload?.row || d?.row) })}
            >
              {pieData.map((entry, idx) => (
                <Cell key={entry.name} aria-label={`${entry.name}: ${formatReportValue(entry.value, primaryFormat)}`} fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]} />
              ))}
              <Label position="center" content={({ viewBox: { cx: x, cy: y } }) => (
                <text x={x} y={y} textAnchor="middle" fill={CHART.ink}>
                  <tspan x={x} dy="-0.5em" fontSize={12} fill={CHART.axis}>{whole ? 'Total' : 'Overall'}</tspan>
                  <tspan x={x} dy="1.25em" fontSize={compact ? 16 : 20} fontWeight={600}>{formatReportValue(total, primaryFormat, { compact: true })}</tspan>
                </text>
              )} />
            </Pie>
            <Tooltip
              content={
                <ChartTooltip
                  formatter={(v) => [
                    `${formatReportValue(v, primaryFormat)}${whole ? ` (${total > 0 ? Math.round((Number(v) / total) * 100) : 0}%)` : ''}`,
                    series[0]?.label || 'Value',
                  ]}
                />
              }
            />
            <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />
          </PieChart>
        </ResponsiveContainer>
      </div>
    );
  }

  const axis = result.config?.rightAxis;
  const right = series[axis?.index];
  if (right && ['bar','stacked_bar','area','line'].includes(chartType)) {
    let running = 0;
    const data = rows.map((row) => {
      const value = row[right.key];
      running += Number(value) || 0;
      return { ...row, secondary: axis.style === 'cumulative' ? running : value };
    });
    const primary = series.filter((s) => s !== right || series.length === 1);
    const tick = (fmt) => (v) => formatReportValue(v, fmt, { compact: true });
    const name = right.label + (axis.style === 'cumulative' ? ' (cumulative)' : ' (right)');
    const colour = REPORT_PALETTE[primary.length % REPORT_PALETTE.length];
    return <div {...said} className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} {...onPlot}>
          <CartesianGrid stroke={GRID_COLOR} vertical={false} />
          <XAxis dataKey="dimension" tick={AXIS_TICK} tickFormatter={(v) => shortLabel(v, 14)} />
          <YAxis tick={AXIS_TICK} tickFormatter={tick(primary[0].format)} />
          <YAxis yAxisId="right" orientation="right" tick={AXIS_TICK} tickFormatter={tick(right.format)} />
          <Tooltip content={<ChartTooltip formatter={(v, label) => [formatReportValue(v, label === name ? right.format : primary.find((s) => s.label === label)?.format), label]} />} />
          <Legend />
          {primary.map((s, i) => {
            const props = { dataKey: s.key, name: s.label, isAnimationActive: false };
            const color = REPORT_PALETTE[i % REPORT_PALETTE.length];
            return chartType === 'line' ? <Line key={s.key} {...props} stroke={color} /> :
              chartType === 'area' ? <Area key={s.key} {...props} stroke={color} fill={color} /> :
              <Bar key={s.key} {...props} stackId={chartType === 'stacked_bar' ? 'primary' : undefined} fill={color} />;
          })}
          {axis.style === 'bar' ? <Bar yAxisId="right" name={name} dataKey="secondary" fill={colour} isAnimationActive={false} /> :
            <Line yAxisId="right" name={name} dataKey="secondary" stroke={colour} strokeWidth={2.5} isAnimationActive={false} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>;
  }

  if (chartType === 'hbar') {
    const hHeight = Math.max(height, Math.min(540, rows.length * 30 + 50));
    return (
      <div {...said} style={{ height: compact ? height : hHeight }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ top: 6, right: 20, left: 6, bottom: 4 }}>
            <CartesianGrid stroke={GRID_COLOR} horizontal={false} />
            <XAxis type="number" allowDecimals={!counting} tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
            <YAxis type="category" dataKey="dimension" width={compact ? 92 : 132} tickFormatter={(v) => shortLabel(v, compact ? 13 : 20)} tick={AXIS_TICK} axisLine={false} tickLine={false} />
            <Tooltip
              content={
                <ChartTooltip
                  formatter={(v, name) => {
                    const s = series.find((x) => x.label === name || x.key === name);
                    return [formatReportValue(v, s?.format || primaryFormat), name];
                  }}
                />
              }
              cursor={{ fill: CHART.hover }}
            />
            {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />}
            {series.map((s, idx) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
                maxBarSize={28}
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
                {...onBar(s)}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    );
  }

  if (chartType === 'line') {
    return (
      <div {...said} style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} {...onPlot} margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
            <CartesianGrid stroke={GRID_COLOR} vertical={false} />
            <XAxis dataKey="dimension" tickFormatter={(v) => shortLabel(v, 14)} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
            <YAxis allowDecimals={!counting} tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={false} tickLine={false} width={compact ? 52 : 68} />
            <Tooltip
              content={
                <ChartTooltip
                  formatter={(v, name) => {
                    const s = series.find((x) => x.label === name || x.key === name);
                    return [formatReportValue(v, s?.format || primaryFormat), name];
                  }}
                />
              }
            />
            {series.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />}
            {series.map((s, idx) => (
              <Line
                key={s.key}
                type="monotone"
                dataKey={s.key}
                name={s.label}
                stroke={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
                strokeWidth={2.5}
                dot={{ r: 3 }}
                activeDot={onPoint(s)}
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
      <div {...said} style={{ height }} className="w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={rows} {...onPlot} margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
            <CartesianGrid stroke={GRID_COLOR} vertical={false} />
            <XAxis dataKey="dimension" tickFormatter={(v) => shortLabel(v, 14)} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
            <YAxis allowDecimals={!counting} tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={false} tickLine={false} width={compact ? 52 : 68} />
            <Tooltip
              content={
                <ChartTooltip
                  formatter={(v, name) => {
                    const s = series.find((x) => x.label === name || x.key === name);
                    return [formatReportValue(v, s?.format || primaryFormat), name];
                  }}
                />
              }
            />
            {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />}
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
                activeDot={onPoint(s)}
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
    <div {...said} style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} barGap={2} barCategoryGap="20%" margin={{ top: 10, right: 16, left: 0, bottom: 6 }}>
          <CartesianGrid stroke={GRID_COLOR} vertical={false} />
          <XAxis dataKey="dimension" tickFormatter={(v) => shortLabel(v, 14)} tick={AXIS_TICK} axisLine={{ stroke: GRID_COLOR }} tickLine={false} />
          <YAxis allowDecimals={!counting} tickFormatter={(v) => formatReportValue(v, primaryFormat, { compact: true })} tick={AXIS_TICK} axisLine={false} tickLine={false} width={compact ? 52 : 68} />
          <Tooltip
            content={
              <ChartTooltip
                formatter={(v, name) => {
                  const s = series.find((x) => x.label === name || x.key === name);
                  return [formatReportValue(v, s?.format || primaryFormat), name];
                }}
              />
            }
            cursor={{ fill: CHART.hover }}
          />
          {series.length > 1 && <Legend iconType="square" iconSize={9} wrapperStyle={{ fontSize: 12, color: CHART.ink }} />}
          {series.map((s, idx) => (
            <Bar
              key={s.key}
              dataKey={s.key}
              name={s.label}
              stackId={stacked ? 'stack' : undefined}
              fill={REPORT_PALETTE[idx % REPORT_PALETTE.length]}
              maxBarSize={56}
              radius={stacked ? (idx === series.length - 1 ? [4, 4, 0, 0] : [0, 0, 0, 0]) : [4, 4, 0, 0]}
              isAnimationActive={false}
              {...onBar(s)}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
