// Settings that aren't plain records: versioned templates, editable lists,
// effective-dated settings, and whole-configuration export/import.
// Field definitions, pipelines and automation rules use the generic record routes
// (/api/field-definitions, /api/pipelines, /api/automation-rules).
import { workflowUrl } from '../../../src/lib/workflowUrl.js';
import { audit } from '../domain/audit.js';
import { badRequest, conflict, notFound } from '../domain/errors.js';
import { newId, today } from '../domain/ids.js';
import { syncLicences } from '../domain/licences.js';
import { DOMAIN_KEY, checkAddress, cleanDomain, loadDomain, machineUrl, publicUrl, savedDomain } from '../domain/publicUrl.js';
import { reservesProblem } from '../../../src/lib/reserves.js';
import { latestSettings } from '../domain/settings.js';
import { accessOf, actorOf } from './records.js';
import { forbidden, requireOwner } from '../domain/access.js';

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export { latestSettings };

const CONFIG_TABLES = {
  field_definitions: 'field_definitions',
  pipelines: 'pipelines',
  templates: 'templates',
  lists: 'lists',
  settings: 'settings',
  automation_rules: 'automation_rules',
};
const JSON_COLS = {
  field_definitions: ['options'],
  pipelines: ['stages'],
  templates: ['body'],
  lists: ['items'],
  settings: ['value'],
  automation_rules: ['conditions', 'action'],
};
const KEYS = {
  field_definitions: ['id'],
  pipelines: ['id'],
  templates: ['id'],
  lists: ['key'],
  settings: ['key', 'effective_from'],
  automation_rules: ['id'],
};

// Addresses that let anyone holding them read a calendar, and how the owner is reached. Only for owners.
export const OWNER_SETTINGS = ['maestro', 'property_operations', 'direct_calls', 'incoming_calls', 'calendar_google', 'calendar_inbound_sync', 'calendar_sync', 'owner_account_preferences', 'recipe_call_routine', 'recipe_limits', 'recipe_providers', 'hermes_chat', 'workflows', 'whatsapp', DOMAIN_KEY];
// Where keys and approvals are sent, and whose pages open inside the app. An automation can't redirect them.
const PERSON_SETTINGS = ['property_operations', 'deal_stage_meta', 'direct_calls', 'incoming_calls', 'calendar_google', 'workflows', 'hermes_chat', 'recipe_providers', 'recipe_call_routine', 'recipe_limits', 'recipe_kill_switch', 'recipe_triage', 'sign_in', 'whatsapp', 'approvals', 'autopilot', 'message_approval', DOMAIN_KEY];

export default async function configRoutes(app, { db, env = process.env, fetchImpl = fetch }) {
  // ----- The app's own address (domain/publicUrl.js). Pages that show an address to copy read this -----
  app.get('/api/domain', async (req) => {
    requireOwner(accessOf(req));
    return { ...savedDomain(db), using: publicUrl(db, env) || null, machine: machineUrl(db, env) || null, fromServer: !savedDomain(db).address && Boolean(publicUrl(db, env)) };
  });
  app.post('/api/domain/check', async (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('Sign in as an owner to check the domain.');
    return checkAddress(req.body?.address, { fetchImpl });
  });

  // ----- Templates: every save is a new version; running projects keep theirs -----
  app.get('/api/config/templates', async (req) => {
    const params = [];
    const kindFilter = req.query.kind ? `WHERE kind = $${params.push(req.query.kind)}` : '';
    if (req.query.all === 'true') {
      return (await db.query(`SELECT * FROM templates ${kindFilter} ORDER BY kind, name, version`, params)).rows;
    }
    return (await db.query(
      `SELECT DISTINCT ON (kind, name) * FROM templates ${kindFilter} ORDER BY kind, name, version DESC`,
      params,
    )).rows;
  });

  app.get('/api/config/templates/:id', async (req) => {
    const row = (await db.query('SELECT * FROM templates WHERE id = $1', [req.params.id])).rows[0];
    if (!row) throw notFound();
    return row;
  });

  app.post('/api/config/templates', async (req, reply) => {
    requireOwner(accessOf(req));
    const { kind, name, body } = req.body || {};
    if (!kind || !name || !body || typeof body !== 'object') throw badRequest('kind, name and body are required');
    const prev = (await db.query(
      'SELECT max(version) AS v FROM templates WHERE kind = $1 AND name = $2',
      [kind, name],
    )).rows[0]?.v;
    const version = (prev || 0) + 1;
    const id = `tpl-${slug(name)}-v${version}`;
    const { rows } = await db.query(
      'INSERT INTO templates (id, kind, name, version, body) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [id, kind, name, version, JSON.stringify(body)],
    );
    await audit(db, { actor: actorOf(req), action: 'create_version', recordType: 'templates', recordId: id, after: rows[0] });
    reply.code(201);
    return rows[0];
  });

  // ----- Lists (trades, contact kinds, cost categories, ...) -----
  app.get('/api/config/lists', async () =>
    Object.fromEntries((await db.query('SELECT key, items FROM lists ORDER BY key')).rows.map((r) => [r.key, r.items])));

  app.put('/api/config/lists/:key', async (req) => {
    requireOwner(accessOf(req));
    const items = req.body?.items;
    if (!Array.isArray(items)) throw badRequest('items must be an array');
    const before = (await db.query('SELECT * FROM lists WHERE key = $1', [req.params.key])).rows[0] || null;
    const { rows } = await db.query(
      `INSERT INTO lists (key, items) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET items = EXCLUDED.items, updated_at = now() RETURNING *`,
      [req.params.key, JSON.stringify(items)],
    );
    await audit(db, { actor: actorOf(req), action: 'update', recordType: 'lists', recordId: req.params.key, before, after: rows[0] });
    return rows[0];
  });

  // ----- Settings with effective dates (rates and thresholds change over time) -----
  app.get('/api/config/settings', async (req) => {
    if (req.query.history === 'true') {
      const rows = (await db.query('SELECT * FROM settings ORDER BY key, effective_from')).rows;
      return accessOf(req).isOwner ? rows : rows.filter((r) => !OWNER_SETTINGS.includes(r.key));
    }
    const all = await latestSettings(db, req.query.at || today());
    return accessOf(req).isOwner ? all : Object.fromEntries(Object.entries(all).filter(([k]) => !OWNER_SETTINGS.includes(k)));
  });

  app.put('/api/config/settings/:key', async (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation && PERSON_SETTINGS.includes(req.params.key)) throw forbidden('Sign in as an owner to change this setting.');
    if (req.params.key === 'property_operations') throw badRequest('Use the property profile editor.');
    const { value: sent, effective_from = '1900-01-01' } = req.body || {};
    const value = req.params.key === DOMAIN_KEY && sent !== undefined ? cleanDomain(sent)
      // Licence checks point at their area, so each one keeps an id.
      : req.params.key === 'area_rules' && Array.isArray(sent) ? sent.map((r) => (r?.id ? r : { ...r, id: newId() })) : sent;
    if (value === undefined) throw badRequest('value is required');
    // Its own address also brings back what hasn't left yet (domain/sendGate.js).
    if (req.params.key === 'message_approval') throw badRequest('Change this in Settings › Message approval.');
    if (req.params.key === 'rent_ledger') {
      const keys = ['graceDays', 'toleranceGbp', 'defaultAgentFeePct', 'unexplainedDeductionThresholdGbp'];
      if (!value || typeof value !== 'object' || Array.isArray(value) ||
          keys.some(k => k in value && (!Number.isFinite(value[k]) || value[k] < 0)) ||
          ('graceDays' in value && (!Number.isInteger(value.graceDays) || value.graceDays > 3650)) ||
          value.defaultAgentFeePct > 100) {
        throw badRequest('Enter non-negative amounts, whole grace days up to 3,650 and a fee between 0 and 100%.');
      }
    }
    if (req.params.key === 'reserves' && reservesProblem(value)) throw badRequest(reservesProblem(value));
    if (req.params.key === 'workflows' && !workflowUrl(value?.url)) throw badRequest('Enter a valid n8n editor address without credentials.');
    // Compare inside the write so two editors cannot both update the same
    // version. Older clients omit previous and retain the original behaviour.
    const guarded = Object.hasOwn(req.body, 'previous');
    const { rows } = await db.query(
      `INSERT INTO settings (key, effective_from, value)
       SELECT $1, $2::date, $3::jsonb
       WHERE NOT $4::boolean OR $5::jsonb IS NULL
          OR EXISTS (SELECT 1 FROM settings WHERE key=$1 AND effective_from=$2 AND value=$5)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
       WHERE NOT $4 OR settings.value=$5 RETURNING *`,
      [req.params.key, effective_from, JSON.stringify(value), guarded,
        req.body.previous == null ? null : JSON.stringify(req.body.previous)],
    );
    if (!rows.length) throw conflict('These settings changed in another session. Reload and check the latest values before saving.');
    await audit(db, { actor: actorOf(req), action: 'update', recordType: 'settings', recordId: `${req.params.key}@${effective_from}`, after: rows[0] });
    if (req.params.key === DOMAIN_KEY) await loadDomain(db);
    if (['area_rules', 'compliance_rules'].includes(req.params.key)) await syncLicences(db, { fetchImpl }).catch((err) => req.log.warn(err, 'Licence checks were not updated'));
    return rows[0];
  });

  // ----- Whole configuration as one JSON file (copy setups, back up, hand to another tool) -----
  app.get('/api/config/export', async (req) => {
    requireOwner(accessOf(req));
    const out = { format: 'nectaros-config', version: 1, exportedAt: new Date().toISOString() };
    for (const [name, table] of Object.entries(CONFIG_TABLES)) {
      out[name] = (await db.query(`SELECT * FROM ${table}`)).rows;
    }
    return out;
  });

  // Upserts every row in the file. Nothing is deleted.
  app.post('/api/config/import', async (req) => {
    requireOwner(accessOf(req));
    const body = req.body || {};
    if (!['nectaros-config', 'property-os-config'].includes(body.format)) throw badRequest('Not a NectarOS settings file');
    if (accessOf(req).automation && (Array.isArray(body.settings) ? body.settings : []).some((r) => PERSON_SETTINGS.includes(r?.key))) throw forbidden('Sign in as an owner to import these settings.');
    const counts = {};
    for (const [name, table] of Object.entries(CONFIG_TABLES)) {
      const rows = Array.isArray(body[name]) ? body[name] : [];
      counts[name] = 0;
      for (const row of rows) {
        const cols = Object.keys(row).filter((c) => /^[a-z_]+$/.test(c));
        const vals = cols.map((c) => (JSON_COLS[name].includes(c) ? JSON.stringify(row[c]) : row[c]));
        const keys = KEYS[name];
        const updates = cols.filter((c) => !keys.includes(c)).map((c) => `${c} = EXCLUDED.${c}`);
        await db.query(
          `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
           ON CONFLICT (${keys.join(', ')}) DO ${updates.length ? `UPDATE SET ${updates.join(', ')}` : 'NOTHING'}`,
          vals,
        );
        counts[name]++;
      }
    }
    await audit(db, { actor: actorOf(req), action: 'import', recordType: 'config', recordId: 'all', after: counts });
    await loadDomain(db);
    return counts;
  });
}
