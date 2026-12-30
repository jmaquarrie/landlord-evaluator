// Routes for monthly rent ledger generation, statement/bank reconciliation, and arrears chase approvals.
import { badRequest } from '../domain/errors.js';
import { sentBy } from '../domain/sendGate.js';
import { accessOf, actorOf } from './records.js';
import { reviewRent, listRentLedger, proposeArrearsChase, rentLines, syncRentLedger, updateRentEntry } from '../domain/rentLedger.js';

export default async function rentLedgerRoutes(app, { db, notify = null }) {
  app.get('/api/rent-ledger', async (req) => {
    const q = req.query || {};
    const entityIds = q.entity_id ? [q.entity_id] : null;
    return listRentLedger(db, {
      entityIds,
      propertyId: q.property_id || null,
      status: q.status || null,
      fromMonth: q.from || null,
      toMonth: q.to || null,
    }, { access: accessOf(req) });
  });

  // The interactive review uses the same scoped schedule as automatic reconciliation.
  function reviewOptions({ from, to, entity_id, property_id }) {
    for (const month of [from, to]) {
      if (month !== undefined && (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) {
        throw badRequest('Choose a valid month.');
      }
    }
    return { fromMonth: from, toMonth: to, entityIds: entity_id ? [entity_id] : null, propertyId: property_id || null };
  }

  app.get('/api/rent-ledger/preview', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { entries, changes, from, to, revision } = await reviewRent(db, reviewOptions(req.query), { access: accessOf(req) });
    const issues = entries.filter(e => e.after.discrepancy_flags.length).length;
    return { from, to, revision, changes, checked: entries.length, issues };
  });

  app.post('/api/rent-ledger/apply', async (req) => {
    const body = req.body || {};
    if (!body.from || !body.to || !body.revision || typeof body.revision !== 'string') throw badRequest('Review this period first.');
    const { changed, removed } = await syncRentLedger(db, { ...reviewOptions(body), revision: body.revision },
      { actor: actorOf(req), access: accessOf(req) });
    return { changed, removed };
  });

  app.post('/api/rent-ledger/sync', async (req) => {
    const b = req.body || {};
    const entityIds = b.entity_id ? [b.entity_id] : null;
    return syncRentLedger(db, {
      fromMonth: b.from,
      toMonth: b.to,
      propertyId: b.property_id || null,
      entityIds,
      asOf: b.as_of,
    }, { actor: actorOf(req), access: accessOf(req) });
  });

  // Transactions in the books this month's rent could be.
  app.get('/api/rent-ledger/:id/lines', async (req) => rentLines(db, req.params.id, { access: accessOf(req) }));

  app.patch('/api/rent-ledger/:id', async (req) => {
    return updateRentEntry(db, req.params.id, req.body || {}, { actor: actorOf(req), access: accessOf(req) });
  });

  app.post('/api/rent-ledger/:id/chase', async (req, reply) => {
    const approval = await proposeArrearsChase(db, req.params.id, { actor: actorOf(req), access: accessOf(req), notify, by: sentBy(accessOf(req), 'direct_rent') });
    reply.code(201);
    return approval;
  });
}
