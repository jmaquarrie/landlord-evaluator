// FreeAgent connection, bank import and agent payment matching. Owner only, except the OAuth
// callback, which FreeAgent calls and which is checked by its one-time state value instead.
//   GET  /api/freeagent/status                    set up?, connections per entity
//   POST /api/freeagent/connect {entity_id}        -> { url } to send the person to
//   GET  /api/freeagent/callback?code&state        FreeAgent returns here; redirects to the app
//   POST /api/freeagent/:entityId/sync {from_date?}
//   POST /api/freeagent/sync-all                   for a scheduled n8n job
//   DELETE /api/freeagent/:entityId                forget the tokens (revoke in FreeAgent too)
//   GET  /api/freeagent/transactions?entity_id=&status=unmatched|matched|ignored&direction=in
//   PATCH /api/freeagent/transactions/:id {statement_id?, match_status?}
//   GET  /api/freeagent/reconciliation?entity_id=  statements vs bank payments
//   POST /api/freeagent/:entityId/categories       read the entity's chart of accounts from FreeAgent
//   GET  /api/freeagent/categories?entity_id=      categories, saved mapping and suggestions
//   PUT  /api/freeagent/categories/map             { entity_id, appCategory, nominal_code } (empty clears)
//   GET  /api/freeagent/transactions/:id/explanation?category=   preview what would be written
//   POST /api/freeagent/transactions/:id/explain   { category?, description? } -> approval queue
//   GET  /api/freeagent/bank-lines/:id             the line and how it is explained, read from FreeAgent now
//   PATCH /api/freeagent/bank-lines/:id            { explanation?, add?, category?, description?, target?, gross_value?, sales_tax_rate?, receipt_reference? } -> saved in FreeAgent
//   GET  /api/freeagent/contacts?entity_id=        active FreeAgent contacts (who to invoice)
//   GET  /api/freeagent/invoices?entity_id=&property_id=&contact_id=
//   POST /api/freeagent/invoices                   { entity_id|property_id, contact_id|freeagent_contact, dated_on?, payment_terms_in_days?, reference?, comments?, items[] } -> Draft in FreeAgent
//   POST /api/freeagent/:entityId/invoices/sync    read the entity's invoices from FreeAgent
//   POST /api/freeagent/invoices/:id/mark-sent
//   PATCH /api/freeagent/invoices/:id              { property_id }
//   GET  /api/freeagent/pnl?entity_id=&from=&to=    profit and loss summary from FreeAgent
//   GET  /api/freeagent/:entityId/targets          FreeAgent properties/projects and this entity's properties, with suggestions
//   PUT  /api/freeagent/properties/:propertyId     { freeagent_ref } link a property; re-tags its mirrored lines
import { forbidden, requireOwner } from '../domain/access.js';
import { badRequest, notFound } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import {
  authorizeUrl, completeAuthorization, disconnect, freeagentConfig, reconciliation, syncEntity,
} from '../domain/freeagent.js';
import { categoryMapping, draftExplanation, proposeExplanation, proposeMatched, saveMapping, syncCategories } from '../domain/freeagentBooks.js';
import { openBankLine, saveBankLine } from '../domain/freeagentEdit.js';
import { createInvoice, freeagentContacts, freeagentPnl, linkInvoice, listInvoices, markInvoiceSent, syncInvoices, syncInvoicesToo } from '../domain/invoices.js';
import { accessOf, actorOf } from './records.js';
import { freeagentTargets, retagProperties } from '../domain/freeagentMirror.js';
import { tieLines, untiedLines } from '../domain/lineProperty.js';
import { clientFor } from '../domain/freeagent.js';
import { updateRecord } from '../domain/records.js';
import { withDomain } from '../domain/publicUrl.js';

export default async function freeagentRoutes(app, { db, cfg: serverCfg = freeagentConfig(), fetchImpl, notify = null }) {
  const cfg = withDomain(db, serverCfg);
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.url?.startsWith('/api/freeagent/') && req.routeOptions.url !== '/api/freeagent/callback') requireOwner(accessOf(req));
  });

  app.get('/api/freeagent/status', async () => {
    const rows = (await db.query(
      `SELECT c.entity_id, c.environment, c.company_name, c.company_type, c.connected_at, c.last_sync_at, c.last_error, c.books_note,
              (SELECT count(*)::int FROM bank_transactions t WHERE t.entity_id = c.entity_id AND t.unexplained_amount <> 0 AND t.amount > 0) AS unmatched_in
         FROM freeagent_connections c`,
    )).rows;
    return { configured: Boolean(cfg), environment: cfg?.environment || null, redirectUri: cfg?.redirectUri || null, connections: rows };
  });

  app.post('/api/freeagent/connect', async (req) => ({ url: await authorizeUrl(db, cfg, req.body?.entity_id) }));

  app.get('/api/freeagent/callback', async (req, reply) => {
    if (req.query.error) return reply.redirect(`/#/settings/freeagent?error=${encodeURIComponent(String(req.query.error).slice(0, 100))}`);
    try {
      const done = await completeAuthorization(db, cfg, req.query, { fetchImpl });
      return reply.redirect(`/#/settings/freeagent?connected=${encodeURIComponent(done.entity_id)}`);
    } catch (err) {
      return reply.redirect(`/#/settings/freeagent?error=${encodeURIComponent(err.message.slice(0, 200))}`);
    }
  });

  app.post('/api/freeagent/sync-all', async (req) => {
    const results = [];
    for (const { entity_id } of (await db.query('SELECT entity_id FROM freeagent_connections')).rows) {
      try {
        const r = await syncEntity(db, cfg, entity_id, { fetchImpl, actor: actorOf(req) });
        const read = await syncInvoicesToo(db, cfg, entity_id, { fetchImpl, actor: actorOf(req) });
        results.push({ ok: true, ...r, ...read, proposed: await proposeMatched(db, entity_id, { actor: actorOf(req), notify }) });
      } catch (err) {
        results.push({ ok: false, entity_id, error: err.message });
      }
    }
    return results;
  });

  app.post('/api/freeagent/:entityId/sync', async (req) => {
    const from = req.body?.from_date;
    if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw badRequest('from_date must be YYYY-MM-DD');
    const r = await syncEntity(db, cfg, req.params.entityId, { fetchImpl, fromDate: from, actor: actorOf(req) });
    const read = await syncInvoicesToo(db, cfg, req.params.entityId, { fetchImpl, actor: actorOf(req) });
    return { ...r, ...read, proposed: await proposeMatched(db, req.params.entityId, { actor: actorOf(req), notify }) };
  });

  app.delete('/api/freeagent/:entityId', async (req) => {
    if (!(await disconnect(db, req.params.entityId))) throw notFound('Not connected');
    await audit(db, { actor: actorOf(req), action: 'freeagent-disconnect', recordType: 'entity', recordId: req.params.entityId });
    return { ok: true };
  });

  app.get('/api/freeagent/transactions', async (req) => {
    const params = [];
    const where = [];
    if (req.query.entity_id) where.push(`t.entity_id = $${params.push(req.query.entity_id)}`);
    if (req.query.status) where.push(`t.match_status = $${params.push(req.query.status)}`);
    if (req.query.direction === 'in') where.push('t.amount > 0');
    if (req.query.direction === 'out') where.push('t.amount < 0');
    if (req.query.explanation) where.push(`t.explanation_status = $${params.push(req.query.explanation)}`);
    const q = String(req.query.q || '').trim();
    if (q) {
      const p = `$${params.push(`%${q}%`)}`;
      where.push(`(t.description ILIKE ${p} OR a.name ILIKE ${p} OR e.name ILIKE ${p} OR t.dated_on::text ILIKE ${p} OR t.amount::text ILIKE ${p})`);
    }
    return (await db.query(
      `SELECT t.*, a.name AS account_name, e.name AS entity_name
         FROM bank_transactions t
         JOIN bank_accounts a ON a.id = t.bank_account_id
         LEFT JOIN entities e ON e.id = t.entity_id
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.dated_on DESC LIMIT 1000`,
      params,
    )).rows;
  });

  app.patch('/api/freeagent/transactions/:id', async (req) => {
    const t = (await db.query('SELECT * FROM bank_transactions WHERE id = $1', [req.params.id])).rows[0];
    if (!t) throw notFound('Bank transaction not found');
    const { statement_id, match_status } = req.body || {};
    let next;
    if (statement_id) {
      const s = (await db.query("SELECT id FROM statements WHERE id = $1 AND status = 'posted'", [statement_id])).rows[0];
      if (!s) throw badRequest('Match to a posted statement');
      next = { statement_id, match_status: 'matched' };
    } else if (match_status === 'ignored' || match_status === 'unmatched') {
      next = { statement_id: null, match_status };
    } else throw badRequest('Send statement_id, or match_status ignored/unmatched');
    const { rows } = await db.query(
      'UPDATE bank_transactions SET statement_id = $2, match_status = $3, matched_by = $4 WHERE id = $1 RETURNING *',
      [t.id, next.statement_id, next.match_status, actorOf(req)],
    );
    await audit(db, { actor: actorOf(req), action: 'bank-match', recordType: 'bank_transaction', recordId: t.id, before: t, after: rows[0] });
    return rows[0];
  });

  app.get('/api/freeagent/reconciliation', async (req) => reconciliation(db, { entityId: req.query.entity_id }));

  app.post('/api/freeagent/:entityId/categories', async (req) => syncCategories(db, cfg, req.params.entityId, { fetchImpl }));
  app.get('/api/freeagent/categories', async (req) => categoryMapping(db, { entityId: req.query.entity_id || null }));
  app.put('/api/freeagent/categories/map', async (req) => {
    const { entity_id, appCategory, nominal_code } = req.body || {};
    if (!entity_id || !appCategory) throw badRequest('entity_id and appCategory are required');
    await saveMapping(db, entity_id, String(appCategory), nominal_code ? String(nominal_code) : null, { actor: actorOf(req) });
    return categoryMapping(db, { entityId: entity_id });
  });
  app.get('/api/freeagent/transactions/:id/explanation', async (req) => {
    const d = await draftExplanation(db, req.params.id, { category: req.query.category || null });
    return d.explanations;
  });
  app.post('/api/freeagent/transactions/:id/explain', async (req, reply) => {
    const a = await proposeExplanation(db, req.params.id, { category: req.body?.category || null, description: req.body?.description || null }, { actor: actorOf(req), notify });
    reply.code(201);
    return a;
  });

  // Invoices and explaining a line by hand are the owner's own action, so the automation token can't.
  const person = (req, what = 'Invoices') => { if (accessOf(req).automation) throw forbidden(`${what} need a person`); };
  app.get('/api/freeagent/expense-rules', async req => {
    person(req,'Expense rules');
    return (await db.query(`SELECT r.id,r.entity_id,r.description,r.amount,c.description AS category,a.name AS account
      FROM freeagent_expense_rules r JOIN bank_accounts a ON a.id=r.bank_account_id
      LEFT JOIN freeagent_categories c ON c.entity_id=r.entity_id AND c.url=r.category_url ORDER BY r.created_at DESC`)).rows;
  });
  app.delete('/api/freeagent/expense-rules/:id', async req => {
    person(req,'Expense rules');
    await db.query('DELETE FROM freeagent_expense_rules WHERE id=$1',[req.params.id]);
    return {ok:true};
  });
  app.get('/api/freeagent/bank-lines/:id', async (req) => openBankLine(db, cfg, req.params.id, { fetchImpl }));
  app.patch('/api/freeagent/bank-lines/:id', async (req) => {
    person(req, 'Changes to the books');
    return saveBankLine(db, cfg, req.params.id, req.body || {}, { fetchImpl, actor: actorOf(req) });
  });
  app.get('/api/freeagent/contacts', async (req) => {
    if (!req.query.entity_id) throw badRequest('entity_id is required');
    return freeagentContacts(db, cfg, req.query.entity_id, { fetchImpl });
  });
  app.get('/api/freeagent/invoices', async (req) => listInvoices(db, {
    entityId: req.query.entity_id || null, propertyId: req.query.property_id || null, contactId: req.query.contact_id || null, limit: req.query.limit,
  }));
  app.post('/api/freeagent/invoices', async (req, reply) => {
    person(req);
    reply.code(201);
    return createInvoice(db, cfg, req.body || {}, { actor: actorOf(req), fetchImpl });
  });
  app.post('/api/freeagent/:entityId/invoices/sync', async (req) => syncInvoices(db, cfg, req.params.entityId, { fetchImpl, actor: actorOf(req) }));
  app.post('/api/freeagent/invoices/:id/mark-sent', async (req) => {
    person(req);
    return markInvoiceSent(db, cfg, req.params.id, { fetchImpl, actor: actorOf(req) });
  });
  app.patch('/api/freeagent/invoices/:id', async (req) => linkInvoice(db, req.params.id, { property_id: req.body?.property_id || null }, { actor: actorOf(req) }));
  app.get('/api/freeagent/:entityId/targets', async (req) => {
    const client = await clientFor(db, cfg, req.params.entityId, { fetchImpl });
    return freeagentTargets(db, client, req.params.entityId);
  });
  // Which property a line is for, when FreeAgent doesn't say. Kept when FreeAgent is read again.
  app.get('/api/freeagent/lines/untied', async (req) => untiedLines(db, { entityId: req.query.entity_id || null, limit: req.query.limit }));
  app.put('/api/freeagent/lines/property', async (req) => {
    if (accessOf(req).automation) throw forbidden('Sign in as the owner to choose the property a line is for.');
    if (req.body?.property_id === undefined) throw badRequest('Send property_id, or null when the lines are for no single property');
    return tieLines(db, { ids: req.body?.ids, propertyId: req.body?.property_id || null }, { actor: actorOf(req) });
  });

  app.put('/api/freeagent/properties/:propertyId', async (req) => {
    const ref = req.body?.freeagent_ref ? String(req.body.freeagent_ref) : null;
    const row = await updateRecord(db, 'properties', req.params.propertyId, { freeagent_ref: ref }, { access: accessOf(req) });
    const tagged = await retagProperties(db, row.entity_id);
    return { ...row, tagged };
  });

  app.get('/api/freeagent/pnl', async (req) => {
    if (!req.query.entity_id) throw badRequest('entity_id is required');
    return freeagentPnl(db, cfg, req.query.entity_id, { from: req.query.from || null, to: req.query.to || null, fetchImpl });
  });
}
