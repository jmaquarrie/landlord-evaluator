// The daily brief and phone alerts (domain/brief.js, domain/push.js).
//   GET    /api/brief?entity_id=&property_id=   the few things to do first, ranked by fixed rules
//   POST   /api/brief/answer                    { key, choice: 'week' | 'month' | 'year' | 'ignore' | 'not_useful' } for the signed-in person
//   DELETE /api/brief/answer/:id                take that back
//   GET    /api/brief/learned                   kinds that rank lower because of "Not useful"
//   DELETE /api/brief/learned/:kind             forget that
//   GET    /api/push                            public key and the person's own devices
//   POST   /api/push/devices                    { subscription, label } switch alerts on for this browser
//   PATCH  /api/push/devices/:id                { brief, urgent, decisions, details }
//   DELETE /api/push/devices/:id
//   POST   /api/push/devices/:id/test           send a test alert to that device
import { forbidden } from '../domain/access.js';
import { answerItem, briefConfig, briefView, buildBrief, learned, takeBack } from '../domain/brief.js';
import { addDevice, editDevice, listDevices, pushKeys, removeDevice, runAlerts, testDevice } from '../domain/push.js';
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

  app.get('/api/brief', async (req) => briefView(await buildBrief(db, { ...reader(req), entityId: req.query.entity_id || null, propertyId: req.query.property_id || null })));
  app.post('/api/brief/answer', async (req) => answerItem(db, req.body || {}, person(req)));
  app.delete('/api/brief/answer/:id', async (req) => takeBack(db, { id: req.params.id }, person(req)));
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
}
