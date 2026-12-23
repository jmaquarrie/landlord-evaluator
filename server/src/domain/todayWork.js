// Everything the Today screen shows, in one reply. Only what is on screen crosses the wire.
import { attentionEmails, attentionRuns, attentionScope, dueItems } from './attention.js';
import { emailCounts } from './email.js';
import { listTodayNotices } from './recipes/engine.js';
import { latestSettings } from './settings.js';
import { calendarDay, weekOf } from '../../../src/lib/calendar.js';

/** Live projects, whether any is behind, and this week's calendar. */
async function projectWork(db, { ids, propertyId, day, owner }) {
  const [start, end] = weekOf(day);
  const params = [day, start, end];
  const where = ['deleted_at IS NULL'];
  if (ids) where.push(`entity_id = ANY($${params.push(ids)})`);
  if (propertyId) where.push(`property_id = $${params.push(propertyId)}`);
  const { rows: [work] } = await db.query(`
    WITH visible AS (SELECT id, name FROM projects WHERE ${where.join(' AND ')})
    SELECT count(DISTINCT t.project_id) FILTER (WHERE t.done_at IS NULL)::int AS live,
      coalesce(bool_or(t.done_at IS NULL AND t.due_on < $1::date), false) AS behind,
      coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'project_id', t.project_id, 'project_name', p.name, 'due_on', t.due_on, 'done_at', t.done_at)
        ORDER BY t.due_on, t.id) FILTER (WHERE t.due_on >= $2::date AND t.due_on < $3::date), '[]') AS tasks
    FROM visible p JOIN tasks t ON t.project_id = p.id`, params);
  // The owner's calendar spans all properties and includes personal events.
  work.viewings = owner ? (await db.query(`
    SELECT id, title, scheduled_for, event_type, source, status FROM viewings
    WHERE scheduled_for >= ($1::date::timestamp AT TIME ZONE 'Europe/London')
      AND scheduled_for < ($2::date::timestamp AT TIME ZONE 'Europe/London')
    ORDER BY scheduled_for`, [start, end])).rows : [];
  return work;
}

export async function todaySummary(db, access, { entity_id: entityId = null, property_id: propertyId = null } = {}, now = new Date()) {
  const owner = Boolean(access.isOwner);
  const ids = attentionScope(access, entityId);
  const settings = await latestSettings(db);
  const day = calendarDay(now);
  const scope = { ids, propertyId };
  const [items, work, emails, runs, notices, waiting] = await Promise.all([
    dueItems(db, { access, entityId, propertyId, now, settings }),
    projectWork(db, { ids, propertyId, day, owner }),
    owner ? attentionEmails(db, { ...scope, limit: 500 }) : [],
    owner ? attentionRuns(db, scope) : [],
    owner ? listTodayNotices(db) : [],
    owner ? emailCounts(db, { waiting: 'true', entity_id: entityId, property_id: propertyId }) : null,
  ]);
  return {
    day,
    items: items.map(({ key, type, title, detail, due_on, href, tone, alert }) => ({ key, type, title, detail, due_on, href, tone, alert })),
    work,
    emails: emails.map(({ id, subject, from_name, from_address, attention_reason, attention_level }) => ({ id, subject, from_name, from_address, attention_reason, attention_level })),
    runs: runs.map(({ id, status, recipe_name, property_name, ai_review }) => ({ id, status, recipe_name, property_name, summary: ai_review?.summary || ai_review?.recommendation || null })),
    notices: notices.map(({ id, run_id, title, message }) => ({ id, run_id, title, message })),
    waiting,
  };
}
