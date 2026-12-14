// Sync for the existing BRR Deal Finder screens, plus importing a browser backup file.
import { readState, writeState } from '../domain/state.js';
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

  // The browser sends its whole state; deals it no longer has are deleted, except deals created on
  // the server after the browser's last pull (?pulledAt=), which come back in newDeals.
  app.put('/api/state', async (req) => {
    requireOwner(accessOf(req));
    if (!req.body || typeof req.body !== 'object') throw badRequest('Send the app state as JSON');
    const pulledAt = typeof req.query.pulledAt === 'string' ? req.query.pulledAt : null;
    return writeState(db, req.body, { actor: actorOf(req), mode: 'replace', pulledAt });
  });

  // Import a file from Assumptions > Download backup. Adds and updates; never deletes.
  app.post('/api/import', async (req) => {
    requireOwner(accessOf(req));
    const body = req.body;
    if (!body || typeof body !== 'object' || !Array.isArray(body.deals)) {
      throw badRequest('Expected a BRR Deal Finder backup ({ deals: [...], assumptions, ... })');
    }
    const counts = await writeState(db, body, { actor: actorOf(req), mode: 'merge' });
    await audit(db, { actor: actorOf(req), action: 'import', recordType: 'state', recordId: 'backup', after: counts });
    return counts;
  });
}
