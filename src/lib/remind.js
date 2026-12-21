// Times offered by "Remind me later" on an email. remindAt is the hour from Settings > Email.

const at = (day, time) => {
  const [h, m] = /^\d{1,2}:\d{2}$/.test(time || '') ? time.split(':').map(Number) : [9, 0];
  const d = new Date(day);
  d.setHours(h, m, 0, 0);
  return d;
};
const plusDays = (now, n) => {
  const d = new Date(now);
  d.setDate(d.getDate() + n);
  return d;
};

/** @returns {Array<{ id: string, label: string, at: Date }>} choices, soonest first */
export function remindOptions(now = new Date(), remindAt = '09:00') {
  const later = new Date(now);
  later.setHours(later.getHours() + 3, 0, 0, 0);
  const toMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    ...(later.toDateString() === now.toDateString() ? [{ id: 'today', label: 'Later today', at: later }] : []),
    { id: 'tomorrow', label: 'Tomorrow', at: at(plusDays(now, 1), remindAt) },
    ...(toMonday > 1 ? [{ id: 'monday', label: 'Next week', at: at(plusDays(now, toMonday), remindAt) }] : []),
    { id: 'month', label: 'In a month', at: at(plusDays(now, 30), remindAt) },
  ];
}

/** "Mon 4 Jan, 09:00" */
export const remindLabel = (value) => new Date(value)
  .toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The value a datetime-local input wants, in local time. */
export function localInputValue(date) {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
}
