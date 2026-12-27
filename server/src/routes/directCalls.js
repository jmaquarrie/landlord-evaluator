// Calls you make yourself (F-565).
//   GET/PUT /api/settings/direct-calls            connection, number and key for calls in the browser
//   POST    /api/direct-calls                     {contactId|phone, by: browser|phone, record, source?}
//   POST    /api/direct-calls/:id/finish          {status, durationSec, notes}
//   POST    /api/direct-calls/:id/recording       the sound, as a file
//   GET/PUT /api/settings/incoming-calls          ringing in the browser before Vapi
//   POST    /api/incoming-calls/line              {device} signs this browser in to ring; /line/here says it still can
//   POST    /api/incoming-calls/ringing           {device, from} who is ringing
//   POST    /api/incoming-calls/:id/answer        {device}
//   POST    /webhooks/telnyx/voice[/:id]          Telnyx asks where a call goes; signed by Telnyx
import { forbidden, requireOwner } from '../domain/access.js';
import { directCallSettings, finishDirectCall, saveDirectCallSettings, saveDirectRecording, startDirectCall } from '../domain/directCalls.js';
import { badRequest } from '../domain/errors.js';
import { answerIncoming, fromTelnyx, incomingSettings, joinLine, lineIsHere, ringingNow, routeAfterRinging, routeIncoming, saveIncomingSettings } from '../domain/incomingCalls.js';
import { accessOf, actorOf } from './records.js';

export default async function directCallRoutes(app, { db, attachmentsDir, env = process.env, fetchImpl = fetch }) {
  // A call goes out in the owner's name, so an automation can't start one.
  const person = (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Sign in to do this.');
    return { actor: actorOf(req), env, fetchImpl, dir: attachmentsDir };
  };
  app.get('/api/settings/direct-calls', async (req) => { requireOwner(accessOf(req)); return directCallSettings(db, env); });
  app.put('/api/settings/direct-calls', async (req) => saveDirectCallSettings(db, req.body || {}, person(req)));
  app.post('/api/direct-calls', async (req, reply) => {
    const out = await startDirectCall(db, req.body || {}, person(req));
    reply.code(201).header('cache-control', 'no-store');
    return out;
  });
  app.post('/api/direct-calls/:id/finish', async (req) => finishDirectCall(db, req.params.id, req.body || {}, person(req)));
  app.post('/api/direct-calls/:id/recording', async (req) => {
    const who = person(req);
    const part = await req.file();
    if (!part) throw badRequest('Send the recording as a file.');
    return saveDirectRecording(db, req.params.id, { buffer: await part.toBuffer(), mime: part.mimetype }, who);
  });

  // ----- Calls to your number -----
  app.get('/api/settings/incoming-calls', async (req) => { requireOwner(accessOf(req)); return incomingSettings(db, env); });
  app.put('/api/settings/incoming-calls', async (req) => saveIncomingSettings(db, req.body || {}, person(req)));
  app.post('/api/incoming-calls/line', async (req, reply) => {
    const out = await joinLine(db, req.body, { ...person(req), userId: req.user?.id || null });
    reply.header('cache-control', 'no-store');
    return out;
  });
  app.post('/api/incoming-calls/line/here', async (req) => { person(req); return lineIsHere(db, req.body); });
  app.post('/api/incoming-calls/ringing', async (req) => { person(req); return ringingNow(db, req.body || {}); });
  app.post('/api/incoming-calls/:id/answer', async (req) => answerIncoming(db, req.params.id, req.body, person(req)));

  // Outside /api, so there is no sign-in: only what Telnyx signed is answered. Anything refused here
  // makes Telnyx use its fallback instructions, which go to Vapi.
  const telnyxAsks = (work) => async (req, reply) => {
    if (!(await fromTelnyx(db, req))) return reply.code(401).send({ error: 'Not signed by Telnyx' });
    return reply.type('application/xml; charset=utf-8').send(await work(req));
  };
  app.post('/webhooks/telnyx/voice', telnyxAsks((req) => routeIncoming(db, req.body || {}, { env })));
  app.post('/webhooks/telnyx/voice/:id', telnyxAsks((req) => routeAfterRinging(db, req.params.id, req.body || {})));
}
