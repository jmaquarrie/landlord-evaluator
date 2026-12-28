// Date and label helpers for the NectarOS screens. Dates are 'YYYY-MM-DD' strings.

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

/** "26 December 2026", for something kept or printed. */
export const fullDate = (iso) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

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

export const STRATEGIES = [
  { value: 'single_let', label: 'Single let' },
  { value: 'hmo', label: 'HMO' },
  { value: 'sa', label: 'Serviced accommodation' },
  { value: 'commercial', label: 'Commercial' },
  { value: 'other', label: 'Other' },
];

/** Compliance rules that apply to a property: its nation and, when a rule names them, its strategy. */
export const rulesFor = (rules, p) => (rules || []).filter((r) => (!r.nations || r.nations.includes(p.nation)) && (!r.strategies?.length || r.strategies.includes(p.strategy || 'single_let')));

export const sharePct = (s) => `${(Number(s) * 100).toFixed(Number(s) * 100 % 1 ? 2 : 0)}%`;

export function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
}

/** UK tax year containing `iso`: 6 April to 5 April. */
export function taxYear(iso) {
  const y = Number(iso.slice(0, 4));
  const startYear = iso.slice(5) >= '04-06' ? y : y - 1;
  return { start: `${startYear}-04-06`, end: `${startYear + 1}-04-05`, label: `${startYear}/${String(startYear + 1).slice(2)}` };
}
