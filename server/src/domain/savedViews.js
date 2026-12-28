// Server-synced saved list views across contacts, properties, deals, and tasks.
import { randomUUID } from 'node:crypto';
import { forbidden } from './access.js';
import { audit } from './audit.js';
import { badRequest, notFound } from './errors.js';

export const VALID_SCOPES = new Set(['contacts', 'properties', 'deals', 'tasks']);

const trueOwner = (access) => Boolean(access?.isOwner && !access?.manager);

function checkScope(scope) {
  const s = String(scope || '').trim();
  if (!VALID_SCOPES.has(s)) throw badRequest('Scope must be contacts, properties, deals, or tasks');
  return s;
}

function checkName(name) {
  const n = String(name || '').trim();
  if (!n) throw badRequest('View name is required');
  if (n.length > 80) throw badRequest('View name must be 80 characters or fewer');
  return n;
}

function checkConfig(config) {
  if (config == null) return {};
  if (typeof config !== 'object' || Array.isArray(config)) throw badRequest('View config must be an object');
  return config;
}

export async function listSavedViews(db, { scope, access } = {}) {
  const userId = access?.userId || null;
  const params = [];
  const where = [];
  if (scope) {
    params.push(checkScope(scope));
    where.push(`scope = $${params.length}`);
  }
  if (userId) {
    params.push(userId);
    where.push(`(is_shared = true OR user_id = $${params.length})`);
  } else {
    where.push('(is_shared = true OR user_id IS NULL)');
  }
  const res = await db.query(
    `SELECT id, user_id, scope, name, config, is_shared, position, created_at, updated_at
     FROM saved_views
     WHERE ${where.join(' AND ')}
     ORDER BY position ASC, lower(name) ASC`,
    params,
  );
  return res.rows;
}

export async function upsertSavedView(db, input = {}, { access, actor } = {}) {
  const scope = checkScope(input.scope);
  const name = checkName(input.name);
  const config = checkConfig(input.config);
  const wantsShared = Boolean(input.is_shared);
  if (wantsShared && !trueOwner(access)) {
    throw forbidden('Only an owner can share a view');
  }
  const position = Number.isFinite(Number(input.position)) ? Math.round(Number(input.position)) : 0;
  const userId = access?.userId || null;

  const existingRes = await db.query(
    `SELECT * FROM saved_views
     WHERE COALESCE(user_id, '') = $1 AND scope = $2 AND lower(name) = lower($3)
     LIMIT 1`,
    [userId || '', scope, name],
  );
  const existing = existingRes.rows[0] || null;

  if (existing) {
    const upd = await db.query(
      `UPDATE saved_views
       SET name = $1, config = $2::jsonb, is_shared = $3, position = $4, updated_at = now()
       WHERE id = $5
       RETURNING id, user_id, scope, name, config, is_shared, position, created_at, updated_at`,
      [name, JSON.stringify(config), wantsShared, position, existing.id],
    );
    const row = upd.rows[0];
    await audit(db, { actor: actor || 'system', action: 'update', recordType: 'saved_view', recordId: row.id, before: existing, after: row });
    return row;
  }

  const id = randomUUID();
  const ins = await db.query(
    `INSERT INTO saved_views (id, user_id, scope, name, config, is_shared, position)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
     RETURNING id, user_id, scope, name, config, is_shared, position, created_at, updated_at`,
    [id, userId, scope, name, JSON.stringify(config), wantsShared, position],
  );
  const row = ins.rows[0];
  await audit(db, { actor: actor || 'system', action: 'create', recordType: 'saved_view', recordId: row.id, after: row });
  return row;
}

export async function deleteSavedView(db, id, { access, actor } = {}) {
  const res = await db.query('SELECT * FROM saved_views WHERE id = $1', [id]);
  const existing = res.rows[0];
  if (!existing) throw notFound('Saved view not found');
  const userId = access?.userId || null;
  const allowed = trueOwner(access) || (existing.user_id && existing.user_id === userId) || (!existing.user_id && !userId);
  if (!allowed) throw forbidden('You cannot delete another user’s saved view');
  await db.query('DELETE FROM saved_views WHERE id = $1', [id]);
  await audit(db, { actor: actor || 'system', action: 'delete', recordType: 'saved_view', recordId: id, before: existing });
  return { deleted: true, id };
}
