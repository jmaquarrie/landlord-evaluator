// Who can see and change what.
//
// An `access` object travels with every request:
//   { actor, isOwner, userId?, read: Set<entityId>, write: Set<entityId> }
// Owners (and the automation token) see everything. Members see only the entities they were
// given, read or write. Each resource declares how its rows map to an entity (`scope` in
// resources.js):
//   { col: 'entity_id' }                     the row names its entity
//   { self: true }                           the row is an entity
//   { via: 'projects', col: 'project_id' }   the entity is on a parent row
//   'shared'       contacts and links: everyone reads; anyone with write access to something writes
//   'shared-read'  people: everyone reads; only owners write
//   'config'       settings: everyone reads; only owners write
//   'owner'        only owners
import { HttpError } from './errors.js';

export const FULL_ACCESS = Object.freeze({ actor: 'owner', isOwner: true, read: new Set(), write: new Set() });

export const forbidden = (msg = 'You do not have access to this') => new HttpError(403, msg);

export function requireOwner(access) {
  if (!access?.isOwner) throw forbidden('Only an owner can do this');
}

/** SQL condition limiting a list to rows this person may read, or null for no limit. */
export function scopeCondition(r, access, addParam) {
  if (!access || access.isOwner) return null;
  const scope = r.scope || 'owner';
  if (['shared', 'shared-read', 'config'].includes(scope)) return null;
  if (scope === 'owner') return 'false';
  const ids = addParam([...access.read]);
  if (scope === 'linked') return `((record_type='entity' AND record_id=ANY(${ids})) OR
    (record_type='property' AND record_id IN (SELECT id FROM properties WHERE entity_id=ANY(${ids}))) OR
    (record_type='project' AND record_id IN (SELECT id FROM projects WHERE entity_id=ANY(${ids}))) OR
    (record_type='task' AND record_id IN (SELECT t.id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE p.entity_id=ANY(${ids}))))`;
  if (scope.self) return `id = ANY(${ids})`;
  if (scope.via) return `${scope.col} IN (SELECT id FROM ${scope.via} WHERE entity_id = ANY(${ids}))`;
  return `${scope.col} = ANY(${ids})`;
}

/** The entity a row belongs to, following a parent if needed. */
export async function entityOfRow(db, r, row) {
  const scope = r.scope;
  if (scope === 'linked') {
    if (row.record_type === 'entity') return row.record_id;
    if (row.record_type === 'task')
      return (await db.query('SELECT p.entity_id FROM tasks t JOIN projects p ON p.id=t.project_id WHERE t.id=$1', [row.record_id])).rows[0]?.entity_id ?? null;
    if (!['project','property'].includes(row.record_type)) return null;
    const table = row.record_type === 'project' ? 'projects' : 'properties';
    return (await db.query(`SELECT entity_id FROM ${table} WHERE id=$1`, [row.record_id])).rows[0]?.entity_id ?? null;
  }
  if (!scope || typeof scope === 'string') return null;
  if (scope.self) return row.id ?? null;
  if (scope.via) {
    if (!row[scope.col]) return null;
    const { rows } = await db.query(`SELECT entity_id FROM ${scope.via} WHERE id = $1`, [row[scope.col]]);
    return rows[0]?.entity_id ?? null;
  }
  return row[scope.col] ?? null;
}

/** Throws 403 unless `access` may read or write `row`. */
export async function assertCan(db, r, access, row, mode) {
  if (!access || access.isOwner) return;
  const scope = r.scope || 'owner';
  if (scope === 'owner') throw forbidden();
  if (mode === 'read' && ['shared', 'shared-read', 'config'].includes(scope)) return;
  if (scope === 'shared') {
    if (access.write.size > 0) return;
    throw forbidden('Read-only access');
  }
  if (scope === 'shared-read' || scope === 'config') throw forbidden('Only an owner can change this');
  const entity = await entityOfRow(db, r, row);
  const allowed = mode === 'write' ? access.write : access.read;
  if (!entity || !allowed.has(entity)) throw forbidden();
}
