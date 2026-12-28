// The kinds of chart a report can be, with the picture for each.
export const CHART_OPTIONS = [
  { id: 'bar', label: 'Bar', icon: 'M4 18h16M6 18V9h3v9M11 18V5h3v13M16 18v-6h3v6' },
  { id: 'hbar', label: 'Sideways', icon: 'M5 4v16M5 7h10v3H5M5 12h14v3H5M5 17h7v2H5' },
  { id: 'stacked_bar', label: 'Stacked', icon: 'M4 18h16M6 18v-5h3v5M6 13V8h3v5M11 18v-8h3v8M11 10V4h3v6M16 18v-4h3v4' },
  { id: 'line', label: 'Line', icon: 'M4 18h16M5 14l4-4 4 3 6-7' },
  { id: 'area', label: 'Area', icon: 'M4 18h16M5 18v-4l4-4 4 3 6-7v12z' },
  { id: 'donut', label: 'Donut', icon: 'M12 4a8 8 0 1 0 8 8 8 8 0 0 0-8-8Zm0 4a4 4 0 1 1-4 4 4 4 0 0 1 4-4Z' },
  { id: 'kpi', label: 'Figures', icon: 'M4 7h16v10H4zM8 12h4M15 11v2' },
  { id: 'table', label: 'Table', icon: 'M4 5h16v14H4zM4 9h16M9 9v10M15 9v10' },
  { id: 'pivot', label: 'Pivot', icon: 'M4 5h16v14H4zM4 9h16M10 5v14M10 14h10' },
];

export function ChartIcon({ path, className = 'h-3.5 w-3.5' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function chartMeta(id) {
  return CHART_OPTIONS.find((c) => c.id === id) || CHART_OPTIONS[0];
}
