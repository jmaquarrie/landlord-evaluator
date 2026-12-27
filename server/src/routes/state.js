// Sync for the existing BRR Deal Finder screens, plus importing a browser backup file.
import { readState, writeState, saveEdits } from '../domain/state.js';
import { badRequest } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import { accessOf, actorOf } from './records.js';
import { requireOwner } from '../domain/access.js';

// The Deal Finder screens are the owner's own workspace, so only owners sync them.

export default async function stateRoutes(app, { db }) {
  app.get('/api/state', async (req) => {
    requireOwner(accessOf(req));
    return readState(db);
  });

  app.patch('/api/state', async (req) => {
    requireOwner(accessOf(req));
    return saveEdits(db, req.body, actorOf(req), accessOf(req));
  });

  // Older browsers send its whole state; deals it no longer has are deleted, except deals created on
  // the server after the browser's last pull (?pulledAt=), which come back in newDeals.
  app.put('/api/state', async (req) => {
    requireOwner(accessOf(req));
    if (!Array.isArray(req.body?.deals)) throw badRequest('Send the app state as JSON');
    const pulledAt = typeof req.query.pulledAt === 'string' ? req.query.pulledAt : null;
    return db.transaction((tx) => writeState(tx, req.body, { actor: actorOf(req), access: accessOf(req), mode: 'replace', pulledAt }));
  });

  // Import a file from Assumptions > Download backup. Adds and updates; never deletes.
  app.post('/api/import', async (req) => {
    requireOwner(accessOf(req));
    const body = req.body;
    if (!body || typeof body !== 'object' || !Array.isArray(body.deals)) {
      throw badRequest('Expected a BRR Deal Finder backup ({ deals: [...], assumptions, ... })');
    }
    const counts = await db.transaction((tx) => writeState(tx, body, { actor: actorOf(req), access: accessOf(req), mode: 'merge' }));
    await audit(db, { actor: actorOf(req), action: 'import', recordType: 'state', recordId: 'backup', after: counts });
    return counts;
  });
}
