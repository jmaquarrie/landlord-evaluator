// Server-Sent Events stream for real-time UI updates (GET /api/events).
// Authenticated via app.js onRequest hook (returns 401 when signed out).
import { subscribeEvents } from '../domain/events.js';
import { approvalArea, can } from '../domain/areaRules.js';
import { accessOf } from './records.js';

const EVENT_AREA = { email: 'email', scan: 'scans' };
const PING_MS = 25000;

export default async function eventRoutes(app) {
  const active = new Set();

  app.addHook('onClose', async () => {
    for (const close of [...active]) {
      try { close(); } catch { /* already closed */ }
    }
    active.clear();
  });

  app.get('/api/events', async (req, reply) => {
    const access = accessOf(req);
    if (!String(req.headers.accept || '').includes('text/event-stream')) {
      return reply.code(406).send({ error: 'Accept: text/event-stream required' });
    }
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
      'x-content-type-options': 'nosniff',
    });

    const write = (chunk) => {
      if (!res.writableEnded && !res.destroyed) {
        try { res.write(chunk); } catch { /* client gone */ }
      }
    };

    write('event: ready\ndata: {"ok":true}\n\n');

    const unsub = subscribeEvents((evt) => {
      if (evt.ownerOnly && !access.isOwner) return;
      if (access.manager && !can(access, EVENT_AREA[evt.type] || (evt.type === 'approval' ? approvalArea(evt.payload) : 'owner-only'))) return;
      const safeType = String(evt.type || 'update').replace(/[^a-zA-Z0-9_.:-]/g, '');
      write(`event: ${safeType}\ndata: ${JSON.stringify({ ...evt.payload, at: evt.at })}\n\n`);
    });

    const ping = setInterval(() => write(': ping\n\n'), PING_MS);
    ping.unref?.();

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(ping);
      unsub();
      active.delete(cleanup);
      if (!res.writableEnded && !res.destroyed) {
        try { res.end(); } catch { /* ignore */ }
      }
    };

    active.add(cleanup);
    req.raw.on('close', cleanup);
    res.on('close', cleanup);
    res.on('error', cleanup);
  });
}
