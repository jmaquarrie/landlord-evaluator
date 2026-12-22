import { scopeCondition } from './access.js';
import { resource } from './records.js';
import { calendarDay, weekOf } from '../../../src/lib/calendar.js';

// Only dates visible on Today cross the wire. Undated work still counts towards live projects.
export async function todayWork(db, access, filters, now = Date.now()) {
  const day = calendarDay(now);
  const [start, end] = weekOf(day);
  const params = [day,start,end];
  const bind = value => '$' + params.push(value);
  const where = ['deleted_at IS NULL'];
  const scope = scopeCondition(resource('projects'),access,bind);
  if (scope) where.push(scope);
  for (const key of ['property_id','entity_id']) {
    if (filters[key]) where.push(key+'='+bind(filters[key]));
  }
  const {rows:[work]} = await db.query(`
    WITH visible AS (SELECT id,name FROM projects WHERE ${where.join(' AND ')})
    SELECT count(DISTINCT t.project_id) FILTER (WHERE t.done_at IS NULL)::int AS live,
      coalesce(bool_or(t.done_at IS NULL AND t.due_on < $1::date),false) AS behind,
      coalesce(json_agg(json_build_object('id',t.id,'name',t.name,'project_id',p.id,
        'project_name',p.name,'due_on',t.due_on,'done_at',t.done_at) ORDER BY t.due_on,t.id)
        FILTER (WHERE (t.done_at IS NULL AND t.due_on <= $1::date + 14)
          OR (t.due_on >= $2::date AND t.due_on < $3::date)), '[]') AS tasks
    FROM visible p JOIN tasks t ON t.project_id=p.id`,params);
  // The owner's global calendar spans all properties and includes personal events.
  work.viewings = access.isOwner ? (await db.query(`
    SELECT id,title,scheduled_for,event_type,source,status FROM viewings
    WHERE scheduled_for >= ($1::date::timestamp AT TIME ZONE 'Europe/London')
      AND scheduled_for < ($2::date::timestamp AT TIME ZONE 'Europe/London')
    ORDER BY scheduled_for`,[start,end])).rows : [];
  return work;
}
