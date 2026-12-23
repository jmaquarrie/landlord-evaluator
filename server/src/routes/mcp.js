// Settings › Outside agents. Only a signed-in owner can use these: the automation token can't, so an
// assistant can never give itself or anyone else a key.
//   GET /api/mcp   PUT /api/mcp {enabled}   POST /api/mcp/keys   PUT and DELETE /api/mcp/keys/:id
import { forbidden, requireOwner } from '../domain/access.js';
import { checkLoginRate, clearLoginFailures, recordLoginFailure, verifyPassword } from '../domain/auth.js';
import { HttpError, badRequest } from '../domain/errors.js';
import { AREAS, MAX_DAYS, changeKey, createKey, isEnabled, listKeys, revokeKey, setEnabled } from '../mcp/keys.js';
import { accessOf } from './records.js';

export default async function mcpRoutes(app, { db }) {
  // Set by index.js once the separate port is listening.
  app.decorate('mcp', { running: false, url: null });
  const owner = (req) => {
    requireOwner(accessOf(req));
    if (!req.user || accessOf(req).automation) throw forbidden('Sign in as an owner to manage outside agents.');
    return req.user;
  };
  const status = async () => ({ ...app.mcp, enabled: await isEnabled(db), keys: await listKeys(db), areas: AREAS, maxDays: MAX_DAYS });

  app.get('/api/mcp', async (req) => { owner(req); return status(); });
  app.put('/api/mcp', async (req) => {
    const user = owner(req);
    if (typeof req.body?.enabled !== 'boolean') throw badRequest('enabled must be true or false');
    await setEnabled(db, req.body.enabled, user.email);
    return status();
  });
  // The password again, so a phone left unlocked isn't enough to hand out access.
  const withPassword = async (req) => {
    const user = owner(req);
    const attempts = `mcp:${user.email}`;
    if (!checkLoginRate(attempts)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    if (!(await verifyPassword(req.body?.password, user.password_hash))) {
      recordLoginFailure(attempts);
      throw forbidden("That isn't your password.");
    }
    clearLoginFailures(attempts);
    return user;
  };
  app.post('/api/mcp/keys', async (req, reply) => {
    const user = await withPassword(req);
    return reply.code(201).send(await createKey(db, req.body, user));
  });
  app.put('/api/mcp/keys/:id', async (req) => {
    const user = await withPassword(req);
    return changeKey(db, req.params.id, req.body, user.email);
  });
  app.delete('/api/mcp/keys/:id', async (req) => revokeKey(db, req.params.id, owner(req).email));
}
