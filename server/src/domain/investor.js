import { waitingForReply } from './email.js';
import { incomeTaxSplit } from './ownership.js';
import { readState } from './state.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { certificateCounts, certificateWaits, letOnlyKeys } from './certificates.js';
import { setting } from './settings.js';
import { today } from './ids.js';
import { capitalPlan } from './lending.js';
import { forecastsFor } from './cashflow.js';
import { goalProgress } from './planning.js';
import { projectFunding } from './capital.js';
import { analyseDeal } from '../../../src/lib/analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions, milestoneStage } from '../../../src/lib/defaults.js';
import { badRequest } from './errors.js';
import { formatAuditEvent } from './history.js';

export async function investorSearch(db, q) {
  if (!q?.trim()) return [];
  const term = ['%' + q.trim() + '%'];
  const mail = await db.query(
    "SELECT id,subject AS title,'/email/' || id AS path FROM emails WHERE subject ILIKE $1 OR body_text ILIKE $1 ORDER BY received_at DESC LIMIT 5",
    term,
  );
  const docs = await db.query(
    "SELECT id,filename AS title,record_type FROM attachments WHERE filename ILIKE $1 OR search @@ websearch_to_tsquery('english',$2::text) ORDER BY created_at DESC LIMIT 5",
    [...term, q.trim()],
  );
  const candidates = await db.query(
    `SELECT id,listing->>'address' AS title,concat_ws(' · ',listing->>'postcode',status) AS sub,
      'inbox' AS kind,'/deal-inbox/' || id AS path FROM deal_candidates
      WHERE status IN ('new','shortlisted') AND (listing->>'address' ILIKE $1 OR
      replace(listing->>'postcode',' ','') ILIKE replace($1,' ',''))
      ORDER BY first_seen_at DESC LIMIT 5`,
    term,
  );
  return [...candidates.rows, ...mail.rows, ...docs.rows];
}

// A recorded purchase does not prove that the owner ticked off every prior
// check. Keep these visible separately from work now ready to start. Compare
// keys in the project's saved template version so renamed stages still work.
function propertySteps(templates, tasks) {
  const earlier = new Set();
  for (const project of templates) {
    const keys = (project.stages || []).flatMap((s) => (s.tasks || []).map((t) => t.key));
    for (const key of keys.slice(0, Math.max(0, keys.indexOf('completion')))) earlier.add(project.id + ':' + key);
  }
  const priorChecks = [];
  let next = null;
  for (const { ready, key, ...task } of tasks) {
    task.path = '/project/' + task.project_id + '?task=' + encodeURIComponent(task.id);
    if (key && earlier.has(task.project_id + ':' + key)) priorChecks.push(task);
    else if (ready && !next) next = task;
  }
  return { next, priorChecks };
}

export async function propertyHistory(db, id) {
  const rows = async (sql) => (await db.query(sql, [id])).rows;
  const projects = await rows('SELECT id,name,deal_id,stage FROM projects WHERE property_id=$1');
  const deals = await rows(
    `SELECT id, data->>'address' AS address,stage FROM deals WHERE property_id=$1 OR data->>'propertyId'=$1 OR id IN (SELECT deal_id FROM projects WHERE property_id=$1)`,
  );
  const changes = await rows(`SELECT * FROM audit_log
    WHERE (record_type IN ('property','properties') AND record_id=$1) OR after->>'property_id'=$1 OR
      after->>'project_id' IN (SELECT id FROM projects WHERE property_id=$1) OR (record_type='deals' AND after->'data'->>'propertyId'=$1)
    ORDER BY at DESC LIMIT 150`);
  const other = await rows(`WITH linked AS (SELECT id FROM projects WHERE property_id=$1)
    SELECT happened_at AS at,summary AS title,'/contact/'||contact_id AS path FROM contact_activities WHERE property_id=$1
    UNION ALL SELECT started_at,'Call · '||status||' · '||summary,'call/'||id
      FROM call_records WHERE property_id=$1 AND provider<>'mock'
    UNION ALL SELECT r.started_at,'Recipe · '||coalesce(rec.name,'Archived')||' · '||replace(r.status,'_',' '),'/recipes/runs/'||r.id
      FROM recipe_runs r LEFT JOIN recipes rec ON rec.id=r.recipe_id WHERE r.property_id=$1 AND NOT r.dry_run
    UNION ALL SELECT created_at,'Maintenance · '||name,'/tasks/'||id FROM projects
      WHERE property_id=$1 AND data->>'type'='maintenance'
    UNION ALL SELECT created_at,text,NULL FROM property_log_entries WHERE property_id=$1 AND ((entry_type='maintenance' AND created_by='maintenance') OR entry_type='meter')
    UNION ALL SELECT received_at,'WhatsApp · '||left(body,120),'/whatsapp/'||id FROM whatsapp_messages WHERE property_id=$1
    UNION ALL SELECT created_at,'Promise · '||name,'/tasks/'||project_id||'/'||id FROM tasks WHERE project_id IN (SELECT id FROM linked) AND data ? 'promiseKey'
    UNION ALL SELECT due_on::timestamptz,'Rent · '||replace(status,'_',' ')||' · £'||received_amount||' of £'||expected_amount,'/property/'||$1||'/money'
      FROM rent_ledger_entries WHERE NOT EXISTS(SELECT 1 FROM freeagent_connections fc WHERE fc.entity_id=rent_ledger_entries.entity_id) AND property_id=$1 AND due_on<=current_date
    UNION ALL SELECT received_at,subject,'/email/'||id FROM emails WHERE property_id=$1
    UNION ALL SELECT created_at,filename,'file/'||id FROM attachments WHERE (record_type='property' AND record_id=$1)
        OR (record_type='project' AND record_id IN (SELECT id FROM linked))
    UNION ALL SELECT date::timestamptz,category || ' · £' || amount,'/property/'||$1||'/money' FROM ledger_lines WHERE property_id=$1 AND source='freeagent'
    UNION ALL SELECT done_at,name,'/project/'||project_id||'?task='||id FROM tasks WHERE project_id IN (SELECT id FROM linked) AND done_at IS NOT NULL
    ORDER BY 1 DESC LIMIT 150`);
  const events = [...changes.map((row) => ({ at: row.at, title: formatAuditEvent(row).summary, path: null })), ...other]
    .sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 150);
  const templates = await rows(`SELECT p.id, tpl.body->'stages' AS stages FROM projects p
    JOIN templates tpl ON p.template_id = tpl.id WHERE p.property_id=$1 AND p.deal_id IS NOT NULL AND EXISTS
    (SELECT 1 FROM tasks c WHERE c.project_id=p.id AND c.data->>'key'='completion' AND c.done_at IS NOT NULL)`);
  const tasks = await rows(`SELECT t.id,t.name,t.due_on,t.project_id,t.stage,t.data->>'key' AS key,c.name AS assignee,
    NOT EXISTS (SELECT 1 FROM tasks dep WHERE dep.id=ANY(t.depends_on) AND dep.done_at IS NULL) AS ready
    FROM tasks t JOIN projects p ON p.id=t.project_id
    LEFT JOIN contacts c ON c.id=t.owner_contact_id AND c.deleted_at IS NULL
    WHERE p.property_id=$1 AND t.done_at IS NULL ORDER BY t.due_on NULLS LAST,t.created_at,t.id`);
  const team = await rows(
    "SELECT DISTINCT c.id,c.name,r.role FROM contacts c JOIN record_links r ON c.id=r.contact_id WHERE c.deleted_at IS NULL AND ((r.record_type='property' AND r.record_id=$1) OR (r.record_type='project' AND r.record_id IN (SELECT id FROM projects WHERE property_id=$1)))",
  );
  return { projects, deals, events, team, ...propertySteps(templates, tasks) };
}

export async function buyerFor(db, id) {
  const e = (await db.query('SELECT kind,married_couple FROM entities WHERE id=$1', [id])).rows[0];
  if (!e) throw badRequest('Choose an owning entity');
  if (e.kind === 'ltd_company') return { type: 'company', owners: [] };
  const shares = (
    await db.query(
      'SELECT s.*,p.other_income FROM entity_shares s JOIN people p ON p.id=s.person_id WHERE s.entity_id=$1',
      [id],
    )
  ).rows;
  const owners = incomeTaxSplit(e, shares, today()).map((o) => ({
    share: o.share,
    income: shares.find((r) => r.person_id === o.person_id)?.other_income ?? null,
  }));
  return { type: 'individual', owners };
}

export async function business(db, entityId) {
  const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
  const state = await readState(db);
  const entities = await rows(
    'SELECT id,name FROM entities WHERE archived_at IS NULL AND ($1::text IS NULL OR id=$1)',
    [entityId],
  );
  if (entityId && !entities.length) throw badRequest('Choose an active entity');
  const ids = [entities.map((e) => e.id)];
  const on = today();
  const projects = await projectFunding(db, ids[0], on);
  const capital = await capitalPlan(db, { at: on, entityIds: ids[0], projects });
  const forecasts = [];
  const positions = new Map(capital.entities.map(row => [row.entity_id, row]));
  const projections = await forecastsFor(db, ids[0], { from: on, positions });
  for (const f of projections) {
    const c = positions.get(f.entity_id);
    forecasts.push({
      ...f,
      buyer: await buyerFor(db, f.entity_id),
      opportunities: c.properties.filter((p) => p.worthIt),
      committed: c.committed,
      incomplete: c.incomplete,
      knownHeadroom: c.knownHeadroom,
      available: c.availableToday,
    });
  }
  const automations = await rows(`SELECT r.id,rec.name,p.name AS property_name,r.status,r.updated_at,
    (SELECT min(wake_at) FROM recipe_step_runs WHERE run_id=r.id AND status IN ('pending','waiting')) AS wake_at
    FROM recipe_runs r JOIN recipes rec ON rec.id=r.recipe_id LEFT JOIN properties p ON p.id=r.property_id
    WHERE NOT r.dry_run AND (p.entity_id=ANY($1) OR ($2 AND r.property_id IS NULL))
    AND (r.status IN ('running','waiting','paused') OR (r.status='failed' AND r.updated_at>now()-interval '7 days'))
    ORDER BY (r.status='failed') DESC,r.updated_at DESC LIMIT 10`,[ids[0],!entityId]);
  const missingInputs = await rows(`SELECT rec.name,p.id,p.name AS property_name,a.detail->>'problem' AS problem
    FROM recipe_audit_events a JOIN properties p ON p.id=a.detail->>'propertyId'
    JOIN recipes rec ON rec.id=a.detail->>'recipeId' AND rec.enabled
    WHERE a.type='trigger.missing_input' AND a.at>now()-interval '7 days' AND p.entity_id=ANY($1)
    AND NOT EXISTS (SELECT 1 FROM recipe_runs r WHERE r.recipe_id=rec.id AND r.inputs->>'recordId'=a.detail->>'itemId'
      AND r.inputs->>'record_due'=a.detail->>'date' AND NOT r.dry_run)
    ORDER BY a.at DESC LIMIT 10`,ids);
  const { waiting, followUpDays } = await waitingForReply(db, entityId);
  const people = await rows(
    `SELECT c.id,c.name,count(*)::int AS assigned,count(t.done_at)::int AS finished,
    count(*) FILTER (WHERE t.due_on<COALESCE(t.done_at::date,current_date))::int AS late
    FROM tasks t JOIN contacts c ON c.id=t.owner_contact_id JOIN projects p ON p.id=t.project_id
    WHERE p.entity_id=ANY($1) AND c.deleted_at IS NULL GROUP BY c.id,c.name`,
    ids,
  );
  const deals = state.deals
    .filter((d) => !d.sample && (!d.buyerId || ids[0].includes(d.buyerId)))
    .map((d) => {
      const a = analyseDeal(d, mergeAssumptions(DEFAULT_ASSUMPTIONS, state.assumptions || {}), {
        ...DEFAULT_BUY_BOX,
        ...state.buyBox,
      });
      return {
        id: d.id,
        address: d.address,
        stage: d.stage,
        agent: d.agent,
        buyerId: d.buyerId,
        awaitingPurchase: !d.propertyId && !d.projectId && d.stage === milestoneStage(state.settings, 'accepted'),
        projectId: d.projectId,
        propertyId: d.propertyId,
        needsAppraisal: a.needsAppraisal,
        inputs: a.needsAppraisal ? { ...a.inputs, ...Object.fromEntries(a.missing.map((k) => [k, null])) } : a.inputs,
        score: a.needsAppraisal ? null : a.score,
        checks: a.needsAppraisal ? [] : a.checks,
        maxOffer: a.needsAppraisal ? null : a.maxOffer,
        monthly: a.needsAppraisal ? null : a.monthly,
        brr: a.needsAppraisal ? null : a.brr,
        ceiling: a.needsAppraisal ? null : a.ceiling,
        missing: a.missing,
      };
    });
  const week = await rows(
    `SELECT p.id,p.name,
      count(*) FILTER(WHERE t.done_at>=now()-interval '7 days')::int AS completed,
      count(*) FILTER(WHERE t.done_at IS NULL AND t.due_on<current_date)::int AS overdue,
      min(t.due_on) FILTER(WHERE t.done_at IS NULL) AS next
    FROM projects p JOIN tasks t ON t.project_id=p.id WHERE p.entity_id=ANY($1) GROUP BY p.id,p.name`,
    ids,
  );
  const health = await rows(
    `SELECT p.id,p.name,p.status,
    (SELECT count(*)::int FROM compliance_items c WHERE c.property_id=p.id AND c.status<>'not_needed' AND (c.status='missing' OR c.next_due<current_date) AND ${certificateCounts('c')} AND NOT ${certificateWaits('c','p','current_date','$2')}) AS issues,
    (SELECT count(*)::int FROM tenancies t WHERE t.property_id=p.id AND t.status<>'ended' AND (start_on IS NULL OR start_on<=current_date) AND (ended_on IS NULL OR ended_on>=current_date)) AS tenants,
    (SELECT min(fixed_until) FROM loans l WHERE l.property_id=p.id AND l.fixed_until>=current_date) AS expires
    FROM properties p WHERE p.entity_id=ANY($1) AND p.status<>'sold'`,
    [...ids, letOnlyKeys(await setting(db, 'compliance_rules'))],
  );
  const tenancies = liveOn(
    await rows('SELECT * FROM tenancies WHERE property_id=ANY($1)', [health.map((h) => h.id)]),
    today(),
  );
  for (const h of health) {
    const rents = tenancies.filter((t) => t.property_id === h.id).map(monthlyRent);
    h.rent = rents.length && rents.every((r) => r != null) ? rents.reduce((n, v) => n + v, 0) : null;
    h.target = projects.find((p) => p.property_id === h.id && p.plan?.rent)?.plan.rent;
  }
  return {
    week,
    automations, missingInputs,
    health,
    on: today(),
    forecasts,
    projects,
    people,
    waiting,
    followUpDays,
    deals,
    profile: state.settings?.investorProfile,
    goals: (await goalProgress(db)).filter((g) => !entityId || g.entity_id === entityId),
  };
}
