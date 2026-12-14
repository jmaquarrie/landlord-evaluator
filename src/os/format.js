// Date and label helpers for the Property OS screens. Dates are 'YYYY-MM-DD' strings.

export const todayIso = () => new Date().toISOString().slice(0, 10);

export function addDays(iso, n) {
  return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
}

export function addMonths(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from today to `iso` (negative when past). */
export function daysUntil(iso, from = todayIso()) {
  if (!iso) return null;
  return Math.round((Date.parse(iso) - Date.parse(from)) / 86400000);
}

export function dayMonth(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  const sameYear = d.getUTCFullYear() === new Date().getUTCFullYear();
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), timeZone: 'UTC' });
}

/** "in 26 days", "today", "3 days late". */
export function dueLabel(iso) {
  const n = daysUntil(iso);
  if (n === null) return '—';
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n > 1) return n > 60 ? dayMonth(iso) : `in ${n} days`;
  return n === -1 ? '1 day late' : `${-n} days late`;
}

export function dueTone(iso, soon = 30) {
  const n = daysUntil(iso);
  if (n === null) return 'neutral';
  if (n < 0) return 'danger';
  if (n <= soon) return 'warning';
  return 'neutral';
}

export const ENTITY_KINDS = [
  { value: 'joint', label: 'Joint personal holding' },
  { value: 'sole', label: 'Sole personal holding' },
  { value: 'ltd_company', label: 'Limited company' },
  { value: 'llp', label: 'LLP' },
  { value: 'partnership', label: 'Partnership' },
  { value: 'trust', label: 'Trust' },
  { value: 'other', label: 'Other' },
];
export const kindLabel = (k) => ENTITY_KINDS.find((x) => x.value === k)?.label ?? k;

export const NATIONS = [
  { value: 'england', label: 'England' },
  { value: 'wales', label: 'Wales' },
  { value: 'scotland', label: 'Scotland' },
  { value: 'ni', label: 'Northern Ireland' },
];

export const sharePct = (s) => `${(Number(s) * 100).toFixed(Number(s) * 100 % 1 ? 2 : 0)}%`;

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}
