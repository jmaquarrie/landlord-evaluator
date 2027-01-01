import { contactFieldHistory, restoreContactField } from '../domain/fieldHistory.js';
import { syncLicences } from '../domain/licences.js';
import { linkEmail } from '../domain/recordEmails.js';
import { todaySummary } from '../domain/todayWork.js';
import { floorPlanRoutes } from './floorPlan.js';
import { booksEntities, booksLines } from '../domain/ledgerPolicy.js';
import { createRecord, deleteRecord, getRecord, listRecords, parseWhole, purgeArchived, resource, restoreRecord, transferProperty, updateRecord } from '../domain/records.js';
import { incomeTaxSplit, lookThrough, validateShares } from '../domain/ownership.js';
import { investorRoutes } from './investor.js';
import { updateProjectTask } from '../domain/purchases.js';
import { projectFromTemplate } from '../domain/projects.js';
import { HttpError, badRequest, notFound } from '../domain/errors.js';
import { listOwners, setOwner } from '../domain/recordOwners.js';
import { audit } from '../domain/audit.js';
import { describeRecord } from '../domain/agentRecords.js';
import { today } from '../domain/ids.js';
import { checkCompaniesHouse, companiesHouseKey, companiesHouseStatus, refreshEntity, saveCompaniesHouseKey } from '../domain/companiesHouse.js';
import { budgetVsActual } from '../domain/budgets.js';
import { setting } from '../domain/settings.js';

import { assertCan, forbidden, requireOwner } from '../domain/access.js';
import { moveTask } from '../domain/taskMove.js';
import { contactTimeline, hideOnTimeline } from '../domain/contactTimeline.js';
import { todayBoxes } from '../domain/todayBoxes.js';
import { todayBriefing } from '../domain/todayBriefing.js';
import { linkContactEmails } from '../domain/email.js';

/** Who is asking. The sign-in check in app.js sets it; without it nobody is let in. */
export const accessOf = (req) => {
  if (!req.access) throw new HttpError(401, 'Sign in first');
  return req.access;
};
export const actorOf = (req) => accessOf(req).actor;

export default async function recordRoutes(app, { db, companiesHouseKey: serverKey = process.env.COMPANIES_HOUSE_API_KEY, fetchImpl }) {
  investorRoutes(app, db);
  floorPlanRoutes(app, db);
  app.get('/api/today', (req) => todaySummary(db, accessOf(req), req.query));
  // The figure boxes a person added to Today (domain/todayBoxes.js).
  app.get('/api/today/boxes', (req) => todayBoxes(db, { access: accessOf(req), ids: String(req.query.ids || '').split(',').slice(0, 40),
    entityId: req.query.entity_id || null, propertyId: req.query.property_id || null }));
  app.get('/api/today/briefing', (req) => todayBriefing(db, accessOf(req), req.query));
  // Company filing dates from Companies House, for one entity or (owner) every company.
  app.post('/api/entities/:id/companies-house', async (req) => {
    const access = accessOf(req);
    const entity = await getRecord(db, 'entities', req.params.id, { access });
    await assertCan(db, resource('entities'), access, entity, 'write');
    const { key } = await companiesHouseKey(db, serverKey);
    return refreshEntity(db, entity, { key, fetchImpl, actor: actorOf(req) });
  });
  app.post('/api/companies-house/refresh', async (req) => {
    requireOwner(accessOf(req));
    const { rows } = await db.query("SELECT * FROM entities WHERE company_number IS NOT NULL AND company_number <> '' AND archived_at IS NULL");
    const { key } = await companiesHouseKey(db, serverKey);
    const results = [];
    for (const e of rows) {
      try {
        const r = await refreshEntity(db, e, { key, fetchImpl, actor: actorOf(req) });
        results.push({ id: e.id, name: e.name, ok: true, accounts_due: r.entity.accounts_due, confirmation_due: r.entity.confirmation_due });
      } catch (err) {
        results.push({ id: e.id, name: e.name, ok: false, error: err.message });
      }
    }
    return results;
  });
  // Budget vs actual for a project: budget lines vs ledger lines tagged with the project.
  app.get('/api/projects/:id/budget', async (req) => {
    const access = accessOf(req);
    const project = await getRecord(db, 'projects', req.params.id, { access });
    let propertyId = project.property_id || null;
    if (!propertyId && project.deal_id) {
      const dealRow = (await db.query("SELECT property_id, data->>'propertyId' AS data_property_id FROM deals WHERE id = $1", [project.deal_id])).rows[0];
      const resolved = dealRow?.property_id || dealRow?.data_property_id || null;
      if (resolved) {
        const owned = (await db.query('SELECT id FROM properties WHERE id = $1 AND entity_id = $2', [resolved, project.entity_id])).rows[0];
        if (owned) {
          propertyId = owned.id;
          await db.query('UPDATE projects SET property_id = $2, updated_at = now() WHERE id = $1 AND property_id IS NULL', [project.id, propertyId]);
        }
      }
    }
    const budget = (await db.query('SELECT * FROM project_budget_lines WHERE project_id = $1 ORDER BY position, created_at', [project.id])).rows;
    const ledger = (await db.query('SELECT * FROM ledger_lines WHERE project_id = $1 ORDER BY date', [project.id])).rows
      .filter((l) => access.isOwner || access.read.has(l.entity_id));
    const actual = booksLines(ledger, await booksEntities(db));
    const property = propertyId
      ? (await db.query('SELECT id, name, freeagent_ref FROM properties WHERE id = $1', [propertyId])).rows[0] || null
      : null;
    const freeagentConnected = Boolean(
      (await db.query('SELECT 1 FROM freeagent_connections WHERE entity_id = $1 LIMIT 1', [project.entity_id])).rows[0],
    );
    const available = access.isOwner && propertyId ? (await db.query(
      "SELECT id,date,description,amount,category FROM ledger_lines WHERE entity_id=$1 AND property_id=$2 AND source='freeagent' AND project_id IS NULL ORDER BY date DESC",
      [project.entity_id, propertyId])).rows : [];
    const taskCounts = (await db.query(
      'SELECT count(*)::int AS total, count(*) FILTER (WHERE done_at IS NULL)::int AS open FROM tasks WHERE project_id = $1',
      [project.id],
    )).rows[0];
    const closed = Boolean(project.deleted_at)
      || (taskCounts?.total > 0 && taskCounts?.open === 0)
      || /^(closed|completed|archived|done)$/i.test(String(project.stage || '').trim());
    return {
      project_id: project.id,
      property_id: propertyId,
      property,
      freeagentConnected,
      budget,
      ledger: actual,
      available,
      ...budgetVsActual(budget, actual, (await setting(db, 'project_budget')) || {}, { closed }),
    };
  });
  app.get('/api/companies-house/config', async () => ({ available: (await companiesHouseStatus(db, serverKey)).configured }));
  // The key itself is never sent back.
  app.get('/api/companies-house/key', async (req) => {
    requireOwner(accessOf(req));
    return companiesHouseStatus(db, serverKey);
  });
  app.put('/api/companies-house/key', async (req) => {
    const access = accessOf(req);
    requireOwner(access);
    if (access.automation) throw forbidden('Sign in to change keys.');
    if (typeof req.body?.key !== 'string') throw badRequest('Paste the key.');
    return saveCompaniesHouseKey(db, req.body.key, { actor: access.actor, serverKey });
  });
  app.post('/api/companies-house/key/check', async (req) => {
    requireOwner(accessOf(req));
    return checkCompaniesHouse(db, { serverKey, fetchImpl });
  });

  // Ownership view: shares in force, tax split and look-through for an entity on a date.
  app.get('/api/entities/:id/ownership', async (req) => {
    const at = req.query.at || today();
    const entity = await getRecord(db, 'entities', req.params.id, { access: accessOf(req) });
    const shares = (await db.query('SELECT * FROM entity_shares WHERE entity_id = $1', [entity.id])).rows;
    return {
      at,
      entity,
      problems: validateShares(shares, at),
      lookThrough: lookThrough(shares, at),
      incomeTaxSplit: incomeTaxSplit(entity, shares, at),
    };
  });

  app.post('/api/properties/:id/transfer', async (req) =>
    transferProperty(db, req.params.id, req.body || {}, { access: accessOf(req) }));

  // Start a project from a specific template version: creates the project and its dated tasks.
  app.post('/api/projects/from-template', async (req, reply) => {
    const out = await db.transaction((tx) => projectFromTemplate(tx, req.body || {}, { access: accessOf(req) }));
    reply.code(201);
    return out;
  });

  app.get('/api/audit', async (req) => {
    requireOwner(accessOf(req));
    const limit = parseWhole(req.query.limit, { fallback: 200, min: 1, max: 2000, name: 'limit' });
    if (req.query.runId) {
      return (await db.query(
        `SELECT * FROM recipe_audit_events WHERE run_id = $1 ORDER BY at DESC LIMIT ${limit}`,
        [req.query.runId],
      )).rows;
    }
    const params = [];
    const where = [];
    if (req.query.record_type) where.push(`record_type = $${params.push(req.query.record_type)}`);
    if (req.query.record_id) where.push(`record_id = $${params.push(req.query.record_id)}`);
    return (await db.query(
      `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ${limit}`,
      params,
    )).rows;
  });

  // Everything with one contact, newest first, and which cards are put away (domain/contactTimeline.js).
  app.get('/api/contacts/:id/timeline', async (req) => contactTimeline(db, req.params.id, { access: accessOf(req), limit: req.query.limit, kind: req.query.kind, from: req.query.from, to: req.query.to }));
  app.get('/api/contacts/:id/field-history', async (req) => contactFieldHistory(db, req.params.id, String(req.query.field || ''), { access: accessOf(req) }));
  app.post('/api/contacts/:id/field-history/restore', async (req) => db.transaction(async (tx) => {
    const contact = await restoreContactField(tx, req.params.id, req.body || {}, { access: accessOf(req) });
    if (req.body?.field === 'email' && contact.email) await linkContactEmails(tx, contact.id, { actor: actorOf(req) });
    return contact;
  }));
  app.put('/api/contacts/:id/timeline', async (req) => hideOnTimeline(db, req.params.id, req.body?.key, req.body?.hidden === true, { access: accessOf(req) }));

  app.post('/api/contacts/purge-archived', async (req) => {
    requireOwner(accessOf(req));
    return purgeArchived(db);
  });

  // Comments are appended atomically. Generic task edits cannot rewrite the author or history.
  app.post('/api/tasks/:id/comments', async (req) => db.transaction(async tx => {
    const access = accessOf(req);
    const task = await getRecord(tx, 'tasks', req.params.id, {access});
    await assertCan(tx, resource('tasks'), access, task, 'write');
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim()) throw badRequest('Write a comment first.');
    const comment = {text:text.trim(), author:access.actor, at:new Date().toISOString()};
    const {rows} = await tx.query('UPDATE tasks SET comments=comments || $2::jsonb, updated_at=now() WHERE id=$1 RETURNING *',
      [task.id, JSON.stringify([comment])]);
    await audit(tx,{actor:access.actor,action:'comment',recordType:'tasks',recordId:task.id,after:comment});
    return rows[0];
  }));

  // Move a task and its subtasks to another project.
  // Whose a record is (domain/recordOwners.js). Most are changed with the record; recipes and tables here.
  app.get('/api/record-owners', () => listOwners(db));
  app.put('/api/record-owners/:kind/:id', (req) => setOwner(db, req.params.kind, req.params.id, req.body?.owner_user_id, accessOf(req)));

  app.post('/api/tasks/:id/move', async (req) =>
    db.transaction((tx) => moveTask(tx, req.params.id, req.body?.project_id, { access: accessOf(req) })));

  // Generic CRUD for every type in domain/resources.js.
  app.get('/api/:type', async (req) => listRecords(db, req.params.type, req.query, { access: accessOf(req) }));
  app.get('/api/:type/:id', async (req) => getRecord(db, req.params.type, req.params.id, { access: accessOf(req) }));
  // Does this home need a council licence? A slow ward lookup carries on behind the answer, and never stops a save.
  const licencesFor = (req, propertyId) => Promise.race([
    syncLicences(db, { propertyId, ...(fetchImpl ? { fetchImpl } : {}) }).catch((err) => req.log.warn(err, 'Licence checks were not updated')),
    new Promise((done) => { setTimeout(done, 3000).unref(); }),
  ]);
  app.post('/api/:type', async (req, reply) => {
    reply.code(201);
    // ?from_email=ID: made while looking at an email, so link the two (F-360).
    if (req.query.from_email) {
      requireOwner(accessOf(req));
      return db.transaction(async (tx) => {
        const saved = await createRecord(tx, req.params.type, req.body || {}, { access: accessOf(req) });
        await linkEmail(tx, { type: req.params.type, id: saved.id, emailId: req.query.from_email });
        return saved;
      });
    }
    // ?from_call=ID: made while looking at a call, so the call's timeline shows it (F-563).
    if (req.query.from_call) {
      requireOwner(accessOf(req));
      return db.transaction(async (tx) => {
        if (!(await tx.query('SELECT 1 FROM call_records WHERE id = $1', [String(req.query.from_call)])).rows.length) throw notFound('That call is no longer here.');
        const saved = await createRecord(tx, req.params.type, req.body || {}, { access: accessOf(req) });
        const { kind, label, path } = describeRecord(req.params.type, saved);
        await audit(tx, { actor: actorOf(req), action: 'made', recordType: 'calls', recordId: String(req.query.from_call), after: { kind: saved.event_type === 'event' ? 'event' : kind, name: label, path } });
        return saved;
      });
    }
    if (req.params.type === 'tasks') return db.transaction(tx => createRecord(tx, 'tasks', req.body || {}, {access:accessOf(req)}));
    if (req.params.type === 'contacts' && req.body?.email) return db.transaction(async (tx) => {
      const contact = await createRecord(tx, 'contacts', req.body, { access: accessOf(req) });
      await linkContactEmails(tx, contact.id, { actor: actorOf(req) });
      return contact;
    });
    const saved = await createRecord(db, req.params.type, req.body || {}, { access: accessOf(req) });
    if (req.params.type === 'properties') await licencesFor(req, saved.id);
    return saved;
  });
  app.patch('/api/:type/:id', async (req) => {
    const opts = { access: accessOf(req) };
    if (req.params.type === 'tasks')
      return db.transaction((tx) => updateProjectTask(tx, req.params.id, req.body || {}, opts));
    if (req.params.type === 'contacts' && req.body?.email) return db.transaction(async (tx) => {
      const contact = await updateRecord(tx, 'contacts', req.params.id, req.body, opts);
      await linkContactEmails(tx, contact.id, { actor: actorOf(req) });
      return contact;
    });
    const saved = await updateRecord(db, req.params.type, req.params.id, req.body || {}, opts);
    if (req.params.type === 'properties' && ['postcode', 'strategy', 'nation', 'status'].some((k) => k in (req.body || {}))) await licencesFor(req, saved.id);
    return saved;
  });
  app.delete('/api/:type/:id', async (req) =>
    ['tasks','projects'].includes(req.params.type) ? db.transaction(tx => deleteRecord(tx, req.params.type, req.params.id, {access:accessOf(req),permanent:req.query.permanent==='true'})) :
    deleteRecord(db, req.params.type, req.params.id, { access: accessOf(req), permanent: req.query.permanent === 'true', keep: req.query.archive === 'true' }));
  // Archive (soft delete) for contacts: list with ?archived=true, bring back with restore.
  app.post('/api/:type/:id/restore', async (req) => restoreRecord(db, req.params.type, req.params.id, { access: accessOf(req) }));
}
