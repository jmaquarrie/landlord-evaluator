const UK_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Calendar date in UK time (Europe/London) as 'YYYY-MM-DD'. */
export const ukToday = (now = new Date()) => UK_DAY.format(now);
