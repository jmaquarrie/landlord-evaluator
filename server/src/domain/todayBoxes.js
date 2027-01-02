// The figures in the boxes added to Today (F-456). The list of boxes is src/lib/todayBoxes.js.
import { calendarDay } from '../../../src/lib/calendar.js';
import { PROFIT_THIS_MONTH, boxById } from '../../../src/lib/todayBoxes.js';
import { boxArea } from '../../../src/lib/areas.js';
import { can } from './areaRules.js';
import { attentionScope } from './attention.js';
import { booksWhere } from './ledgerPolicy.js';
import { round2 } from '../../../src/lib/finance/payments.js';
import { certificateCounts, certificateWaits, letOnlyKeys } from './certificates.js';
import { setting } from './settings.js';
import { followUps } from './prospecting.js';
import { monthlyRent } from './tenancies.js';

const plus = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const TASKS = 'FROM tasks t JOIN projects j ON j.id = t.project_id WHERE j.deleted_at IS NULL';
const LOANS = "FROM loans l LEFT JOIN properties p ON p.id = l.property_id WHERE (p.id IS NULL OR p.status <> 'sold')";
const LIVE = "t.status <> 'ended' AND (t.start_on <= $1 OR (t.start_on IS NULL AND t.status <> 'upcoming')) AND (t.ended_on IS NULL OR t.ended_on >= $1)";
const OF_TASK = { entity: 'j.entity_id', property: 'j.property_id' };
const OF_PROPERTY = { entity: 'p.entity_id', property: 'p.id' };
const OF_ENTITY_LINE = { entity: 'l.entity_id', property: 'l.property_id' };

/**
 * { id: number | null } for each box asked for. null: it can't be counted for what is picked,
 * such as contacts for one property, or the books have nothing in them yet. Unknown ids, and owner-only ones for other people, are left out.
 */
export async function todayBoxes(db, { ids: wanted = [], access, entityId = null, propertyId = null, now = new Date() }) {
  const on = calendarDay(now);
  const scope = attentionScope(access, entityId);
  const everything = !entityId && !propertyId; // contacts and opportunities belong to no one entity

  /** Rows limited to the entities and property picked. */
  const rows = async (sql, { entity, property }, params = []) => {
    const values = [...params];
    let where = '';
    if (scope) where += ` AND ${entity} = ANY($${values.push(scope)})`;
    if (propertyId) where += ` AND ${property} = $${values.push(propertyId)}`;
    return (await db.query(sql + where, values)).rows;
  };
  const count = async (sql, of, params) => Number((await rows(`SELECT count(*) AS n ${sql}`, of, params))[0].n);
  const countAll = async (sql, params) => (everything ? Number((await db.query(`SELECT count(*) AS n ${sql}`, params)).rows[0].n) : null);

  const figures = {
    'inbox:unread': async () => {
      const [emails, calls, wa] = await Promise.all([
        count("FROM emails m WHERE m.direction='in' AND m.status='new' AND (m.remind_at IS NULL OR m.remind_at<=now())",
          { entity: 'm.entity_id', property: 'm.property_id' }).catch(() => 0),
        count("FROM call_records c LEFT JOIN properties p ON p.id = c.property_id WHERE c.inbox_state='new' AND (c.remind_at IS NULL OR c.remind_at<=now())",
          { entity: 'p.entity_id', property: 'c.property_id' }).catch(() => 0),
        count("FROM whatsapp_messages m WHERE m.direction='in' AND m.status='new' AND (m.remind_at IS NULL OR m.remind_at<=now())",
          { entity: 'm.entity_id', property: 'm.property_id' }).catch(() => 0),
      ]);
      return emails + calls + wa;
    },
    'whatsapp:unread': () => count("FROM whatsapp_messages m WHERE m.direction='in' AND m.status='new' AND (m.remind_at IS NULL OR m.remind_at<=now())",
      { entity: 'm.entity_id', property: 'm.property_id' }),
    'deals:viewings': () => count(`FROM viewings v LEFT JOIN properties p ON p.id = v.property_id LEFT JOIN deals d ON d.id = v.deal_id
        WHERE v.status = 'scheduled' AND v.event_type = 'viewing' AND v.scheduled_for >= $1`,
      { entity: 'coalesce(p.entity_id, d.entity_id)', property: 'v.property_id' }, [new Date(now).toISOString()]),
    'deals:added': () => count('FROM deals d WHERE d.created_at >= $1', { entity: 'd.entity_id', property: 'd.property_id' }, [plus(on, -30)]),
    'properties:owned': () => count("FROM properties p WHERE p.status <> 'sold'", OF_PROPERTY),
    // The same meaning of empty as "Visit empty property" in attention.js.
    'properties:empty': () => count(`FROM properties p WHERE p.status <> 'sold' AND (p.acquired_on IS NULL OR p.acquired_on <= $1)
        AND NOT EXISTS (SELECT 1 FROM tenancies t WHERE t.property_id = p.id AND ${LIVE})
        AND (p.status <> 'let' OR EXISTS (SELECT 1 FROM tenancies t WHERE t.property_id = p.id))`, OF_PROPERTY, [on]),
    'compliance:due': async () => count(`FROM compliance_items c JOIN properties p ON p.id = c.property_id
        WHERE p.status <> 'sold' AND c.status <> 'not_needed' AND (c.status = 'missing' OR c.next_due <= $1) AND ${certificateCounts('c')} AND NOT ${certificateWaits('c', 'p', '$2', '$3')}`, OF_PROPERTY, [plus(on, 60), on, letOnlyKeys(await setting(db, 'compliance_rules'))]),
    'tenancies:rent': async () => {
      const live = await rows(`SELECT t.rent, t.rent_frequency FROM tenancies t JOIN properties p ON p.id = t.property_id WHERE p.status <> 'sold' AND ${LIVE}`, OF_PROPERTY, [on]);
      return round2(live.reduce((sum, t) => sum + (monthlyRent(t) || 0), 0));
    },
    'tasks:overdue': () => count(`${TASKS} AND t.done_at IS NULL AND t.due_on < $1`, OF_TASK, [on]),
    'tasks:week': () => count(`${TASKS} AND t.done_at IS NULL AND t.due_on BETWEEN $1 AND $2`, OF_TASK, [on, plus(on, 7)]),
    'tasks:done': () => count(`${TASKS} AND t.done_at >= $1`, OF_TASK, [plus(on, -7)]),
    'contacts:follow': async () => (everything ? (await followUps(db, { on, withinDays: 0 })).length : null),
    'contacts:new': () => countAll('FROM contacts WHERE deleted_at IS NULL AND created_at >= $1', [plus(on, -30)]),
    'loans:ending': () => count(`${LOANS} AND l.fixed_until BETWEEN $1 AND $2`, OF_ENTITY_LINE, [on, plus(on, 183)]),
    'loans:debt': async () => Math.round(Number((await rows(`SELECT coalesce(sum(l.balance), 0) AS debt ${LOANS}`, OF_ENTITY_LINE))[0].debt)),
    'insurance:due': () => count("FROM insurance_policies i LEFT JOIN properties p ON p.id = i.property_id WHERE (p.id IS NULL OR p.status <> 'sold') AND i.renews_on <= $1",
      { entity: 'i.entity_id', property: 'i.property_id' }, [plus(on, 60)]),
    // Income less running costs, as Finance › Overview shows it: buying and improving a property is left out.
    [PROFIT_THIS_MONTH]: async () => {
      // Signed revenue adds to net regardless of the income/cost label. Keep capital-only
      // months at zero and distinguish them from months with no authoritative lines.
      const [total] = await rows(`SELECT sum(CASE WHEN l.capital_or_revenue = 'capital' THEN 0 ELSE l.amount END) AS net
        FROM ledger_lines l WHERE l.date BETWEEN $1 AND $2 AND ${booksWhere('l')}`,
        OF_ENTITY_LINE, [`${on.slice(0, 7)}-01`, on]);
      return total.net == null ? null : round2(Number(total.net));
    },
    'recipes:active': () => count("FROM recipe_runs r LEFT JOIN properties p ON p.id = r.property_id WHERE NOT r.dry_run AND r.parent_run_id IS NULL AND r.status IN ('running', 'waiting', 'awaiting_approval', 'paused')",
      { entity: 'p.entity_id', property: 'r.property_id' }),
  };
  const asked = [...new Set(wanted)].filter((id) => Object.hasOwn(figures, id) && (access.isOwner || !boxById(id)?.ownerOnly) && can(access, boxArea(id)));
  return Object.fromEntries(await Promise.all(asked.map(async (id) => [id, await figures[id]()])));
}
