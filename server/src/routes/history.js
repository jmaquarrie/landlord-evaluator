// Owner-only unified Activity History API route.
//   GET /api/history?limit=&before=&category=&ai=&status=&days=&q=&contact=
import { requireOwner } from '../domain/access.js';
import { listHistory } from '../domain/history.js';
import { accessOf } from './records.js';

export default async function historyRoutes(app, { db }) {
  app.get('/api/history', async (req) => {
    requireOwner(accessOf(req));
    const q = req.query || {};
    return listHistory(db, {
      limit: q.limit,
      before: q.before,
      category: q.category,
      ai: q.ai,
      status: q.status,
      days: q.days,
      q: q.q,
      contact: q.contact,
    });
  });
}
