// Calls you make yourself (F-565).
//   GET/PUT /api/settings/direct-calls            connection, number and key for calls in the browser
//   POST    /api/direct-calls                     {contactId|phone, by: browser|phone, record, source?}
//   POST    /api/direct-calls/:id/finish          {status, durationSec, notes}
//   POST    /api/direct-calls/:id/recording       the sound, as a file
import { forbidden, requireOwner } from '../domain/access.js';
import { directCallSettings, finishDirectCall, saveDirectCallSettings, saveDirectRecording, startDirectCall } from '../domain/directCalls.js';
import { badRequest } from '../domain/errors.js';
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
}
