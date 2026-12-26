// Waits, deadlines and timetables in everyday words. What is saved is what the engine has always read.
export const UNITS = [{ value: 'days', label: 'days' }, { value: 'hours', label: 'hours' }, { value: 'minutes', label: 'minutes' }];
const count = (n, unit) => `${n} ${Number(n) === 1 ? unit.replace(/s$/, '') : unit}`;

/** How long a wait lasts: { amount, unit }. The engine uses days if there are any, then hours, then minutes. */
export function waitLength(cfg = {}) {
  const unit = ['days', 'hours', 'minutes'].find((u) => cfg[u] != null && cfg[u] !== '');
  return unit ? { amount: cfg[unit], unit } : { amount: '', unit: 'days' };
}
export function withWaitLength(cfg, { amount, unit }) {
  const { days: _d, hours: _h, minutes: _m, until: _u, offsetDays: _o, ...rest } = cfg || {};
  return amount === '' || amount == null ? rest : { ...rest, [unit]: typeof amount === 'string' && amount.includes('{{') ? amount : Number(amount) };
}

const SHORT = { d: 'days', h: 'hours', m: 'minutes' };
/** When a wait for a reply gives up: { amount, unit }. */
export function deadline(cfg = {}) {
  if (cfg.timeout) {
    const [, n, u] = String(cfg.timeout).trim().match(/^(\d+(?:\.\d+)?)\s*([dhmw])$/i) || [];
    if (!n) return { amount: '', unit: 'days', raw: String(cfg.timeout) };
    return u.toLowerCase() === 'w' ? { amount: Number(n) * 7, unit: 'days' } : { amount: Number(n), unit: SHORT[u.toLowerCase()] };
  }
  if (Number(cfg.timeoutDays)) return { amount: Number(cfg.timeoutDays), unit: 'days' };
  if (Number(cfg.timeoutHours)) return { amount: Number(cfg.timeoutHours), unit: 'hours' };
  return { amount: '', unit: 'days' };
}
export function withDeadline(cfg, { amount, unit }) {
  const { timeout: _t, timeoutDays: _d, timeoutHours: _h, timeoutMinutes: _m, ...rest } = cfg || {};
  return amount === '' || amount == null ? rest : { ...rest, timeout: `${Number(amount)}${unit[0]}` };
}
export const lengthText = ({ amount, unit, raw }) => (raw ? raw : amount === '' || amount == null ? '' : count(amount, unit));

export const DAYS = [[1, 'Mon', 'Monday'], [2, 'Tue', 'Tuesday'], [3, 'Wed', 'Wednesday'], [4, 'Thu', 'Thursday'], [5, 'Fri', 'Friday'], [6, 'Sat', 'Saturday'], [7, 'Sun', 'Sunday']];
const two = (n) => String(n).padStart(2, '0');

/** A saved timetable as { often: 'daily'|'weekly'|'monthly'|'other', time, days, date }. */
export function readTimetable(cron) {
  const fields = String(cron || '').trim().split(/\s+/);
  const other = { often: 'other', time: '09:00', days: [1], date: 1 };
  if (fields.length !== 5) return other;
  const [m, h, date, month, week] = fields;
  if (!/^\d{1,2}$/.test(m) || !/^\d{1,2}$/.test(h) || +m > 59 || +h > 23 || month !== '*') return other;
  const base = { ...other, time: `${two(h)}:${two(m)}` };
  if (date === '*' && week === '*') return { ...base, often: 'daily' };
  if (date === '*' && /^[0-7](,[0-7])*$/.test(week)) return { ...base, often: 'weekly', days: [...new Set(week.split(',').map((d) => Number(d) || 7))].sort((a, b) => a - b) };
  if (week === '*' && /^\d{1,2}$/.test(date) && +date >= 1 && +date <= 31) return { ...base, often: 'monthly', date: Number(date) };
  return base;
}
export function writeTimetable({ often, time, days, date }) {
  const [h, m] = String(time || '09:00').split(':').map(Number);
  const at = `${m || 0} ${h || 0}`;
  if (often === 'daily') return `${at} * * *`;
  if (often === 'monthly') return `${at} ${Math.min(31, Math.max(1, Number(date) || 1))} * *`;
  return `${at} * * ${(days?.length ? [...days].sort((a, b) => a - b) : [1]).join(',')}`;
}
const ordinal = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
export function timetableText(cron) {
  if (!cron) return 'no time chosen yet';
  const t = readTimetable(cron);
  if (t.often === 'other') return `at set times (${cron})`;
  if (t.often === 'daily') return `every day at ${t.time}`;
  if (t.often === 'monthly') return `on the ${ordinal(t.date)} of each month at ${t.time}`;
  const names = t.days.map((d) => DAYS[d - 1][2]);
  const which = t.days.length === 7 ? 'day' : t.days.join() === '1,2,3,4,5' ? 'weekday' : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `every ${which} at ${t.time}`;
}
