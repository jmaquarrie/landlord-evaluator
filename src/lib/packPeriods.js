// Which months or tax years a lender pack file covers (F-512, F-513). Shared by the page and the server, so
// what the page calls ready is what the gap list calls ready. A month is '2026-11', a tax year '2026/27'.
const pad = (n) => String(n).padStart(2, '0');
const monthBack = (on, back) => {
  const d = new Date(Date.UTC(Number(on.slice(0, 4)), Number(on.slice(5, 7)) - 1 - back, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
};
const taxYear = (start) => `${start}/${pad((start + 1) % 100)}`;
/** The year the tax year of this day began. It changes on 6 April. */
const yearOf = (on) => Number(on.slice(0, 4)) - (on.slice(5) < '04-06' ? 1 : 0);

export const isPeriod = (kind, p) => (kind === 'month' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(p)
  : kind === 'tax_year' && /^\d{4}\/\d{2}$/.test(p) && taxYear(Number(p.slice(0, 4))) === p);

export const periodName = (p) => (p.includes('/') ? p
  : new Date(`${p}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' }));

/** What can be ticked, newest first: this month and the twelve before it, or next tax year and the five before. */
export const periodChoices = (kind, on) => (kind === 'month' ? Array.from({ length: 13 }, (_, i) => monthBack(on, i))
  : kind === 'tax_year' ? Array.from({ length: 6 }, (_, i) => taxYear(yearOf(on) + 1 - i)) : []);

/** The months a lender needs: the latest full ones, as this month's statement is not out yet. Newest first. */
export const wantedMonths = (count, on) => Array.from({ length: Math.max(1, count) }, (_, i) => monthBack(on, i + 1));

/** How far these files answer a request: { have, missing }. `missing` names the months still to find. */
export function coverage(d, files) {
  if (!d.period) return { have: files.length, missing: [] };
  const covered = new Set(files.flatMap((f) => f.periods || []));
  if (d.period === 'tax_year') return { have: Math.min(covered.size, d.need), missing: [] };
  const missing = d.wanted.filter((m) => !covered.has(m));
  return { have: d.wanted.length - missing.length, missing };
}
