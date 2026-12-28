import { deleteSavedView, listSavedViews, upsertSavedView } from '../domain/savedViews.js';
import { accessOf, actorOf } from './records.js';

export default async function savedViewRoutes(app, { db }) {
  app.get('/api/saved-views', (req) => listSavedViews(db, { scope: req.query?.scope, access: accessOf(req) }));
  app.post('/api/saved-views', (req, reply) => upsertSavedView(db, req.body || {}, { access: accessOf(req), actor: actorOf(req) }).then((row) => reply.code(201).send(row)));
  app.delete('/api/saved-views/:id', (req) => deleteSavedView(db, req.params.id, { access: accessOf(req), actor: actorOf(req) }));
}
