// Hermes chat (owner only; the agent can see the whole portfolio through its MCP connector).
//   GET    /api/hermes/config                  connections (no keys), chosen agent, settings
//   PUT    /api/hermes/connections/:id/key     { key } save or clear (empty) a connection's API key
//   POST   /api/hermes/connections/:id/test    does it answer?
//   GET    /api/hermes/agents                  every agent each connection lists (/v1/models)
//   GET    /api/hermes/setup                   lines to paste into Hermes (.env, config.yaml)
//   GET    /api/hermes/conversations           recent chats
//   GET    /api/hermes/conversations/:id       one chat with its messages
//   PATCH  /api/hermes/conversations/:id       { title }
//   DELETE /api/hermes/conversations/:id
//   POST   /api/hermes/chat                    { conversationId?, message, context?, agent? }
//          Streams Server-Sent Events: "start" {conversationId}, "delta" {text}, "done" {message}, "error" {error}
import {requestPublish, saveAgent, workshopStatus} from '../domain/workshop.js';
import {WORKSHOP_RESOURCE} from '../domain/resources.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { HttpError, badRequest } from '../domain/errors.js';
import { workshopInventory, chat, connections, getConversation, hermesSettings, listAgents, listConversations, setKey, setupSnippet, testConnection } from '../domain/hermes.js';
import { accessOf, actorOf } from './records.js';

export default async function hermesRoutes(app, { db, fetchImpl = fetch, env = process.env }) {
  const owner = (req) => requireOwner(accessOf(req));

  app.get('/api/hermes/config', async (req) => {
    owner(req);
    const s = await hermesSettings(db);
    return { connections: await connections(db, env), agent: s.agent, historyMessages: s.historyMessages, sendPageContext: s.sendPageContext, systemPrompt: s.systemPrompt };
  });

  app.put('/api/hermes/connections/:id/key', async (req) => {
    owner(req);
    return setKey(db, req.params.id, req.body?.key ? String(req.body.key).trim() : '');
  });

  app.post('/api/hermes/connections/:id/test', async (req) => {
    owner(req);
    return testConnection(db, req.params.id, { fetchImpl, env });
  });

  app.get('/api/hermes/agents', async (req) => {
    owner(req);
    return listAgents(db, { fetchImpl, env });
  });

  function workshopOwner(req) {
    owner(req);
    if (WORKSHOP_RESOURCE.scope!=='owner' || accessOf(req).automation) throw forbidden('Sign in as the owner to manage agents.');
  }
  app.get('/api/hermes/workshop',async req=>{
    workshopOwner(req);
    return {...await workshopStatus(db,env), ...await workshopInventory(db,{fetchImpl,env})};
  });
  const save=async (req,reply)=>{
    workshopOwner(req);
    const body=req.body||{};
    const {options}=typeof body.archived==='boolean' && req.params.id ? {options:[]} : await workshopInventory(db,{fetchImpl,env});
    const row=await saveAgent(db,req.params.id,body,actorOf(req),options);
    if(!req.params.id) reply.code(201);
    return row;
  };
  app.post('/api/hermes/workshop',save);
  app.patch('/api/hermes/workshop/:id',save);
  app.post('/api/hermes/workshop/:id/sync',async (req,reply)=>{
    workshopOwner(req);
    const out=await requestPublish(db,req.params.id,req.body||{},actorOf(req),env);
    reply.code(201);
    return out;
  });

  app.get('/api/hermes/setup', async (req) => {
    owner(req);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    return setupSnippet({ appUrl: env.PUBLIC_URL || (host ? `${proto}://${host}` : null) });
  });

  app.get('/api/hermes/conversations', async (req) => {
    owner(req);
    return listConversations(db, { limit: req.query.limit });
  });
  app.get('/api/hermes/conversations/:id', async (req) => {
    owner(req);
    return getConversation(db, req.params.id);
  });
  app.patch('/api/hermes/conversations/:id', async (req) => {
    owner(req);
    const title = String(req.body?.title || '').trim().slice(0, 120);
    if (!title) throw badRequest('title is required');
    const row = (await db.query('UPDATE chat_conversations SET title = $2, updated_at = now() WHERE id = $1 RETURNING *', [req.params.id, title])).rows[0];
    if (!row) throw new HttpError(404, 'Conversation not found');
    return row;
  });
  app.delete('/api/hermes/conversations/:id', async (req) => {
    owner(req);
    const row = (await db.query('DELETE FROM chat_conversations WHERE id = $1 RETURNING id', [req.params.id])).rows[0];
    if (!row) throw new HttpError(404, 'Conversation not found');
    return row;
  });

  app.post('/api/hermes/chat', async (req, reply) => {
    owner(req);
    const body = req.body || {};
    // Check the request before starting the stream, so mistakes come back as plain errors.
    if (!String(body.message || '').trim()) throw badRequest('Type a message first');
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    try {
      const out = await chat(db, body, {
        actor: actorOf(req), fetchImpl, env,
        onStart: (c) => send('start', { conversationId: c.id, title: c.title, agent: c.agent }),
        onDelta: (text) => send('delta', { text }),
      });
      send('done', { message: out.message });
    } catch (e) {
      send('error', { error: e instanceof HttpError ? e.message : 'Something went wrong talking to Hermes' });
      if (!(e instanceof HttpError)) req.log?.error?.(e);
    }
    res.end();
  });
}
