// Sign-in and user management.
//
// First run: POST /api/auth/setup creates the first owner (only while there are no users).
// Then: POST /api/auth/login returns a session token for "Authorization: Bearer <token>".
// Owners manage users and their per-entity access under /api/users.
import {
  checkSignIn, clearLoginFailures, createSession, createSignInLink, endOtherSessions, endSession, hashPassword,
  listUserSessions, publicUser, redeemSignInLink, revokeUserSession, signInLinkUser, takeTry, usersExist, validatePreferencesPatch, verifyPassword,
} from '../domain/auth.js';
import { beginTwoStep, checkSecondStep, confirmTwoStep, removeTwoStep, twoStepStatus } from '../domain/twoStep.js';
import { setting } from '../domain/settings.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { audit } from '../domain/audit.js';
import { badRequest, HttpError, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { publicUrl } from '../domain/publicUrl.js';
import { accessOf } from './records.js';
import { mayChangeOwner } from '../../../src/lib/recordOwners.js';
import { AREA_IDS } from '../../../src/lib/areas.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = ['owner', 'manager', 'member'];
const checkRole = (role) => { if (!ROLES.includes(role)) throw badRequest('role must be owner, manager or member'); };
const cleanAreas = (areas) => {
  if (!Array.isArray(areas) || areas.some((a) => !AREA_IDS.includes(a))) throw badRequest(`areas must be a list of: ${AREA_IDS.join(', ')}`);
  return [...new Set(areas)];
};
const cleanEmail = (e) => String(e || '').trim().toLowerCase();

async function setAccess(db, userId, list) {
  if (!Array.isArray(list)) throw badRequest('access must be a list of { entity_id, level }');
  await db.query('DELETE FROM user_entity_access WHERE user_id = $1', [userId]);
  for (const a of list) {
    if (!['read', 'write'].includes(a?.level)) throw badRequest('level must be read or write');
    await db.query('INSERT INTO user_entity_access (user_id, entity_id, level) VALUES ($1, $2, $3)', [userId, a.entity_id, a.level]);
  }
}

async function userWithAccess(db, id) {
  const user = (await db.query('SELECT * FROM users WHERE id = $1', [id])).rows[0];
  if (!user) throw notFound('User not found');
  const access = (await db.query('SELECT entity_id, level FROM user_entity_access WHERE user_id = $1 ORDER BY entity_id', [id])).rows;
  return { ...publicUser(user), access, two_step: (await twoStepStatus(db, id)).on };
}

export default async function authRoutes(app, { db, env = process.env, fetchImpl = fetch }) {
  // The link's address must come from the server's own setting. A request can claim to come from any site,
  // and that site would then be sent the way in.
  const linksOn = async () => !!env.SIGN_IN_WEBHOOK_URL && !!publicUrl(db, env) && ((await setting(db, 'sign_in')) || {}).magicLinks === true;

  // Ten wrong passwords for one email from one address, or a hundred from one address trying many emails.
  const signIn = async (req, email) => {
    const from = `from:${req.ip}`;
    const pair = `pair:${req.ip}:${email}`;
    if (!takeTry(from, 100) || !takeTry(pair)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    const user = await checkSignIn(db, email, req.body?.password);
    if (!user) throw new HttpError(401, 'Wrong email or password');
    clearLoginFailures(pair);
    clearLoginFailures(from);
    await checkSecondStep(db, user, req.body?.code);
    return user;
  };

  app.get('/api/auth/status', async (req) => ({
    usersExist: await usersExist(db),
    signedIn: req.user ? publicUser(req.user) : null,
    magicLinks: await linksOn(),
  }));

  // Ask for a sign-in link. The answer is the same whether or not the email has an account.
  app.post('/api/auth/link', async (req) => {
    if (!(await linksOn())) throw new HttpError(404, 'Sign-in links are not switched on');
    const email = cleanEmail(req.body?.email);
    if (!takeTry(`link:${email}`)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.'); // a flood of links is slowed too
    const user = EMAIL.test(email) && (await db.query('SELECT * FROM users WHERE email = $1 AND NOT disabled', [email])).rows[0];
    if (user) {
      const cfg = (await setting(db, 'sign_in')) || {};
      const { token, expires } = await createSignInLink(db, user, { minutes: cfg.linkMinutes });
      const origin = publicUrl(db, env);
      const url = `${origin}/#/sign-in-link?token=${encodeURIComponent(token)}`;
      try {
        await fetchImpl(env.SIGN_IN_WEBHOOK_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...(env.SIGN_IN_WEBHOOK_SECRET ? { 'x-webhook-secret': env.SIGN_IN_WEBHOOK_SECRET } : {}) },
          body: JSON.stringify({ event: 'sign_in.link', email: user.email, name: user.name, url, expires_at: expires }),
        });
      } catch {
        // Say nothing different: the person can use their password instead.
      }
      await audit(db, { actor: user.email, action: 'sign-in-link', recordType: 'users', recordId: user.id });
    }
    return { ok: true, message: 'If that email has an account, a sign-in link is on its way.' };
  });

  const sessionMeta = (req) => ({ userAgent: req.headers['user-agent'] || null, ip: req.ip || null });
  const currentTokenOf = (req) => req.sessionToken || req.headers.authorization?.replace(/^Bearer /, '') || null;

  app.post('/api/auth/link/redeem', async (req, reply) => {
    // The link is only used up once the code is right, so a mistyped code doesn't need a new email.
    const whose = await signInLinkUser(db, req.body?.token);
    if (whose) await checkSecondStep(db, whose, req.body?.code);
    const user = whose && await redeemSignInLink(db, req.body?.token);
    if (!user) throw new HttpError(401, 'This sign-in link has expired or was already used. Ask for a new one.');
    await audit(db, { actor: user.email, action: 'sign-in', recordType: 'users', recordId: user.id, after: { via: 'link' } });
    const token = await createSession(db, user.id, sessionMeta(req));
    setSessionCookie(reply, token, req);
    return { token, user: publicUser(user) };
  });

  app.post('/api/auth/setup', async (req, reply) => {
    if (await usersExist(db)) throw new HttpError(409, 'Already set up: sign in instead');
    const { email, name, password } = req.body || {};
    if (!EMAIL.test(cleanEmail(email)) || !name) throw badRequest('email and name are required');
    const hash = await hashPassword(password);
    // Two people setting up at the same moment must not both become the owner.
    const user = await db.transaction(async (tx) => {
      await tx.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
      if (await usersExist(tx)) throw new HttpError(409, 'Already set up: sign in instead');
      return (await tx.query(
        `INSERT INTO users (id, email, name, role, password_hash) VALUES ($1, $2, $3, 'owner', $4) RETURNING *`,
        [newId(), cleanEmail(email), name, hash],
      )).rows[0];
    });
    await audit(db, { actor: user.email, action: 'setup', recordType: 'users', recordId: user.id });
    const token = await createSession(db, user.id, sessionMeta(req));
    setSessionCookie(reply, token, req);
    reply.code(201);
    return { token, user: publicUser(user) };
  });

  app.post('/api/auth/login', async (req, reply) => {
    const email = cleanEmail(req.body?.email);
    const user = await signIn(req, email);
    const token = await createSession(db, user.id, sessionMeta(req));
    setSessionCookie(reply, token, req);
    return { token, user: publicUser(user) };
  });

  const clearN8nCookie = (req, reply) => {
    const isHttps = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
    reply.header('set-cookie', [
      'nectar_n8n_session=',
      'Path=/api/hermes/n8n-proxy',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=0',
      ...(isHttps ? ['Secure'] : []),
    ].join('; '));
  };

  app.post('/api/auth/logout', async (req, reply) => {
    const token = currentTokenOf(req);
    if (token) await endSession(db, token);
    clearSessionCookie(reply, req);
    clearN8nCookie(req, reply);
    return { ok: true };
  });

  app.post('/api/auth/switch', async (req, reply) => {
    const email = cleanEmail(req.body?.email);
    const user = await signIn(req, email);
    const token = await createSession(db, user.id, sessionMeta(req));
    const oldToken = currentTokenOf(req);
    if (oldToken && req.user) await endSession(db, oldToken);
    clearN8nCookie(req, reply);
    setSessionCookie(reply, token, req);
    await audit(db, { actor: user.email, action: 'sign-in', recordType: 'users', recordId: user.id, after: { via: 'switch', from: req.user?.email || null } });
    return { token, user: publicUser(user) };
  });

  app.get('/api/auth/me', async (req) => {
    const access = accessOf(req);
    // Your own contact, so a task given to you is on it too (F-516).
    const user = req.user ? { ...publicUser(req.user), contact_id: (await db.query(
      'SELECT id FROM contacts WHERE deleted_at IS NULL AND lower($1) = ANY(regexp_split_to_array(lower(email), $2)) ORDER BY created_at LIMIT 1',
      [req.user.email, '[,;[:space:]]+'])).rows[0]?.id || null } : null;
    const preferences = user
      ? user.preferences
      : ((await setting(db, 'owner_account_preferences')) || {});
    return {
      user,
      preferences: preferences && typeof preferences === 'object' && !Array.isArray(preferences) ? preferences : {},
      actor: access.actor,
      isOwner: access.isOwner && !access.manager,
      canChangeOwner: mayChangeOwner(access),
      areas: access.manager ? [...access.areas] : null,
      read: [...access.read],
      write: [...access.write],
    };
  });

  app.patch('/api/auth/preferences', async (req) => {
    const access = accessOf(req);
    const patch = validatePreferencesPatch(req.body || {});
    const removeKeys = Object.keys(patch).filter((k) => patch[k] === null);
    const setObj = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== null));
    if (req.user) {
      const row = (await db.query(
        `UPDATE users
            SET preferences = (COALESCE(preferences, '{}'::jsonb) - $2::text[]) || $3::jsonb,
                updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [req.user.id, removeKeys, JSON.stringify(setObj)],
      )).rows[0];
      const user = publicUser(row);
      return { ok: true, preferences: user.preferences, user };
    }
    if (!access.isOwner) {
      throw badRequest('Sign in to an account to save account preferences');
    }
    const current = (await setting(db, 'owner_account_preferences')) || {};
    const nextPrefs = { ...(typeof current === 'object' && !Array.isArray(current) ? current : {}) };
    for (const k of removeKeys) delete nextPrefs[k];
    Object.assign(nextPrefs, setObj);
    await db.query(
      `INSERT INTO settings (key, effective_from, value) VALUES ('owner_account_preferences', '1900-01-01', $1)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(nextPrefs)],
    );
    return { ok: true, preferences: nextPrefs, user: null };
  });

  app.post('/api/auth/password', async (req) => {
    if (!req.user) throw badRequest('Sign in as a user to change a password');
    const tries = `password:${req.user.id}`;
    if (!takeTry(tries)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    if (!(await verifyPassword(req.body?.current, req.user.password_hash))) throw new HttpError(401, 'Current password is wrong');
    clearLoginFailures(tries);
    await db.query('UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1', [req.user.id, await hashPassword(req.body?.next)]);
    // Anyone else signed in as this person is signed out. This device stays signed in.
    const current = currentTokenOf(req);
    if (current) await endOtherSessions(db, req.user.id, current);
    await audit(db, { actor: req.user.email, action: 'password', recordType: 'users', recordId: req.user.id });
    return { ok: true };
  });

  // ----- Two-step sign-in, for your own account -----
  // Turning it on or off needs the password again, so a device left signed in can't do either.
  const samePerson = async (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    const tries = `password:${req.user.id}`;
    if (!takeTry(tries)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    if (!(await verifyPassword(req.body?.password, req.user.password_hash))) throw new HttpError(403, 'That password is wrong.');
    clearLoginFailures(tries);
    return req.user;
  };
  app.get('/api/auth/two-step', async (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    return twoStepStatus(db, req.user.id);
  });
  app.post('/api/auth/two-step/begin', async (req) => beginTwoStep(db, await samePerson(req)));
  app.post('/api/auth/two-step/confirm', async (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    const done = await confirmTwoStep(db, req.user, req.body?.code);
    const current = currentTokenOf(req);
    if (current) await endOtherSessions(db, req.user.id, current); // anyone already in has to pass it too
    await audit(db, { actor: req.user.email, action: 'two_step_on', recordType: 'users', recordId: req.user.id });
    return done;
  });
  app.post('/api/auth/two-step/off', async (req) => {
    const user = await samePerson(req);
    await checkSecondStep(db, user, req.body?.code).catch((e) => { throw e.status === 401 ? new HttpError(403, e.message, e.details) : e; });
    if (await removeTwoStep(db, user.id)) await audit(db, { actor: user.email, action: 'two_step_off', recordType: 'users', recordId: user.id });
    return twoStepStatus(db, user.id);
  });

  app.get('/api/auth/sessions', async (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    return listUserSessions(db, req.user.id, currentTokenOf(req));
  });

  app.post('/api/auth/sessions/revoke-others', async (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    const current = currentTokenOf(req);
    const revoked = current ? await endOtherSessions(db, req.user.id, current) : 0;
    await audit(db, { actor: req.user.email, action: 'revoke_other_sessions', recordType: 'users', recordId: req.user.id });
    return { ok: true, revoked };
  });

  app.delete('/api/auth/sessions/:id', async (req) => {
    if (!req.user) throw forbidden('Sign in with your account first.');
    const res = await revokeUserSession(db, req.user.id, req.params.id);
    await audit(db, { actor: req.user.email, action: 'revoke_session', recordType: 'sessions', recordId: res.id });
    return res;
  });

  // ----- Owners manage users -----
  // The automation token can read who has access, but a new sign-in would let it approve its own requests.
  const person = (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Sign in as an owner to manage people.');
  };
  app.get('/api/users', async (req) => {
    requireOwner(accessOf(req));
    const users = (await db.query('SELECT id FROM users ORDER BY created_at')).rows;
    return Promise.all(users.map((u) => userWithAccess(db, u.id)));
  });

  app.get('/api/users/:id', async (req) => {
    requireOwner(accessOf(req));
    return userWithAccess(db, req.params.id);
  });

  app.post('/api/users', async (req, reply) => {
    person(req);
    const { email, name, password, role = 'member', person_id = null, access = [], areas = [], can_change_owner = false } = req.body || {};
    if (!EMAIL.test(cleanEmail(email)) || !name) throw badRequest('email and name are required');
    checkRole(role);
    const id = newId();
    await db.query(
      'INSERT INTO users (id, email, name, role, person_id, password_hash, areas, can_change_owner) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [id, cleanEmail(email), name, role, person_id, await hashPassword(password), cleanAreas(areas), can_change_owner === true],
    );
    await setAccess(db, id, access);
    const user = await userWithAccess(db, id);
    await audit(db, { actor: accessOf(req).actor, action: 'create', recordType: 'users', recordId: id, after: user });
    reply.code(201);
    return user;
  });

  app.patch('/api/users/:id', async (req) => {
    person(req);
    const before = await userWithAccess(db, req.params.id);
    const { name, role, person_id, disabled, password, access, areas, can_change_owner } = req.body || {};
    if (role !== undefined) checkRole(role);
    if (req.user?.id === req.params.id && ((role !== undefined && role !== 'owner') || disabled === true)) {
      throw badRequest("You can't demote or disable yourself");
    }
    const sets = [];
    const params = [req.params.id];
    const set = (col, v) => sets.push(`${col} = $${params.push(v)}`);
    if (name !== undefined) set('name', name);
    if (role !== undefined) set('role', role);
    if (areas !== undefined) set('areas', cleanAreas(areas));
    if (can_change_owner !== undefined) set('can_change_owner', can_change_owner === true);
    if (person_id !== undefined) set('person_id', person_id);
    if (disabled !== undefined) set('disabled', Boolean(disabled));
    if (password !== undefined) set('password_hash', await hashPassword(password));
    if (sets.length) await db.query(`UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, params);
    if (access !== undefined) await setAccess(db, req.params.id, access);
    if (disabled === true || password !== undefined) await db.query('DELETE FROM sessions WHERE user_id = $1', [req.params.id]);
    const after = await userWithAccess(db, req.params.id);
    await audit(db, { actor: accessOf(req).actor, action: 'update', recordType: 'users', recordId: req.params.id, before, after });
    return after;
  });

  // For someone who has lost their phone and their recovery codes. Never for yourself.
  app.delete('/api/users/:id/two-step', async (req) => {
    person(req);
    if (req.user?.id === req.params.id) throw badRequest('Turn off your own in My account.');
    const before = await userWithAccess(db, req.params.id);
    if (await removeTwoStep(db, before.id)) await audit(db, { actor: accessOf(req).actor, action: 'two_step_off', recordType: 'users', recordId: before.id });
    return userWithAccess(db, before.id);
  });

  app.delete('/api/users/:id', async (req) => {
    person(req);
    if (req.user?.id === req.params.id) throw badRequest("You can't delete yourself");
    const before = await userWithAccess(db, req.params.id);
    await db.query('DELETE FROM users WHERE id = $1', [req.params.id]);
    await audit(db, { actor: accessOf(req).actor, action: 'delete', recordType: 'users', recordId: req.params.id, before });
    return before;
  });

}

function appendSetCookie(reply, cookieStr) {
  const prev = reply.getHeader('set-cookie');
  if (!prev) reply.header('set-cookie', [cookieStr]);
  else if (Array.isArray(prev)) reply.header('set-cookie', [...prev, cookieStr]);
  else reply.header('set-cookie', [String(prev), cookieStr]);
}

// The Chrome extension keeps its own token. Its calls carry this browser's cookies, so without this its
// sign-in and sign-out would replace or end the app's own session in the same browser.
const keepsOwnToken = (req) => req?.headers?.['x-actor'] === 'extension';

export function setSessionCookie(reply, token, req) {
  if (keepsOwnToken(req)) return;
  const isHttps = req?.protocol === 'https' || req?.headers?.['x-forwarded-proto'] === 'https';
  appendSetCookie(reply, [
    `nectar_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${30 * 86400}`,
    ...(isHttps ? ['Secure'] : []),
  ].join('; '));
}

export function clearSessionCookie(reply, req) {
  if (keepsOwnToken(req)) return;
  const isHttps = req?.protocol === 'https' || req?.headers?.['x-forwarded-proto'] === 'https';
  appendSetCookie(reply, [
    'nectar_session=',
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    ...(isHttps ? ['Secure'] : []),
  ].join('; '));
}
