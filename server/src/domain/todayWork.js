// Everything the Today screen shows, in one reply. Only what is on screen crosses the wire.
import { attentionEmails, attentionRuns, attentionScope, dueItems } from './attention.js';
import { can } from './areaRules.js';
import { emailCounts } from './email.js';
import { listTodayNotices } from './recipes/engine.js';
import { latestSettings } from './settings.js';
import { describeStepRun } from '../../../src/lib/stepSummary.js';
import { calendarDay, shiftDay } from '../../../src/lib/calendar.js';

/** Live projects, whether any is behind, and the calendar for today plus the next 7 days. */
async function projectWork(db, { ids, propertyId, day, owner }, access) {
  const [start, end] = [day, shiftDay(day, 8)];
  const params = [day, start, end];
  const where = ['deleted_at IS NULL'];
  if (ids) where.push(`entity_id = ANY($${params.push(ids)})`);
  if (propertyId) where.push(`property_id = $${params.push(propertyId)}`);
  const { rows: [work] } = !can(access, 'work') ? { rows: [{ live: 0, behind: false, tasks: [] }] } : await db.query(`
    WITH visible AS (SELECT id, name, (SELECT p.name FROM properties p WHERE p.id = projects.property_id) AS property_name FROM projects WHERE ${where.join(' AND ')})
    SELECT count(DISTINCT t.project_id) FILTER (WHERE t.done_at IS NULL AND t.due_on < $1::date)::int AS overdue,
      count(DISTINCT t.project_id) FILTER (WHERE t.done_at IS NULL)::int AS live,
      coalesce(bool_or(t.done_at IS NULL AND t.due_on < $1::date), false) AS behind,
      coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'project_id', t.project_id, 'project_name', p.name, 'property_name', p.property_name, 'due_on', t.due_on, 'done_at', t.done_at, 'owner_user_id', t.owner_user_id)
        ORDER BY t.due_on, t.id) FILTER (WHERE t.due_on >= $2::date AND t.due_on < $3::date), '[]') AS tasks
    FROM visible p JOIN tasks t ON t.project_id = p.id`, params);
  // The owner's calendar spans all properties and includes personal events.
  work.viewings = owner && can(access, 'calendar') ? (await db.query(`
    SELECT id, title, scheduled_for, all_day, event_type, source, status, owner_user_id FROM viewings
    WHERE scheduled_for >= ($1::date::timestamp AT TIME ZONE 'Europe/London')
      AND scheduled_for < ($2::date::timestamp AT TIME ZONE 'Europe/London')
    ORDER BY scheduled_for`, [start, end])).rows : [];
  return work;
}

// For a step with no name of its own.
const STEP_WORDS = {
  'email.send': 'Email', 'sms.send': 'Text message', 'call.place': 'AI call', 'wait.duration': 'Wait', 'wait.event': 'Wait for a reply', 'approval.ask': 'Your approval',
  'calendar.add': 'Calendar event', log: 'Note on the record', 'ai.decide': 'AI decision', branch: 'Check a condition',
};
const RUN_OPEN = ['running', 'waiting', 'awaiting_approval', 'paused'];

/**
 * The last recipes to run, each with what it did and what it has still to do (F-379). Practice runs are
 * left out. What happened is worked out from the steps by fixed wording, not written by AI.
 */
export async function recentRuns(db, { ids, propertyId }, limit = 5) {
  const params = [limit];
  const where = ['NOT rr.dry_run', 'rr.parent_run_id IS NULL'];
  if (ids) where.push(`(rr.property_id IS NULL OR p.entity_id = ANY($${params.push(ids)}))`);
  if (propertyId) where.push(`rr.property_id = $${params.push(propertyId)}`);
  const runs = (await db.query(
    `SELECT rr.id, rr.status, rr.started_at, rr.finished_at, rr.current_step_id, coalesce(r.name, 'Deleted recipe') AS recipe_name,
            p.name AS property_name, v.snapshot
       FROM recipe_runs rr LEFT JOIN recipes r ON r.id = rr.recipe_id LEFT JOIN properties p ON p.id = rr.property_id
       LEFT JOIN recipe_versions v ON v.recipe_id = rr.recipe_id AND v.version = rr.recipe_version
      WHERE ${where.join(' AND ')} ORDER BY rr.started_at DESC, rr.id LIMIT $1`, params)).rows;
  if (!runs.length) return [];
  const all = (await db.query(
    `SELECT s.*, (SELECT json_agg(json_build_object('to_number', c.to_number, 'status', c.status, 'summary', c.summary, 'duration_sec', c.duration_sec))
                    FROM call_records c WHERE c.step_run_id = s.id) AS calls
       FROM recipe_step_runs s WHERE s.run_id = ANY($1) ORDER BY s.created_at, s.item_index NULLS FIRST`, [runs.map((r) => r.id)])).rows;
  return runs.map(({ snapshot, current_step_id: current, ...run }) => {
    const steps = snapshot?.steps || [];
    const named = new Map(steps.map((s) => [s.id, s]));
    const say = (s) => {
      const step = named.get(s.step_id);
      return {
        key: s.id, name: step?.name || STEP_WORDS[step?.type] || 'Step', failed: s.status === 'failed',
        // Only why it stopped or what it is waiting for. What a call or an AI step wrote is on the run's page (F-509).
        text: s.status === 'succeeded' ? null : describeStepRun(s, { stepType: step?.type, stepName: step?.name }),
      };
    };
    const mine = all.filter((s) => s.run_id === run.id);
    const open = RUN_OPEN.includes(run.status);
    const doing = open ? mine.filter((s) => ['pending', 'running', 'waiting'].includes(s.status)) : [];
    // Steps not reached yet, in the order written. A recipe that branches may skip some of them.
    const seen = new Set(mine.map((s) => s.step_id));
    const at = steps.findIndex((s) => s.id === current);
    const later = open ? steps.slice(at + 1).filter((s) => !seen.has(s.id)) : [];
    return {
      ...run,
      done: mine.filter((s) => ['succeeded', 'failed'].includes(s.status)).slice(-6).map(say),
      next: [...doing.map(say), ...later.map((s) => ({ key: s.id, name: s.name || s.id, text: null }))].slice(0, 6),
    };
  });
}

// The five latest runs cannot tell us how many finished today or which wakes next.
// Use the same UK day as the calendar, including on clock changes.
async function automationSummary(db, { ids, propertyId, day, now }) {
  const params = [day, now];
  const where = ['NOT rr.dry_run', 'rr.parent_run_id IS NULL'];
  if (ids) where.push(`p.entity_id = ANY($${params.push(ids)})`);
  if (propertyId) where.push(`rr.property_id = $${params.push(propertyId)}`);
  const scope = `FROM recipe_runs rr LEFT JOIN properties p ON p.id = rr.property_id`;
  const allowed = where.join(' AND ');
  const { rows } = await db.query(`
    SELECT (SELECT count(*)::int ${scope} WHERE ${allowed} AND rr.status = 'completed'
              AND rr.finished_at >= ($1::date::timestamp AT TIME ZONE 'Europe/London')
              AND rr.finished_at < (($1::date + 1)::timestamp AT TIME ZONE 'Europe/London')) AS completed,
           (SELECT json_build_object('id', rr.id, 'name', r.name, 'at', s.wake_at)
              ${scope} JOIN recipe_step_runs s ON s.run_id = rr.id JOIN recipes r ON r.id = rr.recipe_id
             WHERE ${allowed} AND rr.status IN ('waiting','running') AND s.status IN ('pending','waiting')
               AND s.wake_at >= $2 ORDER BY s.wake_at, rr.id LIMIT 1) AS next`, params);
  return rows[0];
}

export async function todaySummary(db, access, { entity_id: entityId = null, property_id: propertyId = null, view } = {}, now = new Date()) {
  const owner = Boolean(access.isOwner);
  const ids = attentionScope(access, entityId);
  const settings = await latestSettings(db);
  const day = calendarDay(now);
  const scope = { ids, propertyId };
  const [items, work, emails, runs, notices, waiting, recent, automation] = await Promise.all([
    dueItems(db, { access, entityId, propertyId, now, settings }),
    projectWork(db, { ids, propertyId, day, owner }, access),
    owner && can(access, 'email') ? attentionEmails(db, { ...scope, limit: 500 }) : [],
    owner && can(access, 'recipes') ? attentionRuns(db, scope) : [],
    owner && can(access, 'recipes') ? listTodayNotices(db) : [],
    owner && can(access, 'email') ? emailCounts(db, { waiting: 'true', entity_id: entityId, property_id: propertyId }) : null,
    owner && can(access, 'recipes') ? recentRuns(db, scope) : [],
    view === 'focus' && owner && can(access, 'recipes') ? automationSummary(db, { ...scope, day, now }) : null,
  ]);
  return {
    ...(automation && { automation }),
    day,
    items: items.map(({ key, type, title, detail, due_on, href, tone, alert, priority }) => ({ key, type, title, detail, due_on, href, tone, alert, priority })),
    work,
    emails: emails.map(({ id, subject, from_name, from_address, attention_reason, attention_level }) => ({ id, subject, from_name, from_address, attention_reason, attention_level })),
    runs: runs.map(({ id, status, recipe_name, property_name, ai_review }) => ({ id, status, recipe_name, property_name, summary: ai_review?.summary || ai_review?.recommendation || null })),
    notices: notices.map(({ id, run_id, title, message, record_type, record_id, as_priority }) => ({ id, run_id, title, message, as_priority, call_id: record_type === 'call' ? record_id : null })),
    waiting,
    recent,
  };
}
