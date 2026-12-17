import { incomeTaxSplit } from './ownership.js';
import { readState } from './state.js';
import { liveOn, monthlyRent } from './tenancies.js';
import { today } from './ids.js';
import { capitalPlan } from './lending.js';
import { forecastFor } from './cashflow.js';
import { goalProgress } from './planning.js';
import { booksEntities, booksLines } from './freeagentMirror.js';
import { analyseDeal } from '../../../src/lib/analyse.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { badRequest } from './errors.js';

export async function investorSearch(db, q) {
  if (!q?.trim()) return [];
  const term = ['%' + q.trim() + '%'];
  const mail = await db.query(
    "SELECT id,subject AS title,'/email/' || id AS path FROM emails WHERE subject ILIKE $1 OR body_text ILIKE $1 ORDER BY received_at DESC LIMIT 5",
    term,
  );
  const docs = await db.query(
    "SELECT id,filename AS title FROM attachments WHERE filename ILIKE $1 OR search @@ websearch_to_tsquery('english',$1::text) ORDER BY created_at DESC LIMIT 5",
    term,
  );
  return [...mail.rows, ...docs.rows];
}

export async function propertyHistory(db, id) {
  const rows = async (sql) => (await db.query(sql, [id])).rows;
  const projects = await rows('SELECT id,name,deal_id,stage FROM projects WHERE property_id=$1');
  const deals = await rows(
    `SELECT id, data->>'address' AS address,stage FROM deals WHERE property_id=$1 OR data->>'propertyId'=$1 OR id IN (SELECT deal_id FROM projects WHERE property_id=$1)`,
  );
  const events = await rows(`WITH linked AS (SELECT id FROM projects WHERE property_id=$1)
    SELECT at, action || ' · ' || record_type || ' · ' || actor AS title, NULL AS path FROM audit_log
      WHERE (record_type IN ('property','properties') AND record_id=$1) OR after->>'property_id'=$1 OR
        after->>'project_id' IN (SELECT id FROM linked) OR (record_type='deals' AND after->'data'->>'propertyId'=$1)
    UNION ALL SELECT happened_at,summary,'/contact/'||contact_id FROM contact_activities WHERE property_id=$1
    UNION ALL SELECT received_at,subject,'/email/'||id FROM emails WHERE property_id=$1
    UNION ALL SELECT created_at,filename,'file/'||id FROM attachments WHERE (record_type='property' AND record_id=$1)
        OR (record_type='project' AND record_id IN (SELECT id FROM linked))
    UNION ALL SELECT date::timestamptz,category || ' · £' || amount,'/property/'||$1||'/money' FROM ledger_lines WHERE property_id=$1 AND source='freeagent'
    UNION ALL SELECT done_at,name,'/project/'||project_id FROM tasks WHERE project_id IN (SELECT id FROM linked) AND done_at IS NOT NULL
    ORDER BY 1 DESC LIMIT 150`);
  const next = await rows(`SELECT t.name,t.due_on,t.project_id FROM tasks t JOIN projects p ON p.id=t.project_id
    WHERE p.property_id=$1 AND t.done_at IS NULL AND NOT EXISTS (SELECT 1 FROM tasks dep WHERE dep.id=ANY(t.depends_on) AND dep.done_at IS NULL)
    ORDER BY t.due_on LIMIT 1`);
  const team = await rows(
    "SELECT DISTINCT c.id,c.name,r.role FROM contacts c JOIN record_links r ON c.id=r.contact_id WHERE c.deleted_at IS NULL AND ((r.record_type='property' AND r.record_id=$1) OR (r.record_type='project' AND r.record_id IN (SELECT id FROM projects WHERE property_id=$1)))",
  );
  return { projects, deals, events, team, next: next[0] };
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
  const projects = await rows(
    `SELECT p.id,p.name,p.entity_id,p.property_id,p.deal_id,p.data->'baseline'->'brr' AS plan,p.data->'review'->>'lessons' AS lessons,
      (SELECT sum(amount) FROM project_budget_lines WHERE project_id=p.id) AS budget,
      (SELECT count(*)::int FROM tasks WHERE project_id=p.id AND done_at IS NULL) AS open,
      (SELECT count(*)::int FROM tasks WHERE project_id=p.id) AS total
      FROM projects p WHERE p.entity_id=ANY($1)`,
    ids,
  );
  const spend = booksLines(
    await rows(
      'SELECT entity_id,project_id,amount,source FROM ledger_lines WHERE entity_id=ANY($1) AND project_id IS NOT NULL',
      ids,
    ),
    await booksEntities(db),
  );
  for (const p of projects) {
    p.spent = spend
      .filter((l) => l.project_id === p.id && l.entity_id === p.entity_id)
      .reduce((n, l) => n - Number(l.amount), 0);
    p.unpriced = Boolean(
      (p.open || !p.total) && ((!p.property_id && p.deal_id && !p.plan) || (!p.plan && p.budget == null)),
    );
    const purchase = !p.property_id && p.plan ? p.plan.cashIn - p.plan.works : 0;
    p.commitment =
      p.open || !p.total || !p.property_id
        ? purchase + Math.max(0, Math.max(p.budget || 0, p.plan?.works || 0) - p.spent)
        : 0;
  }
  const capital = await capitalPlan(db, { at: today(), entityIds: ids[0] });
  const forecasts = [];
  for (const e of entities) {
    const f = await forecastFor(db, e.id, { from: today() });
    const committed = projects.filter((p) => p.entity_id === e.id).reduce((x, p) => x + p.commitment, 0);
    forecasts.push({
      ...f,
      buyer: await buyerFor(db, e.id),
      opportunities: capital.entities.find((c) => c.entity_id === e.id)?.properties.filter((p) => p.worthIt) || [],
      committed,
      incomplete: projects.filter((p) => p.entity_id === e.id && p.unpriced).map((p) => p.name),
      available: f.cashSource === 'not set' ? null : f.startCash - f.reserveTarget - committed,
    });
  }
  const waiting = await rows(
    `SELECT e.id,e.subject,e.received_at,e.to_addresses FROM emails e LEFT JOIN properties p ON p.id=e.property_id
    WHERE e.direction='out' AND e.status NOT IN ('ignored','done') AND NULLIF(e.thread_ref,'') IS NOT NULL AND ($1::text IS NULL OR p.entity_id=$1)
    AND NOT EXISTS (SELECT 1 FROM emails r WHERE r.thread_ref=e.thread_ref AND r.mailbox IS NOT DISTINCT FROM e.mailbox AND r.received_at>e.received_at)
    ORDER BY e.received_at DESC LIMIT 40`,
    [entityId],
  );
  const people = await rows(
    `SELECT c.id,c.name,count(*)::int AS assigned,count(t.done_at)::int AS finished,
    count(*) FILTER (WHERE t.due_on<COALESCE(t.done_at::date,current_date))::int AS late
    FROM tasks t JOIN contacts c ON c.id=t.owner_contact_id JOIN projects p ON p.id=t.project_id
    WHERE p.entity_id=ANY($1) AND c.deleted_at IS NULL GROUP BY c.id,c.name`,
    ids,
  );
  const deals = state.deals
    .filter((d) => !d.sample)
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
        projectId: d.projectId,
        propertyId: d.propertyId,
        inputs: a.inputs,
        score: a.score,
        checks: a.checks,
        maxOffer: a.maxOffer,
        monthly: a.monthly,
        brr: a.brr,
        ceiling: a.ceiling,
        missing: ['purchasePrice', 'arv', 'rent'].filter((k) => !a.inputs[k]),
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
    (SELECT count(*)::int FROM compliance_items c WHERE c.property_id=p.id AND c.status<>'not_needed' AND (c.status='missing' OR c.next_due<current_date)) AS issues,
    (SELECT count(*)::int FROM tenancies t WHERE t.property_id=p.id AND t.status<>'ended' AND (start_on IS NULL OR start_on<=current_date) AND (ended_on IS NULL OR ended_on>=current_date)) AS tenants,
    (SELECT min(fixed_until) FROM loans l WHERE l.property_id=p.id AND l.fixed_until>=current_date) AS expires
    FROM properties p WHERE p.entity_id=ANY($1) AND p.status<>'sold'`,
    ids,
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
    health,
    on: today(),
    forecasts,
    projects,
    people,
    waiting,
    deals,
    profile: state.settings?.investorProfile,
    goals: (await goalProgress(db)).filter((g) => !entityId || g.entity_id === entityId),
  };
}
