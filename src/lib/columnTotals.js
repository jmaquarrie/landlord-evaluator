// The sums along the bottom of a list. Each column can show one, picked by you and kept in this browser.
export const CALCULATIONS = [
  { value: 'count', label: 'Count', says: 'count' },
  { value: 'sum', label: 'Sum', says: 'sum', figures: true },
  { value: 'average', label: 'Average', says: 'average', figures: true },
  { value: 'lowest', label: 'Lowest', says: 'lowest', figures: true },
  { value: 'highest', label: 'Highest', says: 'highest', figures: true },
  { value: 'filled', label: 'Filled in', says: 'filled in' },
  { value: 'empty', label: 'Empty', says: 'empty' },
  { value: 'different', label: 'Different values', says: 'different' },
];

const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const figure = (v) => typeof v === 'number' && Number.isFinite(v);

/** The calculations that make sense for these values: adding up only where there are figures. */
export function calculationsFor(values) {
  const figures = values.some(figure);
  return CALCULATIONS.filter((c) => figures || !c.figures);
}

/** One calculation. null when there is nothing to work it out from. */
export function calculate(kind, values) {
  const said = values.filter((v) => !isEmpty(v));
  const nums = values.filter(figure);
  switch (kind) {
    case 'count': return values.length;
    case 'filled': return said.length;
    case 'empty': return values.length - said.length;
    case 'different': return new Set(said.flatMap((v) => (Array.isArray(v) ? v : [v]))).size;
    case 'sum': return nums.length ? nums.reduce((t, n) => t + n, 0) : null;
    case 'average': return nums.length ? nums.reduce((t, n) => t + n, 0) / nums.length : null;
    case 'lowest': return nums.length ? nums.reduce((a, b) => Math.min(a, b)) : null;
    case 'highest': return nums.length ? nums.reduce((a, b) => Math.max(a, b)) : null;
    default: return null;
  }
}
