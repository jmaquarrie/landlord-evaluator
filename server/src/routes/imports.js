// Learning, email logging, imports, capital vs revenue.
//   GET   /api/statements/learned               wording learned from your corrections (owner)
//   PATCH /api/statements/learned/:id           { status: accepted | rejected | suggested }
//   POST  /api/intake/email                     { messageId, from, to, cc, subject, text, date } -> logged on contacts
//   POST  /api/import/:kind                     kind = ledger | compliance | tenancies; { csv, mapping?, entity_id?, property_id?, dryRun? }
//   GET   /api/ledger/to-classify               money out with no capital/revenue choice, with a suggestion
//   POST  /api/ledger/classify                  { items: [{ id, value: capital | revenue }] }
import { badRequest, notFound } from '../domain/errors.js';
import { requireOwner } from '../domain/access.js';
import { listWording } from '../domain/learning.js';
import { logEmail } from '../domain/emails.js';
import { IMPORT_FIELDS, runImport } from '../domain/imports.js';
import { setting } from '../domain/settings.js';
import { audit } from '../domain/audit.js';
import { suggestCapitalRevenue } from '../../../src/lib/capitalRevenue.js';
import { accessOf, actorOf } from './records.js';

export default async function importRoutes(app, { db }) {
  const owner = (req) => requireOwner(accessOf(req));

  app.get('/api/statements/learned', async (req) => {
    owner(req);
    return listWording(db);
  });
  app.patch('/api/statements/learned/:id', async (req) => {
    owner(req);
    const status = req.body?.status;
    if (!['accepted', 'rejected', 'suggested'].includes(status)) throw badRequest('status must be accepted, rejected or suggested');
    const { rows } = await db.query('UPDATE learned_wording SET status = $2, updated_at = now() WHERE id = $1 RETURNING *', [req.params.id, status]);
    if (!rows.length) throw notFound('Not found');
    await audit(db, { actor: actorOf(req), action: `wording_${status}`, recordType: 'learned_wording', recordId: rows[0].id, after: rows[0] });
    return rows[0];
  });

  app.post('/api/intake/email', async (req) => {
    owner(req);
    const e = req.body || {};
    if (!e.from) throw badRequest('from is required');
    return logEmail(db, {
      messageId: e.messageId, from: String(e.from).slice(0, 500), to: e.to, cc: e.cc,
      subject: String(e.subject || '').slice(0, 500), text: String(e.text || '').slice(0, 200000), date: e.date,
    }, { actor: actorOf(req) });
  });

  app.get('/api/import/fields', async (req) => {
    owner(req);
    return IMPORT_FIELDS;
  });
  app.post('/api/import/:kind', async (req) => {
    owner(req);
    const b = req.body || {};
    return runImport(db, req.params.kind, {
      csv: b.csv, mapping: b.mapping || {}, entity_id: b.entity_id || null, property_id: b.property_id || null,
      source: b.source === 'freeagent' ? 'freeagent-csv' : 'csv', dryRun: b.dryRun !== false, access: accessOf(req), actor: actorOf(req),
    });
  });

  app.get('/api/ledger/to-classify', async (req) => {
    owner(req);
    const cfg = (await setting(db, 'capital_revenue')) || {};
    const rows = (await db.query(
      `SELECT l.*, p.name AS property_name,
              (SELECT min(t.start_on) FROM tenancies t WHERE t.property_id = l.property_id) AS first_let
         FROM ledger_lines l LEFT JOIN properties p ON p.id = l.property_id
        WHERE l.capital_or_revenue IS NULL AND l.amount < 0 ORDER BY l.date DESC LIMIT 1000`,
    )).rows;
    return rows.map(({ first_let: firstLet, custom: _c, ...l }) => ({
      ...l,
      suggestion: suggestCapitalRevenue({ ...l, projectBeforeLet: Boolean(l.project_id) && (!firstLet || l.date < firstLet) }, cfg),
    }));
  });
  app.post('/api/ledger/classify', async (req) => {
    owner(req);
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 2000) : null;
    if (!items) throw badRequest('items must be a list');
    let updated = 0;
    for (const it of items) {
      if (!['capital', 'revenue'].includes(it.value)) continue;
      const { rows } = await db.query('UPDATE ledger_lines SET capital_or_revenue = $2, updated_at = now() WHERE id = $1 RETURNING id', [it.id, it.value]);
      updated += rows.length;
    }
    await audit(db, { actor: actorOf(req), action: 'classify', recordType: 'ledger', recordId: null, after: { updated } });
    return { updated };
  });
}
