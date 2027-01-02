import { goals, workspaceTools } from '../../../src/lib/workspaceFocus.js';
import { isGridSize } from '../../../src/lib/reportWidths.js';
// Passwords, sessions and loading a signed-in person's access.
import { MOBILE_NAV_CATALOG } from '../../../src/lib/mobileNav.js';
import { DEFAULT_DATES } from '../../../src/lib/financePeriods.js';
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { NOTIFICATION_TYPE_SET, normalizeDisabledNotificationTypes } from '../../../src/lib/notifications.js';

const scrypt = promisify(scryptCb);
const SESSION_DAYS = 30;
export const MIN_PASSWORD = 10;

const lastSeenTouched = new Map();
const LAST_SEEN_TOUCH_MS = 5 * 60 * 1000;

export function describeUserAgent(ua) {
  const s = String(ua || '');
  if (!s) return 'Web browser';
  const os = /iPhone/i.test(s) ? 'iPhone'
    : /iPad/i.test(s) ? 'iPad'
    : /Android/i.test(s) ? 'Android'
    : /Mac OS X|Macintosh/i.test(s) ? 'Mac'
    : /Windows/i.test(s) ? 'Windows'
    : /Linux/i.test(s) ? 'Linux'
    : '';
  const browser = /Edg\//i.test(s) ? 'Edge'
    : /OPR\/|Opera/i.test(s) ? 'Opera'
    : /Firefox\//i.test(s) ? 'Firefox'
    : /CriOS\/|Chrome\//i.test(s) ? 'Chrome'
    : /Safari\//i.test(s) ? 'Safari'
    : '';
  return [os, browser].filter(Boolean).join(' · ') || 'Web browser';
}

export async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw badRequest(`Password must be at least ${MIN_PASSWORD} characters`);
  }
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, salt, key] = String(stored).split('$');
  if (kind !== 'scrypt' || typeof password !== 'string') return false;
  const expected = Buffer.from(key, 'base64');
  const actual = await scrypt(password, Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

// An account that doesn't exist takes as long to refuse as a wrong password, so guessing can't find emails.
let nobody = null;
/** The person, if the password is theirs. Null for a wrong password or no such account. */
export async function checkSignIn(db, email, password) {
  const user = (await db.query('SELECT * FROM users WHERE email = $1 AND NOT disabled', [email])).rows[0];
  nobody ||= await hashPassword(randomBytes(24).toString('base64'));
  const ok = await verifyPassword(password, user?.password_hash || nobody);
  return user && ok ? user : null;
}

/** Compares two secrets without the time it takes giving anything away. */
export const sameSecret = (a, b) => Boolean(a && b) && timingSafeEqual(createHash('sha256').update(String(a)).digest(), createHash('sha256').update(String(b)).digest());

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const tokenHash = (token) => (token ? sha256(String(token)) : null);

/** Creates a session and returns its token (only the hash is stored). */
export async function createSession(db, userId, { userAgent = null, ip = null } = {}) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  const ua = userAgent ? String(userAgent).slice(0, 240) : null;
  const addr = ip ? String(ip).slice(0, 64) : null;
  await db.query(
    'INSERT INTO sessions (id, token_hash, user_id, expires_at, user_agent, ip, last_seen_at) VALUES ($1, $2, $3, $4, $5, $6, now())',
    [newId(), sha256(token), userId, expires, ua, addr],
  );
  return token;
}

export async function endSession(db, token) {
  const hash = sha256(token);
  lastSeenTouched.delete(hash);
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hash]);
}

export async function endOtherSessions(db, userId, token) {
  const { rows } = await db.query(
    'DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2 RETURNING token_hash',
    [userId, sha256(token)],
  );
  for (const r of rows) lastSeenTouched.delete(r.token_hash);
  return rows.length;
}

export async function listUserSessions(db, userId, currentToken = null) {
  const currentHash = currentToken ? sha256(currentToken) : null;
  const { rows } = await db.query(
    `SELECT id, token_hash, user_agent, ip, created_at, COALESCE(last_seen_at, created_at) AS last_seen_at, expires_at
       FROM sessions
      WHERE user_id = $1 AND expires_at > now()
      ORDER BY COALESCE(last_seen_at, created_at) DESC`,
    [userId],
  );
  return rows.map((r) => ({
    id: r.id || r.token_hash.slice(0, 16),
    device: describeUserAgent(r.user_agent),
    ip: r.ip || null,
    created_at: r.created_at,
    last_seen_at: r.last_seen_at,
    expires_at: r.expires_at,
    current: Boolean(currentHash && r.token_hash === currentHash),
  }));
}

export async function revokeUserSession(db, userId, sessionId) {
  const { rows } = await db.query(
    'DELETE FROM sessions WHERE user_id = $1 AND (id = $2 OR substr(token_hash, 1, 16) = $2) RETURNING id, token_hash',
    [userId, String(sessionId || '')],
  );
  if (!rows[0]) throw notFound('Session not found');
  lastSeenTouched.delete(rows[0].token_hash);
  return { ok: true, id: rows[0].id || String(sessionId) };
}

export async function userFromToken(db, token) {
  const { rows } = await db.query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.disabled`,
    [sha256(token)],
  );
  return rows[0] ?? null;
}

/** The signed-in user and their entity access in one round trip (runs on every API call). */
export async function sessionFromToken(db, token) {
  const hash = sha256(token);
  const { rows } = await db.query(
    `SELECT u.*, COALESCE((SELECT json_agg(json_build_object('entity_id', a.entity_id, 'level', a.level))
        FROM user_entity_access a WHERE a.user_id = u.id), '[]'::json) AS _access
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.disabled`,
    [hash],
  );
  if (!rows[0]) return null;
  const now = Date.now();
  const prev = lastSeenTouched.get(hash) || 0;
  if (now - prev > LAST_SEEN_TOUCH_MS) {
    if (lastSeenTouched.size > 500) {
      const oldest = lastSeenTouched.keys().next().value;
      if (oldest) lastSeenTouched.delete(oldest);
    }
    lastSeenTouched.set(hash, now);
    db.query('UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1', [hash]).catch(() => {});
  }
  const { _access, ...user } = rows[0];
  const list = typeof _access === 'string' ? JSON.parse(_access) : _access;
  return { user, access: accessFromRows(user, list) };
}

export async function accessFor(db, user) {
  const { rows } = await db.query('SELECT entity_id, level FROM user_entity_access WHERE user_id = $1', [user.id]);
  return accessFromRows(user, rows);
}

function accessFromRows(user, rows) {
  const read = new Set(rows.map((r) => r.entity_id));
  const write = new Set(rows.filter((r) => r.level === 'write').map((r) => r.entity_id));
  // Inside the areas switched on for them a manager does what an owner can. managerMay() (areaRules.js) stops everything else first.
  const canChangeOwner = user.role === 'owner' || user.can_change_owner === true;
  if (user.role === 'manager') return { actor: user.email, userId: user.id, canChangeOwner, isOwner: true, manager: true, areas: new Set(user.areas || []), read, write };
  return { actor: user.email, userId: user.id, canChangeOwner, isOwner: user.role === 'owner', read, write };
}

export const MOBILE_NAV_IDS = MOBILE_NAV_CATALOG.map((item) => item.id);
const MOBILE_NAV_SET = new Set(MOBILE_NAV_IDS);
export const MAX_MOBILE_NAV = 5;

/** Accept legacy half and full widths alongside validated grid sizes. */
function cleanWidths(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 200 ||
    Object.entries(raw).some(([id, w]) => !id || id.length > 100 || (![1, 2].includes(w) && !isGridSize(w)))) throw badRequest('Invalid report sizes');
  return { ...raw };
}

export function validatePreferencesPatch(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw badRequest('Preferences must be a JSON object');
  }
  const patch = {};
  if (Object.prototype.hasOwnProperty.call(body, 'mobileNav')) {
    const raw = body.mobileNav;
    if (raw === null) {
      patch.mobileNav = null;
    } else if (!Array.isArray(raw)) {
      throw badRequest('mobileNav must be a list of menu IDs or null');
    } else {
      const seen = new Set();
      const cleaned = [];
      for (const item of raw) {
        if (typeof item !== 'string' || !MOBILE_NAV_SET.has(item)) {
          throw badRequest(`Unknown mobile menu item: ${String(item)}`);
        }
        if (!seen.has(item)) {
          seen.add(item);
          cleaned.push(item);
        }
      }
      if (cleaned.length < 1 || cleaned.length > MAX_MOBILE_NAV) {
        throw badRequest(`Choose between 1 and ${MAX_MOBILE_NAV} mobile menu items`);
      }
      patch.mobileNav = cleaned;
    }
  }
  if (body.workspaceTools !== undefined) {
    const tools=body.workspaceTools;
    if (!Array.isArray(tools) || tools.length > Object.keys(workspaceTools).length ||
        tools.some(id=>typeof id !== 'string' || !Object.hasOwn(workspaceTools,id))) throw badRequest('Invalid workspace tools');
    patch.workspaceTools=[...new Set(tools)];
  }
  if (body.workspaceFocus !== undefined) {
    const ids = body.workspaceFocus;
    if (!Array.isArray(ids) || ids.length > goals.length || ids.some(id => !goals.some(([key]) => key === id))) {
      throw badRequest('Invalid workspace focus');
    }
    patch.workspaceFocus = [...new Set(ids)];
  }
  if (body.todayLayout !== undefined) {
    if (!['focus', 'original'].includes(body.todayLayout)) throw badRequest('Invalid Today layout');
    patch.todayLayout = body.todayLayout;
  }
  if (body.todayCards) {
    // hidden: folded shut. removed: standard cards taken off. reports: ones added. order: where each goes.
    const {day,hidden}=body.todayCards;
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Array.isArray(hidden) || hidden.length>40 ||
      hidden.some(key=>typeof key!=='string'||key.length>50)) throw badRequest('Invalid Today preferences');
    patch.todayCards={day,hidden};
    // boxes: figure boxes added (F-456). filters: each report's own date range and owner (F-455).
    const filters=body.todayCards.filters;
    if (filters!==undefined) {
      if (!filters || typeof filters!=='object' || Array.isArray(filters) || Object.keys(filters).length>40) throw badRequest('Invalid report filters');
      patch.todayCards.filters={};
      for (const [id,f] of Object.entries(filters)) {
        const {period,entity,months,netAxis}=f || {};
        if (id.length>100 || (period!==undefined && !/^\d{4}(Q[1-4]|-\d{2})?$/.test(period)) ||
          (entity!==undefined && (typeof entity!=='string' || entity.length>100)) ||
          (months!==undefined && !(Number.isInteger(months) && months>=1 && months<=60))) throw badRequest('Invalid report filters');
        patch.todayCards.filters[id]={...(['finance:months','dashboard:cashflow'].includes(id) && ['bar','line','cumulative'].includes(netAxis) ? {netAxis} : {}),...(period ? {period} : {}),...(entity ? {entity} : {}),...(months ? {months} : {})};
      }
    }
    if (body.todayCards.widths!==undefined) patch.todayCards.widths=cleanWidths(body.todayCards.widths);
    for (const key of ['removed','reports','order','boxes','figures']) {
      const ids=body.todayCards[key];
      if (ids===undefined) continue;
      if (!Array.isArray(ids) || ids.length>80 || ids.some(id=>typeof id!=='string' || !id || id.length>100)) throw badRequest('Invalid Today preferences');
      patch.todayCards[key]=[...new Set(ids)];
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'appearance')) {
    const raw = body.appearance;
    if (raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw badRequest('appearance must be an object or null');
    // Names of choices only; the app knows what each one looks like and ignores any it doesn't.
    const look = {};
    for (const key of ['mode', 'accent', 'menu', 'font', 'text', 'page', 'pattern', 'look']) {
      if (raw?.[key] === undefined) continue;
      if (!/^[a-z]{1,20}$/.test(raw[key])) throw badRequest(`Unknown appearance choice for ${key}`);
      look[key] = raw[key];
    }
    for (const key of ['background', 'motion']) if (raw?.[key] !== undefined) look[key] = raw[key] === true;
    patch.appearance = raw === null ? null : look;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'pinned')) {
    // Pages and records kept in the menu (src/lib/pinned.js).
    const raw = body.pinned;
    if (!Array.isArray(raw) || raw.length > 12 || raw.some((p) => typeof p?.path !== 'string' || !/^\/[\w/-]{1,120}$/.test(p.path)
      || typeof p.label !== 'string' || !p.label.trim() || p.label.length > 80)) throw badRequest('Invalid pinned pages');
    patch.pinned = raw.map(({ path, label }) => ({ path, label: label.trim() }));
  }
  if (Object.prototype.hasOwnProperty.call(body, 'sidebarNav')) {
    const raw = body.sidebarNav;
    if (raw === null) {
      patch.sidebarNav = null;
    } else if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw badRequest('sidebarNav must be an object or null');
    } else {
      const cleanList = (arr, max = 120) => {
        if (arr === undefined) return [];
        if (!Array.isArray(arr)) throw badRequest('sidebarNav lists must be arrays');
        const seen = new Set();
        const out = [];
        for (const item of arr) {
          if (typeof item !== 'string' || !item.trim() || item.length > 64) {
            throw badRequest(`Invalid sidebar menu key: ${String(item)}`);
          }
          const k = item.trim();
          if (!seen.has(k)) {
            seen.add(k);
            out.push(k);
          }
          if (out.length >= max) break;
        }
        return out;
      };
      const order = cleanList(raw.order);
      const hidden = cleanList(raw.hidden).filter((k) => k !== 'settings');
      const itemOrder = {};
      if (raw.itemOrder !== undefined) {
        if (!raw.itemOrder || typeof raw.itemOrder !== 'object' || Array.isArray(raw.itemOrder)) {
          throw badRequest('sidebarNav.itemOrder must be an object');
        }
        for (const [k, list] of Object.entries(raw.itemOrder).slice(0, 40)) {
          if (typeof k !== 'string' || !k.trim() || k.length > 64) continue;
          const cleaned = cleanList(list, 60);
          if (cleaned.length) itemOrder[k] = cleaned;
        }
      }
      patch.sidebarNav = { order, hidden, itemOrder };
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'notifications')) {
    const raw = body.notifications;
    if (raw === null) {
      patch.notifications = null;
    } else if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw badRequest('notifications must be an object or null');
    } else {
      const rawDisabled = raw.disabledTypes ?? [];
      if (!Array.isArray(rawDisabled)) {
        throw badRequest('notifications.disabledTypes must be an array');
      }
      for (const item of rawDisabled) {
        if (typeof item !== 'string' || !NOTIFICATION_TYPE_SET.has(item)) {
          throw badRequest(`Unknown notification type: ${String(item)}`);
        }
      }
      patch.notifications = { disabledTypes: normalizeDisabledNotificationTypes(rawDisabled) };
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'portfolio')) {
    // The columns this account shows in Portfolio, in order (F-447). null: the standard ones.
    const columns = body.portfolio?.columns;
    if (body.portfolio !== null && (!Array.isArray(columns) || columns.length > 60 || columns.some((k) => typeof k !== 'string' || !k || k.length > 80))) {
      throw badRequest('Invalid Portfolio columns');
    }
    patch.portfolio = body.portfolio === null ? null : { columns: [...new Set(columns)] };
  }
  if (Object.hasOwn(body,'financeVisual')) {
    const v=body.financeVisual;
    const valid=list=>Array.isArray(list) && list.length<=12 && list.every(k=>typeof k==='string' && /^[a-z]{1,24}$/.test(k));
    if (!v || typeof v.enabled!=='boolean' || !valid(v.hidden) || !valid(v.order)) throw badRequest('Invalid Finance layout');
    patch.financeVisual={enabled:v.enabled,hidden:[...new Set(v.hidden)],order:[...new Set(v.order)]};
  }
  // The size of each report on the built-in dashboards (F-590).
  if (Object.prototype.hasOwnProperty.call(body, 'reportWidths')) patch.reportWidths = body.reportWidths === null ? null : cleanWidths(body.reportWidths);
  if (Object.prototype.hasOwnProperty.call(body, 'reportDates')) {
    // The dates every report opens with (F-553). null: each page's own.
    if (body.reportDates !== null && !DEFAULT_DATES.some((d) => d.value === body.reportDates)) throw badRequest('Unknown default dates');
    patch.reportDates = body.reportDates;
  }
  if (Object.prototype.hasOwnProperty.call(body, 'listColumns')) {
    // The columns shown on each smart list, by list id, and on the page of lists itself (F-557, F-568).
    const raw = body.listColumns;
    const keys = (v) => Array.isArray(v) && v.length <= 60 && v.every((k) => typeof k === 'string' && k && k.length <= 120);
    if (raw !== null && (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length > 200 ||
      Object.entries(raw).some(([id, v]) => id.length > 100 || !keys(v)))) throw badRequest('Invalid list columns');
    patch.listColumns = raw === null ? null : Object.fromEntries(Object.entries(raw).map(([id, v]) => [id, [...new Set(v)]]));
  }
  if (!Object.keys(patch).length) {
    throw badRequest('No valid preferences provided');
  }
  return patch;
}

export const publicUser = ({ password_hash, preferences, ...u }) => ({ // eslint-disable-line no-unused-vars
  ...u,
  preferences: preferences && typeof preferences === 'object' && !Array.isArray(preferences) ? preferences : {},
});

export async function usersExist(db) {
  return (await db.query('SELECT EXISTS (SELECT 1 FROM users) AS e')).rows[0].e;
}

// Slows down password guessing: 10 failures per email per 15 minutes.
const failures = new Map();

export function recordLoginFailure(email) {
  const now = Date.now();
  // Made-up emails must not fill the memory.
  if (failures.size > 5000) for (const [k, v] of failures) if (failures.size > 10000 || now - v.since > 15 * 60000) failures.delete(k);
  const f = failures.get(email);
  if (!f || now - f.since > 15 * 60000) failures.set(email, { since: now, count: 1 });
  else f.count++;
}
/**
 * Counts a try before the password is checked, so a burst sent at once can't slip past the limit.
 * A right password clears it. Returns false when there have been too many.
 */
export function takeTry(name, max = 10) {
  const f = failures.get(name);
  if (f && Date.now() - f.since < 15 * 60000 && f.count >= max) return false;
  recordLoginFailure(name);
  return true;
}
export function clearLoginFailures(email) {
  failures.delete(email);
}

/**
 * Sign-in links ("magic links"). Off unless Settings > People and access turns them on and the
 * server has SIGN_IN_WEBHOOK_URL: the app posts { email, name, url, expires_at } there and n8n
 * sends the email. Only a hash of the token is kept, it works once, and it expires.
 */
export async function createSignInLink(db, user, { minutes = 15 } = {}) {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + Math.max(5, Math.min(60, Number(minutes) || 15)) * 60000).toISOString();
  await db.query('DELETE FROM sign_in_links WHERE expires_at < now() OR used_at IS NOT NULL');
  await db.query('INSERT INTO sign_in_links (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [sha256(token), user.id, expires]);
  return { token, expires };
}

/** Whose link this is, without using it up. */
export async function signInLinkUser(db, token) {
  return (await db.query(`SELECT u.* FROM sign_in_links l JOIN users u ON u.id = l.user_id
    WHERE l.token_hash = $1 AND l.used_at IS NULL AND l.expires_at > now() AND NOT u.disabled`, [sha256(String(token || ''))])).rows[0] || null;
}

export async function redeemSignInLink(db, token) {
  const row = (await db.query(
    `UPDATE sign_in_links SET used_at = now()
      WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
    [sha256(String(token || ''))],
  )).rows[0];
  if (!row) return null;
  return (await db.query('SELECT * FROM users WHERE id = $1 AND NOT disabled', [row.user_id])).rows[0] || null;
}
