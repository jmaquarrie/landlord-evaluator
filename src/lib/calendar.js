const london = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' });
export const calendarDay = value => london.format(new Date(value));
export function weekOf(value) {
  const start = new Date(calendarDay(value));
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 7);
  return [calendarDay(start), calendarDay(end)];
}
/** Brought in from another calendar, not made here. */
export const isSynced = v => /^(ical|google):/.test(v?.source || '');
/** `projects` gives a task its project's name when the task doesn't carry it. */
export function calendarRows(events = [], tasks = [], projects = [], properties = []) {
  const names = new Map(projects.map(p => [p.id, p.name]));
  const homes = new Map(properties.map(p => [p.id, p.name]));
  const homeOf = new Map(projects.map(p => [p.id, homes.get(p.property_id)]));
  const under = (...parts) => parts.filter(Boolean).join(' | ') || null; // the project, then its property (F-423)
  return [
    ...events.filter(v => v.scheduled_for).map(v => ({ ...v,
      category: isSynced(v) ? 'Synced' : v.event_type === 'event' ? 'Manual' : 'Viewings',
      href: '#/viewings/' + v.id })),
    ...tasks.filter(t => t.due_on).map(t => ({ category: 'Tasks', id: 'task-'+t.id, title: t.name, project: under(t.project_name || names.get(t.project_id), t.property_name || homeOf.get(t.project_id)),
      scheduled_for: String(t.due_on).slice(0,10)+'T12:00:00Z', event_type: 'task',
      status: t.done_at ? 'completed' : 'scheduled', href: '#/tasks/'+t.project_id+'/'+t.id, owner_user_id: t.owner_user_id })),
  ].sort((a,b) => Date.parse(a.scheduled_for)-Date.parse(b.scheduled_for));
}

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const calendarTime = value => clock.format(new Date(value));
/** Minutes since midnight, UK time. */
const minuteOf = value => { const [h, m] = calendarTime(value).split(':').map(Number); return h * 60 + m; };
export const shiftDay = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** The days a view shows: Monday to Sunday, or the one day. */
export const daysShown = (view, iso) => (view === 'day' ? [iso] : Array.from({ length: 7 }, (_, i) => shiftDay(weekOf(`${iso}T12:00:00Z`)[0], i)));

const wholeDay = v => v.all_day || v.category === 'Tasks';
/** Each date an entry covers. One ending at midnight does not touch the next day. */
export function entryDays(v) {
  const first = calendarDay(v.scheduled_for);
  const end = v.end_at && Date.parse(v.end_at) > Date.parse(v.scheduled_for) ? Date.parse(v.end_at) - (v.all_day ? 0 : 1) : null;
  const last = end ? calendarDay(end) : first;
  const days = [first];
  while (days.at(-1) < last && days.length < 62) days.push(shiftDay(days.at(-1), 1));
  return days;
}

/**
 * One day as a timeline: what lasts all day, and the rest placed by the hour. Entries that overlap
 * share the width: `lane` of `lanes`. Positions are minutes from midnight.
 */
export function dayTimeline(rows, iso, shortest = 30) {
  const today = rows.filter(v => entryDays(v).includes(iso));
  const allDay = today.filter(wholeDay);
  const timed = today.filter(v => !wholeDay(v)).map(v => {
    const starts = calendarDay(v.scheduled_for) === iso;
    const from = starts ? minuteOf(v.scheduled_for) : 0;
    const end = v.end_at && Date.parse(v.end_at) > Date.parse(v.scheduled_for) ? v.end_at : new Date(Date.parse(v.scheduled_for) + 3600000).toISOString();
    const to = calendarDay(end) > iso ? 1440 : minuteOf(end);
    return { entry: v, from: Math.min(from, 1440 - shortest), to: Math.max(Math.min(to, 1440), Math.min(from, 1440 - shortest) + shortest) };
  }).sort((a, b) => a.from - b.from || b.to - a.to);
  let group = [];
  let reach = 0;
  const close = () => { const lanes = Math.max(0, ...group.map(g => g.lane + 1)); group.forEach(g => { g.lanes = lanes; }); group = []; };
  for (const t of timed) {
    if (group.length && t.from >= reach) close();
    if (!group.length) reach = 0;
    const busy = new Set(group.filter(g => g.to > t.from).map(g => g.lane));
    t.lane = 0;
    while (busy.has(t.lane)) t.lane += 1;
    group.push(t);
    reach = Math.max(reach, t.to);
  }
  close();
  return { allDay, timed };
}

/** How long until a day, in words: "Today", "Tomorrow", "3 days" (F-587). */
export function daysAway(today, iso) {
  const n = Math.round((Date.parse(iso) - Date.parse(today)) / 86400000);
  return n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `${n} days`;
}

// Due tasks share the schedule with calendar events.
export function todaySchedule({ viewings = [], tasks = [] }, day) {
  const until = shiftDay(day, 8); // Exclusive end of today plus seven more days.
  return calendarRows(viewings.filter(v => v.event_type !== 'task'), tasks.filter(t => !t.done_at)).filter(event => {
    const date = calendarDay(event.scheduled_for);
    return event.status !== 'cancelled' && date >= day && date < until;
  });
}
