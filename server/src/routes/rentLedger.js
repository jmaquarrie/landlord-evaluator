// Routes for monthly rent ledger generation, statement/bank reconciliation, and arrears chase approvals.
import { sentBy } from '../domain/sendGate.js';
import { accessOf, actorOf } from './records.js';
import { listRentLedger, proposeArrearsChase, rentLines, syncRentLedger, updateRentEntry } from '../domain/rentLedger.js';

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
