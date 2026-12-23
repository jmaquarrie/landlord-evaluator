// File storage: local disk, optionally copied to Google Drive (owner only, except the callback).
//   GET    /api/storage/status
//   POST   /api/storage/gdrive/connect            { previews? } -> { url } Google sign-in
//   GET    /api/storage/gdrive/callback           Google returns here; redirects to Settings
//   POST   /api/storage/gdrive/push               copy files not yet in Drive; drop local copies if set (n8n nightly)
//   DELETE /api/storage/gdrive                    forget the Drive sign-in (files stay in Drive)
//   GET    /api/storage/gdrive/picker             { token, apiKey, appId } for Google's file picker
//   GET    /api/storage/gdrive/folder/:id         list files inside a linked Google Drive folder
//   POST   /api/storage/gdrive/folder             link a Google Drive folder to a record
import { requireOwner } from '../domain/access.js';
import { HttpError } from '../domain/errors.js';
import { accessOf, actorOf } from './records.js';

export default async function storageRoutes(app, { storage }) {
  const owner = (req) => requireOwner(accessOf(req));
  app.get('/api/storage/status', async (req) => { owner(req); return storage.status(); });
  app.post('/api/storage/gdrive/connect', async (req) => { owner(req); return { url: await storage.connectUrl({ previews: req.body?.previews === true }) }; });
  app.get('/api/storage/gdrive/callback', async (req, reply) => {
    try {
      await storage.complete({ code: req.query.code, state: req.query.state });
      return reply.redirect('/#/settings/drive=connected');
    } catch (e) {
      const msg = e instanceof HttpError ? e.message : 'Google sign-in failed';
      return reply.redirect(`/#/settings/drive_error=${encodeURIComponent(msg)}`);
    }
  });
  app.post('/api/storage/gdrive/push', async (req) => { owner(req); return storage.push(); });
  app.delete('/api/storage/gdrive', async (req) => { owner(req); return storage.disconnect(); });
  app.get('/api/storage/gdrive/picker', async (req, reply) => {
    owner(req);
    reply.header('cache-control', 'no-store');
    return storage.pickerConfig();
  });
  app.put('/api/storage/gdrive/picker', async (req) => { owner(req); return storage.savePicker(req.body || {}, actorOf(req)); });
  app.get('/api/storage/gdrive/files', async (req) => { owner(req); return storage.sharedFiles(req.query); });
  app.get('/api/storage/gdrive/folder/:id', async (req) => { owner(req); return storage.listFolder(req.params.id, req.query); });
  app.post('/api/storage/gdrive/folder', async (req, reply) => {
    owner(req);
    const { record_type: recordType, record_id: recordId, folder_id: folderId, tags } = req.body || {};
    const row = await storage.linkFolder({ recordType, recordId, folderId, tags, actor: actorOf(req) });
    reply.code(201);
    return row;
  });
}
