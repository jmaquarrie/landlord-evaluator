// Unified Autopilot API & 60s background scheduler.
import { forbidden, requireOwner } from '../domain/access.js';
import {
  getAutopilotSettings,
  listAutopilotRuns,
  runAutopilotJob,
  runAutopilotTick,
  saveAutopilotSettings,
} from '../domain/autopilot.js';
import { accessOf, actorOf } from './records.js';

export default async function autopilotRoutes(app, { db, env = process.env, fetchImpl = fetch, storage = null, freeagentCfg = undefined, runAutopilot = false }) {
  if (runAutopilot) {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try {
        await runAutopilotTick(db, { env, fetchImpl, storage, freeagentCfg, log: app.log });
      } catch (err) {
        app.log.error(err, 'autopilot tick failed');
      } finally {
        busy = false;
      }
    };
    const timer = setInterval(tick, 60000);
    timer.unref();
    app.addHook('onClose', () => clearInterval(timer));
  }

  app.get('/api/autopilot', async (req) => {
    requireOwner(accessOf(req));
    const [settings, runs, undoRes] = await Promise.all([
      getAutopilotSettings(db),
      listAutopilotRuns(db),
      db.query("SELECT count(*)::int AS count FROM approvals WHERE status = 'pending' AND auto_approve_at IS NOT NULL"),
    ]);
    return {
      settings,
      runs,
      pendingUndoCount: undoRes.rows[0]?.count || 0,
    };
  });

  app.put('/api/autopilot', async (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Sign in as an owner to change this setting.');
    const settings = await saveAutopilotSettings(db, req.body || {}, { actor: actorOf(req) });
    return { settings };
  });

  app.post('/api/autopilot/run/:job', async (req) => {
    requireOwner(accessOf(req));
    const result = await runAutopilotJob(db, req.params.job, { env, fetchImpl, storage, freeagentCfg });
    const runs = await listAutopilotRuns(db);
    return { ok: true, result, runs };
  });
}
