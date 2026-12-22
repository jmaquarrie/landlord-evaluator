// Rental law for England as fixed rules: dates in, dates out. Shared by the server and the pages.
// The numbers are settings (rental_law, rental_register, possession_grounds) with their GOV.UK sources.
const DAY = 86400000;
const time = (iso) => Date.parse(`${iso}T00:00:00Z`);
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d, n) => iso(time(d) + n * DAY);
/** The same day n months on, or the last day of a shorter month. */
export function addMonths(d, n) {
  const [y, m, day] = d.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return iso(Date.UTC(y, m - 1 + n, Math.min(day, last)));
}
const daysBetween = (a, b) => Math.round((time(b) - time(a)) / DAY);
const latest = (...dates) => dates.filter(Boolean).sort().at(-1);

/** Fixed terms stopped applying to assured tenancies in England on this day. */
export const PERIODIC_FROM = '2026-05-01';
export const fixedTermsApply = (nation, on) => nation !== 'england' || on < PERIODIC_FROM;

// ---- The landlord register ----
const plain = (s) => String(s || '').toLowerCase().replace(/humberside/, 'the humber').replace(/\bthe\b|[^a-z]/g, '');
export const regionDates = (register, region) => (register?.regions || []).find((r) => plain(r.region) === plain(region)) || null;

/** What a property has to do next. `let` is whether someone rents it now. */
export function registerState({ registration = {}, region, isLet, register, detailsDays = 28, on }) {
  if (registration?.not_needed) return { state: 'not_needed' };
  if (registration?.registered_on) {
    const due = addDays(registration.registered_on, detailsDays);
    return registration.details_on ? { state: 'registered' } : { state: 'details', due };
  }
  const dates = regionDates(register, region);
  if (!isLet) return { state: 'not_let', ...(dates ? { opens: dates.opens, deadline: dates.deadline } : {}) };
  if (!dates) return { state: 'no_region' };
  return { state: on > dates.deadline ? 'late' : on >= dates.opens ? 'open' : 'soon', opens: dates.opens, deadline: dates.deadline, due: dates.deadline };
}

/**
 * The first fee, using the formula on GOV.UK: whole years from the renewal date, less any days before
 * charging starts, rounded down to the penny.
 */
export function registerFee({ on, renewsOn = null, fee = 65, chargesFrom = null }) {
  const next = renewsOn && renewsOn > on ? renewsOn : addMonths(on, 12);
  const year = daysBetween(addMonths(next, -12), next);
  const free = chargesFrom && chargesFrom > on ? daysBetween(on, chargesFrom) : 0;
  return Math.floor(((fee / year) * Math.max(0, daysBetween(on, next) - free)) * 100 + 1e-9) / 100;
}

// ---- Rent increases ----
/** The first day of a rent period on or after `from`. */
function nextPeriod(from, { frequency = 'monthly', dueDay = null, startOn = null }) {
  const week = { weekly: 7, four_weekly: 28 }[frequency];
  if (week) return startOn ? addDays(from, ((week - (daysBetween(startOn, from) % week)) % week + week) % week) : from;
  const day = Number(dueDay) || (startOn ? Number(startOn.slice(8)) : 0);
  if (!day) return from;
  const step = { quarterly: 3, annual: 12 }[frequency] || 1;
  const anchor = startOn || from;
  let months = 0;
  for (;;) {
    const month = addMonths(`${anchor.slice(0, 7)}-01`, months);
    const last = Number(addDays(addMonths(month, 1), -1).slice(8));
    const d = `${month.slice(0, 7)}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (d >= from) return d;
    months += step;
  }
}

/**
 * The earliest day a new rent can start: two months after notice, a year after the tenancy began and a
 * year after the last increase, then the start of the next rent period.
 */
export function rentIncrease({ tenancy = {}, lastIncrease = null, noticeOn, noticeMonths = 2 }) {
  const weekly = ['weekly', 'four_weekly'].includes(tenancy.rent_frequency);
  // The Act says 52 weeks, sometimes 53. A year and a week covers both when rent is weekly.
  const year = (d) => (d ? (weekly ? latest(addMonths(d, 12), addDays(d, 53 * 7)) : addMonths(d, 12)) : null);
  const limits = [
    [addMonths(noticeOn, noticeMonths), `${noticeMonths} months after notice`],
    [year(tenancy.start_on), 'a year after the tenancy started'],
    [year(lastIncrease), 'a year after the last increase'],
  ].filter(([d]) => d);
  const [from, because] = limits.sort((a, b) => (a[0] < b[0] ? 1 : -1))[0];
  return { earliest: nextPeriod(from, { frequency: tenancy.rent_frequency || 'monthly', dueDay: tenancy.rent_due_day, startOn: tenancy.start_on }), because };
}
/** The last day notice can be given for a rent starting on `startsOn`. */
export function noticeBy(startsOn, months = 2) {
  let d = addMonths(startsOn, -months);
  while (addMonths(d, months) > startsOn) d = addDays(d, -1);
  return d;
}

// ---- Pets ----
/** When a pet request must be answered in writing, or null while the tenant owes you information. */
export function petReplyBy(p, { days = 28, extra = 7 } = {}) {
  const base = addDays(p.asked_on, days);
  if (p.info_asked_on && p.info_asked_on <= base && !p.info_given_on) return p.agreed_until || null;
  return latest(base, p.info_asked_on && p.info_asked_on <= base ? addDays(p.info_given_on, extra) : null, p.agreed_until);
}

// ---- Ending a tenancy ----
export function groundDates(g, { noticeOn, startOn = null }) {
  const given = g.months ? addMonths(noticeOn, g.months) : addDays(noticeOn, g.days || 0);
  const ends = latest(given, g.protectedMonths && startOn ? addMonths(startOn, g.protectedMonths) : null);
  return { ends, relet: g.relet ? addMonths(ends, 12) : null, courtFrom: g.courtDays ? addDays(noticeOn, g.courtDays) : null };
}

/** Which paper a tenant must have been given, and by when. */
export function termsDue(startOn) {
  if (!startOn) return null;
  return startOn < PERIODIC_FROM
    ? { label: 'Information sheet', due: '2026-05-31' }
    : { label: 'Written terms', due: startOn };
}
