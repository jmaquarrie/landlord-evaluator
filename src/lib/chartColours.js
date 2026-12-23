// Colours for charts, which take a value and not a class. They follow light and dark by themselves.
const use = (name) => `rgb(var(--${name}))`;

export const CHART = {
  axis: use('muted'), grid: use('line'), hover: use('paper'), ink: use('ink'), surface: use('surface'),
  in: use('chart-in'), // green: money in
  out: use('chart-out'), // burnt orange: money out (a checked pair, see docs/ui/STYLE-GUIDE.md)
  goodText: use('emerald-700'), checkText: use('amber-700'), badText: use('rose-700'), checkTint: use('amber-100'),
};
/** In this order, for charts with many series. Checked for colour blindness in both modes. */
export const SERIES = Array.from({ length: 12 }, (_, i) => use(`chart-${i + 1}`));
export const TOOLTIP = { borderRadius: 8, borderColor: CHART.grid, fontSize: 12 };
