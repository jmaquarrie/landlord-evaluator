// Existing layouts used 1 for half width and 2 for full width.
export const ROW = 48;
export const GAP = 16;
export const isGridSize = s => !!s && Number.isInteger(s.columns) && s.columns >= 3 && s.columns <= 12 &&
  Number.isInteger(s.rows) && (s.rows === 0 || (s.rows >= 3 && s.rows <= 60)) && Object.keys(s).length === 2;
export const reportSize = (value, wide = false) => isGridSize(value) ? value :
  { columns: (value === 2 || (!value && wide)) ? 12 : 6, rows: 0 };
export const isWide = (widths, id, start) => reportSize(widths?.[id], start).columns === 12;
export const gridStyle = ({columns,rows}) => ({
  '--report-columns': columns,
  '--report-height': rows ? (rows * ROW - GAP) + 'px' : undefined,
});
export const rowCount = height => Math.round((height + GAP) / ROW);
export function snapSize(size, height, across, down) {
  return {
    columns: Math.max(3, Math.min(12, size.columns + across)),
    rows: down ? Math.max(3, Math.min(60, (size.rows || rowCount(height)) + down)) : size.rows,
  };
}
