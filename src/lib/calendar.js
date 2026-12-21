const london = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' });
export const calendarDay = value => london.format(new Date(value));
export function weekOf(value) {
  const start = new Date(calendarDay(value));
  start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 7);
  return [calendarDay(start), calendarDay(end)];
}
export function calendarRows(events = [], tasks = []) {
  return [
    ...events.filter(v => v.scheduled_for).map(v => ({ ...v,
      category: v.source?.startsWith('ical:') ? 'Synced' : v.event_type === 'event' ? 'Manual' : 'Viewings',
      href: '#/viewings/' + v.id })),
    ...tasks.filter(t => t.due_on).map(t => ({ category: 'Tasks', id: 'task-'+t.id, title: t.name,
      scheduled_for: String(t.due_on).slice(0,10)+'T12:00:00Z', event_type: 'task',
      status: t.done_at ? 'completed' : 'scheduled', href: '#/tasks/'+t.project_id+'/'+t.id })),
  ].sort((a,b) => Date.parse(a.scheduled_for)-Date.parse(b.scheduled_for));
}
