// WebAuthn Passkey routes (registration requires sign-in; login routes are public).
import { forbidden } from '../domain/access.js';
import { takeTry } from '../domain/auth.js';
import { HttpError } from '../domain/errors.js';
import {
  beginLogin,
  beginRegistration,
  deletePasskey,
  finishLogin,
  finishRegistration,
  listPasskeys,
  rpConfig,
} from '../domain/passkeys.js';
import { setSessionCookie } from './auth.js';

export default async function passkeyRoutes(app, { db, env = process.env }) {
  const needUser = (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    return req.user;
  };
  const limitPasskey = (req) => {
    if (!takeTry(`passkey:${req.ip}`, 30)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  };

  app.get('/api/auth/passkeys', async (req) => {
    const user = needUser(req);
    return listPasskeys(db, user.id);
  });

  app.post('/api/auth/passkeys/register/options', async (req) => {
    const user = needUser(req);
    return beginRegistration(db, user, rpConfig(db, env, req));
  });

  app.post('/api/auth/passkeys/register/verify', async (req) => {
    const user = needUser(req);
    return finishRegistration(db, user, req.body?.credential, rpConfig(db, env, req), { label: req.body?.label });
  });

  app.delete('/api/auth/passkeys/:id', async (req) => {
    const user = needUser(req);
    return deletePasskey(db, user.id, req.params.id, { actor: user.email });
  });

  app.post('/api/auth/passkeys/login/options', async (req) => {
    limitPasskey(req);
    return beginLogin(db, { email: req.body?.email || null }, rpConfig(db, env, req));
  });

  app.post('/api/auth/passkeys/login/verify', async (req, reply) => {
    limitPasskey(req);
    const result = await finishLogin(db, req.body?.credential, rpConfig(db, env, req), {
      userAgent: req.headers['user-agent'] || null,
      ip: req.ip || null,
    });
    setSessionCookie(reply, result.token, req);
    return result;
  });
}
