import { generalId, isGeneral } from '../../../src/lib/generalProject.js';
import { enterFirstStage, recordDealEdit } from './dealStage.js';
import { rememberRemoved } from './removedImports.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { recordRepair } from './floorPlan.js';
import { checkTaskLinks, checkTaskDeletion } from './taskLinks.js';
// Generic create/read/update/delete for the resources in resources.js.
import { setting } from './settings.js';
import { RESOURCES } from './resources.js';
import { validateCustom } from './customFields.js';
import { audit } from './audit.js';
import { publishEvent } from './events.js';
import { checkOwnerChange, ownerForNew } from './recordOwners.js';
import { agentContact } from './agencies.js';
import { badRequest, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { ENROL_RECORD_BY_PATH } from '../../../src/lib/recipeEnrolment.js';
import { can } from './areaRules.js';
import { FULL_ACCESS, assertCan, forbidden, requireOwner, scopeCondition } from './access.js';

/** Columns that hold a letting agent, which people choose by company. */
const AGENT_COLUMN = { properties: 'letting_agent_id', tenancies: 'agent_contact_id' };

const IDENT = /^[a-z_][a-z0-9_]*$/;

export function resource(path) {
  const r = Object.hasOwn(RESOURCES, path) ? RESOURCES[path] : null;
  if (!r) throw notFound(`Unknown record type: ${path}`);
  return r;
}

async function fieldDefs(db, recordType) {
  return (await db.query('SELECT * FROM field_definitions WHERE record_type = $1', [recordType])).rows;
}

function toParam(r, col, value) {
  if (value === undefined) return undefined;
  if (r.json?.includes(col)) return value === null ? null : JSON.stringify(value);
  return value;
}

/** Entity that owns `propertyId` on `date`, from property_ownership. */
export async function ownerOn(db, propertyId, date) {
  const { rows } = await db.query(
    `SELECT entity_id FROM property_ownership
      WHERE property_id = $1 AND owned_from <= $2 AND (owned_to IS NULL OR owned_to >= $2)
      ORDER BY owned_from DESC LIMIT 1`,
    [propertyId, date],
  );
  return rows[0]?.entity_id ?? null;
}

// A row that names a property must sit in the entity that owned it at the time.
// If entity_id is missing it is filled in from ownership; if it disagrees, the write is refused.
async function checkOwnership(db, r, row) {
  if (r.ownedBy !== 'entity' || !row.property_id) return row;
  const date = (r.ownershipDate && row[r.ownershipDate]) || today();
  const owner = await ownerOn(db, row.property_id, date);
  if (!owner) throw badRequest(`Property ${row.property_id} has no owner on ${date}`);
  if (!row.entity_id) return { ...row, entity_id: owner };
  if (row.entity_id !== owner) {
    throw badRequest(`Property ${row.property_id} belonged to entity ${owner} on ${date}, not ${row.entity_id}`);
  }
  return row;
}

function pick(r, body) {
  const out = {};
  for (const col of r.columns) if (body[col] !== undefined) out[col] = body[col];
  const unknown = Object.keys(body).filter((k) => !r.columns.includes(k) && !['id', 'created_at', 'updated_at'].includes(k));
  if (unknown.length) throw badRequest(`Unknown fields: ${unknown.join(', ')}`);
  return out;
}

export async function getRecord(db, path, id, { access = FULL_ACCESS, internal = false } = {}) {
  const r = resource(path);
  const { rows } = await db.query(`SELECT * FROM ${r.table} WHERE id = $1`, [id]);
  if (!rows[0]) throw notFound(`${path} ${id} not found`);
  await assertCan(db, r, access, rows[0], 'read');
  return internal ? rows[0] : hidePrivate(r, access, rows[0]);
}

// Columns only owners may see (e.g. a person's income), blanked for members.
function hidePrivate(r, access, row) {
  if (access.isOwner) return row;
  if (r.table === 'projects') {
    const data = { ...row.data };
    delete data.baseline;
    delete data.emailId;
    return { ...row, deal_id: null, data };
  }
  if (!r.ownerOnlyColumns) return row;
  const out = { ...row };
  for (const c of r.ownerOnlyColumns) delete out[c];
  return out;
}

const SUMMARY_COLUMNS = {
  'entity-shares': ['id', 'entity_id', 'person_id', 'effective_from', 'effective_to', 'share'],
  contacts: ['id', 'important', 'name', 'kind', 'company', 'company_id', 'email', 'phone', 'trades', 'tags', 'core_team', 'do_not_call', 'preferred_channel', 'owner_user_id'],
  companies: ['id', 'name', 'kind', 'website', 'email', 'phone', 'tags', 'owner_user_id'],
  properties: ['id', 'entity_id', 'name', 'address', 'postcode', 'status', 'strategy', 'beds', 'letting_agent_id', 'photo_id', 'owner_user_id'],
  projects: ['id', 'entity_id', 'property_id', 'deal_id', 'name', 'stage', 'owner_user_id'],
  tenancies: ['id', 'property_id', 'tenants', 'status', 'start_on', 'fixed_term_end', 'ended_on', 'rent', 'rent_frequency', 'rent_due_day', 'agent_contact_id'],
  deals: ['id', 'entity_id', 'property_id', 'stage', 'owner_user_id'],
  entities: ['id', 'name', 'kind', 'color', 'archived_at'],
};

export function parseWhole(raw, { fallback, min = 0, max, name = 'value' }) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) {
    throw badRequest(`Invalid ${name}: expected a whole number of at least ${min}`);
  }
  return max !== undefined ? Math.min(n, max) : n;
}

/**
 * List with filters. Query: any column = value (array columns match if they contain it),
 * q= text search, sort=column, dir=asc|desc, limit, offset, custom.<key>=value, fields=summary.
 */
export async function listRecords(db, path, query = {}, { access = FULL_ACCESS } = {}) {
  const r = resource(path);
  const where = [];
  const params = [];
  const add = (v) => {
    params.push(v);
    return `$${params.length}`;
  };
  const hidden = access.isOwner ? [] : r.ownerOnlyColumns || [];
  const allCols = new Set([...r.columns, 'id', 'created_at'].filter((c) => !hidden.includes(c)));
  for (const [k, raw] of Object.entries(query)) {
    if (['q', 'sort', 'dir', 'limit', 'offset', 'archived', 'fields'].includes(k)) continue;
    if (path === 'contacts' && k === 'works_on') continue;
    if (path === 'entity-shares' && k === 'active_on') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw badRequest('Choose an ownership date.');
      const at = add(raw);
      where.push(`effective_from <= ${at} AND (effective_to IS NULL OR effective_to >= ${at})`);
      continue;
    }
    if (k.startsWith('custom.')) {
      const key = k.slice(7);
      if (!IDENT.test(key)) throw badRequest(`Bad custom field: ${key}`);
      where.push(`custom->>'${key}' = ${add(String(raw))}`);
      continue;
    }
    if (!allCols.has(k)) throw badRequest(`Can't filter on ${k}`);
    if (r.arrays?.includes(k)) where.push(`${add(raw)} = ANY(${k})`);
    else if (raw === 'null') where.push(`${k} IS NULL`);
    else if (raw === 'true' || raw === 'false') where.push(`${k} = ${add(raw === 'true')}`);
    else where.push(`${k} = ${add(raw)}`);
  }
  const scoped = scopeCondition(r, access, add);
  if (scoped) where.push(scoped);
  if (path === 'tasks') where.push('project_id IN (SELECT id FROM projects WHERE deleted_at IS NULL)');
  // Archived (soft-deleted) rows only show when asked for with archived=true.
  if (r.softDelete) where.push(query.archived === 'true' ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL');
  if (query.q && r.search?.length) {
    const escaped = String(query.q).replace(/[\\%_]/g, '\\$&');
    const p = add(`%${escaped}%`);
    where.push(`(${r.search.map((c) => `${c} ILIKE ${p} ESCAPE '\\'`).join(' OR ')})`);
  }
  let order = 'created_at DESC';
  if (query.sort) {
    const dir = query.dir === 'desc' ? 'DESC' : 'ASC';
    if (allCols.has(query.sort)) order = `${query.sort} ${dir}`;
    else if (query.sort.startsWith('custom.') && IDENT.test(query.sort.slice(7))) order = `custom->>'${query.sort.slice(7)}' ${dir}`;
    else throw badRequest(`Can't sort on ${query.sort}`);
  }
  const limit = parseWhole(query.limit, { fallback: 500, min: 1, max: 5000, name: 'limit' });
  const offset = parseWhole(query.offset, { fallback: 0, min: 0, name: 'offset' });
  const selectCols = query.fields === 'summary' && SUMMARY_COLUMNS[path]
    ? SUMMARY_COLUMNS[path].filter((c) => !hidden.includes(c)).join(', ')
    : '*';
  const sql = `SELECT ${selectCols} FROM ${r.table} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
               ORDER BY ${order}, id LIMIT ${limit} OFFSET ${offset}`;
  const listed = (await db.query(sql, params)).rows;
  if (path==='contacts' && query.works_on==='true' && listed.length && can(access,'properties')) {
    const args=[listed.map(c=>c.id)];
    const scope=scopeCondition(RESOURCES.properties,access,value=>'$'+args.push(value));
    const linked=await db.query(`SELECT l.contact_id, string_agg(DISTINCT p.name, ', ' ORDER BY p.name) AS works_on
      FROM record_links l JOIN (SELECT id,name FROM properties WHERE ${scope || 'true'}) p ON p.id=l.record_id
      WHERE l.record_type='property' AND l.contact_id=ANY($1) GROUP BY l.contact_id`,args);
    const names=new Map(linked.rows.map(row=>[row.contact_id,row.works_on]));
    for(const row of listed) row.works_on=names.get(row.id)||'';
  }
  return listed.map((row) => hidePrivate(r, access, row));
}

// A person with some owners' records can't tie one to a property, or a deal, that isn't theirs to change.
async function checkLinks(db, path, row, access) {
  if (access.isOwner) return;
  // Who owned what, and when, decides whose records are whose. It changes through a transfer.
  if (path === 'property-ownership') requireOwner(access);
  if (path !== 'contact-activities') return;
  if (row.deal_id) requireOwner(access);
  if (row.property_id)
    await assertCan(db, RESOURCES.properties, access, (await db.query('SELECT * FROM properties WHERE id = $1', [row.property_id])).rows[0] || {}, 'write');
}

async function checkProjectLine(db, row, access) {
  if (!row.project_id) return;
  const project = await getRecord(db, 'projects', row.project_id, { access });
  if (project.entity_id !== row.entity_id || (project.property_id && project.property_id !== row.property_id))
    throw badRequest('The project and transaction must belong to the same buyer and property.');
}

async function defaultTaskProject(db, body, access) {
  if (body.parent_id) {
    const parent = await getRecord(db, 'tasks', body.parent_id, { access });
    return parent.project_id;
  }
  const requested=body.entity_id || (isGeneral(body.project_id) ? body.project_id.slice('nectaros-general-'.length) : null);
  const entity = requested || (access.isOwner
    ? (await db.query('SELECT id FROM entities WHERE archived_at IS NULL ORDER BY created_at,id LIMIT 1')).rows[0]?.id
    : [...access.write][0]);
  const entityId = entity==='household' ? null : entity || null;
  const id = generalId(entityId);
  await assertCan(db,resource('projects'),access,{entity_id:entityId},'write');
  if(entityId && !(await db.query('SELECT id FROM entities WHERE id=$1 AND archived_at IS NULL',[entityId])).rows.length)
    throw badRequest('Choose an active owner for this task.');
  const created=(await db.query(
    "INSERT INTO projects (id,entity_id,name,stage) VALUES ($1,$2,'General','Tasks') ON CONFLICT (id) DO NOTHING RETURNING *",
    [id,entityId])).rows[0];
  if(created)await audit(db,{actor:access.actor,action:'create',recordType:'projects',recordId:id,after:created});
  return id;
}

export async function createRecord(db, path, body, { access = FULL_ACCESS, purchase = false, planLocation = null } = {}) {
  const { actor } = access;
  const r = resource(path);
  let row = pick(r, path==='tasks' && body?.entity_id !== undefined ? Object.fromEntries(Object.entries(body).filter(([k])=>k!=='entity_id')) : body);
  if(path==='projects' && isGeneral(body.id)) throw badRequest('Reserved project ID.');
  if(path==='tasks' && row.name && (!row.project_id || isGeneral(row.project_id)))
    row.project_id=await defaultTaskProject(db,body,access);
  if(path==='project-budget' && isGeneral(row.project_id)) throw badRequest('General has no budget.');
  if (path === 'projects') {
    if (row.deal_id) requireOwner(access);
    if (row.data?.baseline && !purchase) throw badRequest('Use the purchase form to save an appraisal.');
  }
  if (path === 'properties' && row.photo_id) throw badRequest('Upload the photo after creating the property.');
  if (path === 'ledger' && row.source === 'freeagent') throw badRequest('Sync this transaction from FreeAgent.');
  for (const col of r.required || []) {
    if (row[col] === undefined || row[col] === null || row[col] === '') throw badRequest(`${col} is required`);
  }
  const invalid = r.validate?.(row);
  if (invalid) throw badRequest(invalid);
  if (r.custom) row.custom = validateCustom(row.custom || {}, await fieldDefs(db, r.custom), { creating: true });
  if (r.beforeWrite) row = await r.beforeWrite(db, row);
  row = await checkOwnership(db, r, row);
  if (r.columns.includes('owner_user_id')) row.owner_user_id = await ownerForNew(db, access, row.owner_user_id);
  if (row.owner_user_id === undefined) delete row.owner_user_id;
  await checkLinks(db, path, row, access);
  if (path === 'ledger') await checkProjectLine(db, row, access);
  if (path === 'tasks' && planLocation) row.plan_location = planLocation;
  const id = body.id || newId();
  await assertCan(db, r, access, { ...row, id }, 'write');
  if (path === 'tasks') await checkTaskLinks(db, {...row,id});
  if (row[AGENT_COLUMN[path]]) row[AGENT_COLUMN[path]] = await agentContact(db, row[AGENT_COLUMN[path]], access);
  const cols = ['id', ...Object.keys(row)];
  const vals = [id, ...Object.keys(row).map((c) => toParam(r, c, row[c]))];
  const { rows } = await db.query(
    `INSERT INTO ${r.table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    vals,
  );
  const created = rows[0];
  // A new property starts its ownership history in its entity.
  if (path === 'properties') {
    await db.query(
      'INSERT INTO property_ownership (id, property_id, entity_id, owned_from) VALUES ($1, $2, $3, $4)',
      [newId(), created.id, created.entity_id, created.acquired_on || '1900-01-01'],
    );
  }
  await audit(db, { actor, action: 'create', recordType: path, recordId: created.id, after: created });
  if (path === 'deals') await enterFirstStage(db,created,access.recipeId);
  const createdType = ENROL_RECORD_BY_PATH[path]?.key;
  if (createdType) {
    const propertyId = createdType === 'property' ? created.id : (created.property_id || null);
    import('./recipes/engine.js').then(({ emitRecipeEvent }) => emitRecipeEvent(db, 'record.created', {
      recordType: createdType,
      recordId: created.id,
      propertyId,
      record: created,
      sourceRecipeId: access.recipeId || null,
      title: created.name || created.title || created.address || created.data?.address || created.id,
    }, { dedupeKey: `record.created:${path}:${created.id}` })).catch(() => {});
  }
  return hidePrivate(r, access, created);
}

export async function updateRecord(db, path, id, body, { access = FULL_ACCESS, allocation = false, purchase = false } = {}) {
  const { actor } = access;
  const r = resource(path);
  // Serialise completion so two screens cannot log the same transition twice.
  if (path === 'tasks' && body?.done_at) await db.query('SELECT id FROM tasks WHERE id=$1 FOR UPDATE',[id]);
  const before = await getRecord(db, path, id, { access, internal: true });
  await assertCan(db, r, access, before, 'write');
  if(path==='contacts' && before.deleted_at) throw badRequest('Restore the contact before editing.');
  let patch = await checkOwnerChange(db, access, before, pick(r, body));
  if(path==='project-budget' && isGeneral(patch.project_id||before.project_id)) throw badRequest('General has no budget.');
  if(path==='projects' && isGeneral(id) && (patch.entity_id!==undefined || patch.property_id || patch.name && patch.name!=='General'))
    throw badRequest('General stays with its owner.');
  await checkLinks(db, path, patch, access);
  if (path === 'contacts' && access.automation && before.do_not_call && patch.do_not_call === false) throw forbidden('Only a person can allow calls to someone marked do not call.');
  if (path === 'projects') {
    if (patch.deal_id !== undefined || (before.deal_id && (patch.entity_id !== undefined || patch.property_id !== undefined)))
      requireOwner(access);
    if (before.data?.baseline && ['deal_id','entity_id','property_id'].some((k) =>
        patch[k] !== undefined && before[k] !== patch[k] && (k !== 'property_id' || before.property_id || !purchase)))
      throw badRequest('The project belongs to the buyer and deal in its original appraisal.');
    if (patch.data !== undefined) {
      if (patch.data?.baseline && !before.data?.baseline) throw badRequest('Use the purchase form to save an appraisal.');
      patch.data = { ...patch.data };
      if (before.data?.baseline) patch.data.baseline = before.data.baseline;
      if (!access.isOwner && before.data?.emailId) patch.data.emailId = before.data.emailId;
    }
  }
  if (path === 'ledger' && (before.source === 'freeagent' || patch.source === 'freeagent')
      && !(allocation && access.isOwner && Object.keys(patch).every((k) => k === 'project_id')))
    throw badRequest('Only project allocation can change here. Edit the source in FreeAgent.');
  if (path === 'properties' && patch.entity_id && patch.entity_id !== before.entity_id) {
    throw badRequest('Move a property between entities with POST /api/properties/:id/transfer, so history is kept');
  }
  const invalid = r.validate?.(patch);
  if (invalid) throw badRequest(invalid);
  if (r.custom && patch.custom) {
    // custom is merged, so a table column edit only sends the one field it changed.
    patch.custom = validateCustom({ ...before.custom, ...patch.custom }, await fieldDefs(db, r.custom));
  }
  if (r.ownedBy === 'entity' && (patch.property_id !== undefined || patch.entity_id !== undefined || (r.ownershipDate && patch[r.ownershipDate]))) {
    const merged = await checkOwnership(db, r, { ...before, ...patch });
    patch.entity_id = merged.entity_id;
  }
  if (path === 'projects' && ['property_id', 'entity_id'].some(k => k in patch && patch[k] !== before[k])) {
    await db.query('SELECT id FROM projects WHERE id=$1 FOR UPDATE', [id]);
    const { rows } = await db.query('SELECT plan_location FROM tasks WHERE project_id=$1 AND plan_location IS NOT NULL', [id]);
    if (rows.some(t => patch.entity_id !== before.entity_id ||
        (patch.property_id && patch.property_id !== t.plan_location.propertyId))) {
      throw badRequest('Keep this project with the owner and property of its floor plan tasks.');
    }
  }
  if (path === 'ledger') await checkProjectLine(db, { ...before, ...patch }, access);
  if (path === 'properties' && patch.photo_id) {
    const { rows } = await db.query("SELECT 1 FROM attachments WHERE id=$1 AND record_type='property' AND record_id=$2", [patch.photo_id, id]);
    if (!rows.length) throw badRequest('Choose a photo uploaded to this property.');
  }
  if (r.beforeWrite) patch = await r.beforeWrite(db, patch, before);
  await assertCan(db, r, access, { ...before, ...patch }, 'write');
  if (path === 'tasks' && before.plan_location && before.done_at && patch.done_at === null) patch.fix_notes = null;
  if (path === 'tasks' && before.plan_location && patch.done_at && !before.done_at) {
    const project=await getRecord(db,'projects',before.project_id,{access});
    const date=new Date(patch.done_at);
    if(!Number.isFinite(+date) || calendarDay(date)>calendarDay(Date.now()) ||
        await ownerOn(db,before.plan_location.propertyId,calendarDay(date))!==project.entity_id)
      throw badRequest('Choose a date fixed within the property ownership period, up to today.');
  }
  if (path === 'tasks') await checkTaskLinks(db, {...before,...patch}, before);
  if (patch[AGENT_COLUMN[path]]) patch[AGENT_COLUMN[path]] = await agentContact(db, patch[AGENT_COLUMN[path]], access);
  const cols = Object.keys(patch);
  if (!cols.length) return hidePrivate(r, access, before);
  const sets = cols.map((c, i) => `${c} = $${i + 2}`);
  if (!r.noUpdatedAt) sets.push('updated_at = now()');
  const { rows } = await db.query(
    `UPDATE ${r.table} SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    [id, ...cols.map((c) => toParam(r, c, patch[c]))],
  );
  if (path === 'tasks' && rows[0].plan_location && !before.done_at && rows[0].done_at)
    await recordRepair(db,rows[0],actor);
  const updated = rows[0];
  if (path === 'deals') await recordDealEdit(db, actor, before, updated, { sourceRecipeId: access.recipeId || null });
  else await audit(db, { actor, action: 'update', recordType: path, recordId: id, before, after: updated });
  publishEvent('record', { resource: path, id, action: 'update' }, { ownerOnly: false });
  const updatedAt = updated.updated_at ? new Date(updated.updated_at).toISOString() : new Date().toISOString();
  const updatedType = ENROL_RECORD_BY_PATH[path]?.key;
  if (updatedType) {
    const updatedPropId = updatedType === 'property' ? updated.id : (updated.property_id || null);
    const updatedTitle = updated.name || updated.title || updated.address || updated.data?.address || id;
    import('./recipes/engine.js').then(({ emitRecipeEvent }) => emitRecipeEvent(db, 'record.updated', {
      recordType: updatedType,
      recordId: id,
      propertyId: updatedPropId,
      record: updated,
      before,
      changedFields: cols,
      sourceRecipeId: access.recipeId || null,
      title: updatedTitle,
    }, { dedupeKey: `record.updated:${path}:${id}:${updatedAt}` })).catch(() => {});
  }
  return hidePrivate(r, access, updated);
}

export async function deleteRecord(db, path, id, { access = FULL_ACCESS, permanent = false, keep = false } = {}) {
  const { actor } = access;
  const r = resource(path);
  const before = await getRecord(db, path, id, { access });
  if(path==='projects' && isGeneral(id))throw badRequest('General is reserved for tasks without a project.');
  await assertCan(db, r, access, before, 'write');
  if (path === 'property-ownership') requireOwner(access);
  if (path === 'ledger' && before.source === 'freeagent') throw badRequest('Edit the source in FreeAgent.');
  if (path === 'projects' && !access.isOwner) {
    const linked = (await db.query('SELECT deal_id FROM projects WHERE id=$1', [id])).rows[0];
    if (linked?.deal_id) requireOwner(access);
  }
  // Soft-delete types (contacts) go to the archive first; only an archived row can be deleted for good.
  if (r.softDelete && !permanent) {
    if (before.deleted_at) return before;
    const { rows } = await db.query(`UPDATE ${r.table} SET deleted_at = now()${path==='contacts'?', keep_archived = $2':''} WHERE id = $1 RETURNING *`, path==='contacts'?[id,keep]:[id]);
    await audit(db, { actor, action: 'archive', recordType: path, recordId: id, before, after: rows[0] });
    publishEvent('record', { resource: path, id, action: 'archive' }, { ownerOnly: false });
    return rows[0];
  }
  if (r.softDelete && !before.deleted_at) throw badRequest('Archive it first; archived records can then be deleted for good');
  if (path === 'projects') {
    requireOwner(access);
    const removed = await db.query('DELETE FROM tasks WHERE project_id=$1 RETURNING *', [id]);
    for (const task of removed.rows) await audit(db, {actor, action:'delete',recordType:'tasks',recordId:task.id,before:task});
    await db.query("DELETE FROM record_links WHERE record_type='task' AND record_id = ANY($1)", [removed.rows.map((t) => t.id)]);
  }
  if (path === 'tasks') {
    await checkTaskDeletion(db, before);
    await db.query("DELETE FROM record_links WHERE record_type='task' AND record_id = $1", [id]);
  }
  if (path === 'contacts') await unlinkContact(db, id);
  // An event from another calendar would come back at its next import.
  if (path === 'viewings' && before.external_event_id && /^(ical|google):/.test(before.source || '')) await rememberRemoved(db, 'event', `${before.source}:${before.external_event_id}`);
  if (path === 'properties') await db.query('DELETE FROM property_ownership WHERE property_id = $1', [id]);
  await db.query(`DELETE FROM ${r.table} WHERE id = $1`, [id]);
  await audit(db, { actor, action: 'delete', recordType: path, recordId: id, before });
  publishEvent('record', { resource: path, id, action: 'delete' }, { ownerOnly: false });
  return before;
}

/** Brings an archived (soft-deleted) record back. */
export async function restoreRecord(db, path, id, { access = FULL_ACCESS } = {}) {
  const r = resource(path);
  if (!r.softDelete) throw badRequest(`${path} can't be archived`);
  const before = await getRecord(db, path, id, { access });
  if(path==='projects' && isGeneral(id))throw badRequest('General is reserved for tasks without a project.');
  await assertCan(db, r, access, before, 'write');
  const { rows } = await db.query(`UPDATE ${r.table} SET deleted_at = NULL${path==='contacts'?', keep_archived = false':''} WHERE id = $1 RETURNING *`, [id]);
  await audit(db, { actor: access.actor, action: 'restore', recordType: path, recordId: id, before, after: rows[0] });
  publishEvent('record', { resource: path, id, action: 'restore' }, { ownerOnly: false });
  return rows[0];
}

// Links that would block deleting a contact for good (the rest are ON DELETE SET NULL/CASCADE).
async function unlinkContact(db, id) {
  await db.query('DELETE FROM record_links WHERE contact_id = $1', [id]);
  await db.query('UPDATE tasks SET owner_contact_id = NULL WHERE owner_contact_id = $1', [id]);
  await db.query('UPDATE properties SET letting_agent_id = NULL WHERE letting_agent_id = $1', [id]);
}

/** Deletes for good contacts archived longer than Settings > archive.contactDays (default 90). */
export async function purgeArchived(db, { now = new Date() } = {}) {
  const days = Number((await setting(db, 'archive'))?.contactDays ?? 90);
  const cutoff = new Date(now.getTime() - Math.max(1, days) * 86400000).toISOString();
  const old = (await db.query('SELECT * FROM contacts WHERE NOT keep_archived AND deleted_at IS NOT NULL AND deleted_at < $1', [cutoff])).rows;
  for (const c of old) {
    await unlinkContact(db, c.id);
    await db.query('DELETE FROM contacts WHERE id = $1', [c.id]);
    await audit(db, { actor: 'system', action: 'purge', recordType: 'contacts', recordId: c.id, before: c });
  }
  return { purged: old.length, days };
}

/** Moves a property to another entity from `date` (e.g. incorporation), keeping history. */
export async function transferProperty(db, propertyId, { entity_id, date }, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const { actor } = access;
  if (!entity_id || !date) throw badRequest('entity_id and date are required');
  const before = await getRecord(db, 'properties', propertyId);
  const dayBefore = new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
  await db.query(
    'UPDATE property_ownership SET owned_to = $2 WHERE property_id = $1 AND owned_to IS NULL',
    [propertyId, dayBefore],
  );
  await db.query(
    'INSERT INTO property_ownership (id, property_id, entity_id, owned_from) VALUES ($1, $2, $3, $4)',
    [newId(), propertyId, entity_id, date],
  );
  const { rows } = await db.query(
    'UPDATE properties SET entity_id = $2, updated_at = now() WHERE id = $1 RETURNING *',
    [propertyId, entity_id],
  );
  await audit(db, { actor, action: 'transfer', recordType: 'properties', recordId: propertyId, before, after: rows[0] });
  publishEvent('record', { resource: 'properties', id: propertyId, action: 'transfer' }, { ownerOnly: false });
  return rows[0];
}
