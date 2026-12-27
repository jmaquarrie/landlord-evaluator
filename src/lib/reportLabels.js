// How a custom report's groups and totals read. The server sends stored values: '2026-12', 'in_progress'.
import { stored } from './format.js';

const month = (iso) => new Date(`${iso}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function groupLabel(value, type) {
  const v = String(value ?? '');
  if (type === 'date') {
    if (/^\d{4}-\d{2}$/.test(v)) return month(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
    const quarter = v.match(/^(\d{4})-(Q\d)$/);
    if (quarter) return `${quarter[2]} ${quarter[1]}`;
  }
  return type === 'select' ? stored(v) : v;
}

/** Whether the figures for each group add up to the figure for all of them. */
export const adds = (metric) => ['sum', 'count'].includes(metric?.agg);

/** A pivot's last row and column. An average, lowest or highest is worked out over every record, or left out. */
export function withTotals({ mode, metrics = [], series = [], rows = [], totals = {} }) {
  if (mode === 'breakdown') {
    const whole = adds(metrics[0]);
    return {
      across: whole,
      name: whole ? 'Total' : 'Overall',
      total: whole ? rows.reduce((t, r) => t + Number(r.__total || 0), 0) : null,
      bottom: Object.fromEntries(series.map((s) => [s.key, whole ? rows.reduce((t, r) => t + Number(r[s.key] || 0), 0) : null])),
    };
  }
  return { across: false, total: null, name: metrics.every(adds) ? 'Total' : 'Overall', bottom: Object.fromEntries(series.map((s) => [s.key, totals[s.key] ?? null])) };
}
