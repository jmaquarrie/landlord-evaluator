// Keys for outside agents. Each names the owners (entities) and areas it may read, the
// kinds of record it may change (none unless chosen), and always runs out.
import { createHash, randomBytes } from 'node:crypto';
import { audit } from '../domain/audit.js';
import { badRequest, notFound } from '../domain/errors.js';
import { newId } from '../domain/ids.js';
import { EDIT_LIST } from './edit.js';
import { RECIPE_RIGHTS } from './recipes.js';

/** Everything a key can be allowed to do beyond reading: records it can change, and recipes. */
export const RIGHTS = [...EDIT_LIST, ...RECIPE_RIGHTS];

export const MAX_DAYS = 365;
export const AREAS = [
  { id: 'portfolio', label: 'Properties and compliance', hint: 'Properties, owners, certificates, tenancy dates and insurance renewals' },
  { id: 'money', label: 'Money', hint: 'Rents, loans, values, transactions and profit' },
  { id: 'work', label: 'Projects and tasks', hint: '' },
  { id: 'deals', label: 'Deals', hint: 'Address, asking price and stage. Includes deals with no buyer chosen' },
  { id: 'attention', label: 'Needs your attention', hint: 'Decisions waiting for you, what is due or late, and email subjects and calls waiting. Never the messages themselves' },
  { id: 'recipes', label: 'Recipe logs', hint: 'Each recipe run, its steps, results and errors' },
  { id: 'contacts', label: 'People', hint: "All contacts and companies with phone and email, and tenants' names" },
  { id: 'notes', label: 'Notes', hint: 'Notes, descriptions and bank wording. These can hold anything you typed' },
];
const AREA_IDS = AREAS.map((a) => a.id);
const FORMAT = /^nmcp_[A-Za-z0-9_-]{43}$/;
const hash = (key) => createHash('sha256').update(key).digest('hex');
const PUBLIC = 'id, name, hint, areas, edits, entity_ids, created_at, expires_at, revoked_at, last_used_at, uses';

export const isEnabled = async (db) => (await db.query('SELECT enabled FROM mcp_gateway')).rows[0]?.enabled === true;
export async function setEnabled(db, enabled, actor) {
  await db.query('UPDATE mcp_gateway SET enabled = $1', [enabled]);
  await audit(db, { actor, action: enabled ? 'switch-on' : 'switch-off', recordType: 'mcp_gateway', recordId: '1' });
}

export const listKeys = async (db) => (await db.query(`SELECT ${PUBLIC} FROM mcp_keys ORDER BY created_at DESC`)).rows;

const readAreas = (body) => {
  const areas = [...new Set(Array.isArray(body.areas) ? body.areas : [])];
  if (!areas.length || areas.some((a) => !AREA_IDS.includes(a))) throw badRequest('Choose what this agent can read.');
  return areas;
};
const readEdits = (body, areas) => {
  const edits = [...new Set(Array.isArray(body.edits) ? body.edits : [])];
  if (edits.some((t) => !RIGHTS.some((e) => e.id === t && areas.includes(e.area)))) throw badRequest('An agent can only change what it can read.');
  return edits;
};
async function readEntities(db, body) {
  const entities = [...new Set(Array.isArray(body.entity_ids) ? body.entity_ids : [])];
  const known = (await db.query('SELECT id FROM entities WHERE id = ANY($1)', [entities.map(String)])).rows.length;
  if (!entities.length || known !== entities.length) throw badRequest('Choose at least one owner to share.');
  return entities;
}

/** Changes what a working key can read and change. Leaving edits out makes it read-only. The key itself, its name and when it runs out stay the same. */
export async function changeKey(db, id, body, actor) {
  const areas = readAreas(body);
  const edits = readEdits(body, areas);
  const entities = await readEntities(db, body);
  const before = (await db.query(`SELECT ${PUBLIC} FROM mcp_keys WHERE id = $1 AND revoked_at IS NULL AND expires_at > now()`, [id])).rows[0];
  if (!before) throw notFound('That key was not found, or no longer works.');
  const row = (await db.query(`UPDATE mcp_keys SET areas = $2, entity_ids = $3, edits = $4 WHERE id = $1 AND revoked_at IS NULL RETURNING ${PUBLIC}`, [id, areas, entities, edits])).rows[0];
  if (!row) throw notFound('That key was not found, or no longer works.');
  await audit(db, { actor, action: 'update', recordType: 'mcp_keys', recordId: id, before: { areas: before.areas, edits: before.edits, entity_ids: before.entity_ids }, after: { name: row.name, areas, edits, entity_ids: entities } });
  return row;
}

/** The key itself is in this reply and nowhere else. */
export async function createKey(db, body, user) {
  const name = String(body.name ?? '').trim();
  if (!name || name.length > 60) throw badRequest('Give the key a name of up to 60 characters.');
  const areas = readAreas(body);
  const edits = readEdits(body, areas);
  const entities = await readEntities(db, body);
  const days = Number(body.days);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) throw badRequest(`Choose between 1 and ${MAX_DAYS} days.`);
  const key = `nmcp_${randomBytes(32).toString('base64url')}`;
  const id = newId();
  const row = (await db.query(`INSERT INTO mcp_keys (id, name, key_hash, hint, areas, entity_ids, created_by, edits, expires_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(days => $9)) RETURNING ${PUBLIC}`,
  [id, name, hash(key), key.slice(-4), areas, entities, user.id, edits, days])).rows[0];
  await audit(db, { actor: user.email, action: 'create', recordType: 'mcp_keys', recordId: id, after: { name, areas, edits, entity_ids: entities, expires_at: row.expires_at } });
  return { ...row, key };
}

export async function revokeKey(db, id, actor) {
  const row = (await db.query(`UPDATE mcp_keys SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1 RETURNING ${PUBLIC}`, [id])).rows[0];
  if (!row) throw notFound('That key was not found.');
  await audit(db, { actor, action: 'revoke', recordType: 'mcp_keys', recordId: id, after: { name: row.name } });
  return row;
}

/**
 * The live key for a header, or null. Checked on every request, so switching off or revoking works at once.
 * A key also stops when the owner who made it is disabled or is no longer an owner.
 */
export async function keyFromHeader(db, header) {
  const key = /^Bearer (\S+)$/i.exec(String(header || ''))?.[1];
  if (!key || !FORMAT.test(key)) return null;
  return (await db.query(`SELECT k.id, k.name, k.areas, k.edits, k.entity_ids FROM mcp_keys k
    JOIN users u ON u.id = k.created_by AND NOT u.disabled AND u.role = 'owner'
    JOIN mcp_gateway g ON g.enabled
    WHERE k.key_hash = $1 AND k.revoked_at IS NULL AND k.expires_at > now()`, [hash(key)])).rows[0] || null;
}

export const noteUse = (db, id) => db.query('UPDATE mcp_keys SET last_used_at = now(), uses = uses + 1 WHERE id = $1', [id]);
