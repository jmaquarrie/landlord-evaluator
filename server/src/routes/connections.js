//   GET /api/connections         every outside service and whether it works; ?check=1 asks each one (owner)
//   GET /api/pages-in-use        which pages that start empty have ever held anything
import { requireOwner } from '../domain/access.js';
import { connectionStates } from '../domain/connectionStates.js';
import { pagesInUse } from '../domain/pagesInUse.js';
import { accessOf } from './records.js';

export default async function connectionRoutes(app, { db, runRecipes, env = process.env, fetchImpl = fetch, storage, companiesHouseKey }) {
  app.get('/api/connections', async (req) => {
    requireOwner(accessOf(req));
    return connectionStates({ db, runRecipes, env, fetchImpl, storage, companiesHouseKey, service: req.query.service, check: req.query.check === '1' });
  });
  app.get('/api/pages-in-use', async (req) => pagesInUse(db, accessOf(req)));
}
