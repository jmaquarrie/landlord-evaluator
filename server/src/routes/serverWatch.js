// Is the server backed up and running? (domain/serverWatch.js)
//   GET /api/server-watch             last backup, and the address told that the app is running (owner)
//   PUT /api/server-watch/heartbeat   { url } or { url: '' } to stop (owner, in person)
import { forbidden, requireOwner } from '../domain/access.js';
import { beat, HEARTBEAT_MINUTES, serverWatch, setHeartbeat } from '../domain/serverWatch.js';
import { protection } from '../domain/protection.js';
import { accessOf, actorOf } from './records.js';

//   GET /api/protection               what is and isn't protected (owner, in person)
export default async function serverWatchRoutes(app, { env = process.env, db, fetchImpl = fetch, timer = false }) {
  if (timer) {
    const tick = () => beat(db, { fetchImpl }).catch((err) => app.log.error(err));
    const every = setInterval(tick, HEARTBEAT_MINUTES * 60000);
    every.unref();
    app.addHook('onClose', () => clearInterval(every));
    app.addHook('onReady', async () => { tick(); });
  }
  app.get('/api/server-watch', async (req) => { requireOwner(accessOf(req)); return serverWatch(db); });
  app.get('/api/protection', async (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Sign in as the owner to see this.'); // it lists the weak spots
    const https = req.protocol === 'https' || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
    return protection(db, { userId: accessOf(req).userId, env, https, host: req.headers.host || '', mcp: app.mcp || {} });
  });
  app.put('/api/server-watch/heartbeat', async (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Sign in as the owner to change this.');
    return setHeartbeat(db, req.body?.url, { actor: actorOf(req), fetchImpl });
  });
}
