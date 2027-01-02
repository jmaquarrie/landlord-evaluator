// The daily brief and phone alerts (domain/brief.js, domain/push.js).
//   GET    /api/brief?entity_id=&property_id=   the few things to do first, ranked by fixed rules
//   POST   /api/brief/answer                    { key, choice: 'week' | 'month' | 'year' | 'ignore' | 'not_useful' } for the signed-in person
//   POST   /api/brief/answer/:id/project        put off the rest of that task's project until the same day
//   DELETE /api/brief/answer/:id[?project=true] take that back, or the whole project
//   GET    /api/brief/learned                   kinds that rank lower because of "Not useful"
//   DELETE /api/brief/learned/:kind             forget that
//   GET    /api/push                            public key and the person's own devices
//   POST   /api/push/devices                    { subscription, label } switch alerts on for this browser
//   PATCH  /api/push/devices/:id                { brief, urgent, decisions, details }
//   DELETE /api/push/devices/:id
//   POST   /api/push/devices/:id/test           send a test alert to that device
import { forbidden } from '../domain/access.js';
import { decide, snoozeDecision } from '../domain/approvals.js';
import { answerItem, answerProject, briefConfig, briefView, buildBrief, learned, takeBack } from '../domain/brief.js';
import { badRequest } from '../domain/errors.js';
import { addDevice, editDevice, listDevices, pushKeys, removeDevice, runAlerts, testDevice, verifyPushAction } from '../domain/push.js';
import { userKeyOf } from '../domain/notifications.js';
import { latestSettings } from '../domain/settings.js';
import { publicUrl } from '../domain/publicUrl.js';
import { accessOf, actorOf } from './records.js';

// The https address this server is known by, for people who opened it at a plain http one.
const secureUrl = (db, env) => {
  for (const v of [publicUrl(db, env), env?.PUBLIC_URL, env?.GDRIVE_REDIRECT_URI]) if (/^https:\/\//.test(v || '') && URL.canParse(v)) return new URL(v).origin;
  return null;
};

export default async function briefRoutes(app, { db, env = process.env, fetchImpl = fetch, runAlerts: timer = false }) {
  if (timer) {
    let busy = false;
    const tick = async () => {
      if (busy) return;
      busy = true;
      try { await runAlerts(db, { fetchImpl, log: app.log }); } catch (err) { app.log.error(err); } finally { busy = false; }
    };
    const every = setInterval(tick, 60000);
    every.unref();
    app.addHook('onClose', () => clearInterval(every));
  }
  const reader = (req) => ({ access: accessOf(req), user: req.user || null });
  const person = (req) => {
    if (accessOf(req).automation) throw forbidden('A person needs to do this');
    return { ...reader(req), actor: actorOf(req) };
  };

  app.get('/api/brief', async (req) => briefView(await buildBrief(db, { ...reader(req), priorities:req.query.priorities === 'true', entityId: req.query.entity_id || null, propertyId: req.query.property_id || null })));
  app.post('/api/brief/answer', async (req) => answerItem(db, req.body || {}, person(req)));
  app.post('/api/brief/answer/:id/project', async (req) => answerProject(db, req.params.id, person(req)));
  app.delete('/api/brief/answer/:id', async (req) => takeBack(db, { id: req.params.id, project: req.query.project === 'true' }, person(req)));
  app.get('/api/brief/learned', async (req) => learned(db, person(req)));
  app.delete('/api/brief/learned/:kind', async (req) => takeBack(db, { kind: req.params.kind }, person(req)));

  app.get('/api/push', async (req) => {
    const who = person(req);
    const { briefAt, quietFrom, quietTo } = briefConfig(await latestSettings(db));
    return { publicKey: (await pushKeys(db)).publicKey, devices: await listDevices(db, who), briefAt, quietFrom, quietTo, secureUrl: secureUrl(db, env) };
  });
  app.post('/api/push/devices', async (req) => addDevice(db, req.body || {}, person(req)));
  app.patch('/api/push/devices/:id', async (req) => editDevice(db, req.params.id, req.body || {}, person(req)));
  app.delete('/api/push/devices/:id', async (req) => removeDevice(db, req.params.id, person(req)));
  app.post('/api/push/devices/:id/test', async (req) => testDevice(db, req.params.id, person(req), { fetchImpl }));
  app.post('/api/push/action', async (req) => {
    const who = person(req);
    if (!who.access.isOwner) throw forbidden('Owner access required');
    const data = verifyPushAction(req.body?.token);
    if (!data) throw badRequest('This notification action has expired or is invalid.');
    if (data.userId && who.user?.id && data.userId !== who.user.id) {
      throw forbidden('This notification belongs to another user.');
    }
    if (data.action === 'snooze') {
      const until = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      await snoozeDecision(db, data.approvalId, userKeyOf(who), until, who.actor);
      return { ok: true, action: 'snooze', message: 'Snoozed for 1 day.' };
    }
    if (who.access.manager && (await db.query("SELECT id FROM approvals WHERE id=$1 AND way='assistant'",[data.approvalId])).rows.length) throw forbidden('Only the owner can review Maestro requests.');
    const decision = data.action === 'cancel' ? 'reject' : 'approve';
    await decide(db, data.approvalId, { decision, note: 'From phone alert' }, { actor: who.actor, place: 'app' });
    return { ok: true, action: data.action, message: decision === 'approve' ? 'Approved.' : 'Cancelled.' };
  });
}
