// Dates are UK calendar days. Step through UTC midnights so daylight saving
// never advances or delays an occurrence.
export function ukDay(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).formatToParts(now);
  const part = (k) => parts.find((p) => p.type === k).value;
  return [part('year'), part('month'), part('day')].join('-');
}
export const validDay = (day) =>
  typeof day === 'string' &&
  /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  new Date(day).toISOString().slice(0, 10) === day;
export const dayAfter = (day, count) =>
  validDay(day) && Number.isFinite(Number(count)) && Math.abs(Number(count)) < 365000
    ? new Date(Date.parse(day) + Number(count) * 86400000).toISOString().slice(0, 10)
    : '';
export function nextOccurrence(start, cadence, on) {
  if (start > on) return start;
  const missed = Math.floor((Date.parse(on) - Date.parse(start)) / 86400000 / cadence);
  return dayAfter(start, (missed + 1) * cadence);
}
export function buyBoxText(box = {}) {
  const areas = Array.isArray(box.areas) ? box.areas.map((x) => String(x).trim()).filter(Boolean) : [];
  const max = Number(box.maxPrice);
  return [
    'investment properties',
    areas.length ? 'in ' + areas.join(', ') : '',
    max > 0 ? 'up to £' + max.toLocaleString('en-GB') : '',
  ]
    .filter(Boolean)
    .join(' ');
}
export function expandMail(template, { contact, criteria, signature }) {
  const values = {
    first_name: contact?.trim().split(/\s+/)[0] || 'there',
    buy_box: criteria,
    signature: signature || 'Many thanks',
  };
  const fill = (v) =>
    String(v || '')
      .replace(/\{\{(first_name|buy_box|signature)\}\}/g, (_, key) => values[key])
      .trim();
  return { subject: fill(template.subject).replace(/[\r\n]/g, ' '), body: fill(template.body) };
}
