// GET /api/logs?source=&level=&q=&before=   owner only: the last 24 hours
// POST /api/logs {entries}                  anyone signed in: what happened in their browser
import { requireOwner } from '../domain/access.js';
import { appEntries, listLogs, purgeLogs } from '../domain/logs.js';
import { accessOf } from './records.js';

export default async function logRoutes(app, { db, logs }) {
  app.get('/api/logs', async (req) => {
    requireOwner(accessOf(req));
    await logs.flush();
    return listLogs(db, req.query || {});
  });
  app.post('/api/logs', { bodyLimit: 512 * 1024 }, async (req, reply) => {
    for (const e of appEntries(req.body, accessOf(req).actor)) logs.add(e);
    return reply.code(204).send();
  });
  const purge = () => purgeLogs(db).catch(() => {});
  const every = setInterval(purge, 15 * 60 * 1000);
  every.unref();
  app.addHook('onReady', async () => { await purge(); });
  app.addHook('onClose', async () => clearInterval(every));
}
