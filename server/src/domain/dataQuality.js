import { ENROL_RECORD_BY_KEY } from '../../../src/lib/recipeEnrolment.js';
import { FULL_ACCESS } from './access.js';
import { setting } from './settings.js';
import { agentFields } from './researchRules.js';
import { normalizePhone } from './phone.js';
import { badRequest } from './errors.js';
import { resource, updateRecord } from './records.js';
import { logChange } from './dataRules.js';
import { updateEmail } from './email.js';
import { audit } from './audit.js';

const normal = (v) =>
  String(v || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
const postcode = (v) => normal(v).replace(/\s/g, '').toUpperCase();
const format = (v) => v.slice(0, -3) + ' ' + v.slice(-3);
const valid = (v) => /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(v);
const group = (rows, key) => {
  const map = new Map();
  for (const row of rows) {
    const k = normal(row[key]);
    if (!k) continue;
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(row);
  }
  return (value) => map.get(normal(value)) || [];
};

export async function quality(db) {
  const rows = async (sql) => (await db.query(sql)).rows;
  const contacts = await rows(
    'SELECT id,name,email,phone,company,company_id,do_not_call FROM contacts WHERE deleted_at IS NULL ORDER BY id',
  );
  const companies = await rows('SELECT id,name FROM companies WHERE deleted_at IS NULL');
  const properties = await rows('SELECT id,name,address,postcode,entity_id,status FROM properties');
  const deals = await rows("SELECT id,entity_id,data->>'address' AS address,data->>'postcode' AS postcode FROM deals");
  const byName = group(companies, 'name'),
    byEmail = group(contacts, 'email'),
    byAddress = group(deals, 'address');
  const issues = [];
  function issue(type, row, source, patch = null, safe = false, extra = {}) {
    const before = patch && Object.fromEntries(Object.keys(patch).map((k) => [k, row[k] ?? null]));
    issues.push({
      category: safe ? 'format' : undefined,
      type,
      id: row.id,
      label: row.name || row.subject || row.id,
      source,
      patch,
      before,
      safe,
      ...extra,
    });
  }
  const candidates = await rows(
    "SELECT d.id,d.data,c.listing,c.last_seen_at FROM deals d JOIN deal_candidates c ON c.deal_id=d.id WHERE c.status='converted'",
  );
  for (const { id, data, listing, last_seen_at } of candidates) {
    const fields = agentFields(listing);
    const patch = Object.fromEntries(Object.entries(fields).filter(([k]) => !data[k]));
    if (Object.keys(patch).length)
      issue('deal', { ...data, id, name: data.address }, 'Original linked listing', patch, false, {
        category: 'listing',
        verified: last_seen_at,
      });
  }
  for (const c of contacts) {
    if (!c.email && !c.phone) issue('contact', c, 'Missing email and phone');
    const phone = normalizePhone(c.phone);
    if (phone !== c.phone && /^\+44\d{9,10}$/.test(phone)) issue('contact', c, 'UK phone format', { phone }, true);
    const matches = byName(c.company);
    if (matches.length === 1 && !c.company_id)
      issue('contact', c, 'Exact company name · ' + matches[0].name, { company_id: matches[0].id }, false, {
        category: 'company',
      });
    if (matches.length === 1 && c.company_id && matches[0].id !== c.company_id)
      issue('contact', c, 'Company name conflicts with linked company');
    const duplicates = byEmail(c.email),
      other = duplicates[0];
    if (duplicates.length > 1 && other.id !== c.id) {
      const patch = {};
      if (normal(c.name) === normal(other.name)) {
        for (const k of ['phone', 'company', 'company_id']) if (!other[k] && c[k]) patch[k] = c[k];
        if (c.do_not_call) patch.do_not_call = true;
      }
      issue(
        'contact',
        other,
        'Shared email with ' + c.name + ' · ' + c.email,
        Object.keys(patch).length ? patch : null,
        false,
        { other: c.id, canMerge: normal(c.name) === normal(other.name) },
      );
    }
  }
  for (const p of properties) {
    if (!p.address) issue('property', p, 'Missing address');
    const pc = postcode(p.postcode);
    if (valid(pc) && format(pc) !== p.postcode) issue('property', p, 'Postcode format', { postcode: format(pc) }, true);
    if (!pc) {
      const matching = byAddress(p.address).filter((d) => d.entity_id === p.entity_id && valid(postcode(d.postcode)));
      const codes = new Set(matching.map((d) => postcode(d.postcode)));
      if (codes.size === 1)
        issue('property', p, 'Same address and owner on deal', { postcode: format([...codes][0]) }, false, {
          category: 'postcode',
        });
      else issue('property', p, codes.size ? 'Conflicting postcodes' : 'Missing postcode');
    }
  }
  const mail = await rows(
    "SELECT id,subject,property_id FROM emails WHERE property_id IS NULL AND deal_id IS NULL AND candidate_id IS NULL AND status IN ('new','read') ORDER BY received_at DESC LIMIT 250",
  );
  for (const m of mail) {
    const subject = ' ' + normal(m.subject).replace(/[^a-z0-9]+/g, ' ') + ' ';
    const candidates = properties.filter((p) => {
      const first = normal(p.address)
        .split(',')[0]
        .trim()
        .replace(/[^a-z0-9]+/g, ' ');
      return p.status !== 'sold' && first.length >= 7 && /\d/.test(first) && subject.includes(' ' + first + ' ');
    });
    if (candidates.length === 1)
      issue('email', m, 'Address in subject · ' + candidates[0].name, { property_id: candidates[0].id }, false, {
        category: 'mail',
      });
    else issue('email', m, candidates.length ? 'Several possible properties' : 'Unlinked email');
  }
  return issues;
}
async function write(db, item, access, undo = false) {
  const { type, id } = item;
  const table = type === 'email' ? 'emails' : resource(ENROL_RECORD_BY_KEY[type].path).table;
  const row = (await db.query('SELECT * FROM ' + table + ' WHERE id=$1 FOR UPDATE', [id])).rows[0];
  const [expected, patch] = undo ? [item.patch, item.before] : [item.before, item.patch];
  const current = type === 'deal' ? row?.data : row;
  if (
    !current ||
    row.deleted_at ||
    (type === 'email' && (row.deal_id || row.candidate_id)) ||
    Object.entries(expected).some(([k, v]) => (current[k] ?? null) !== v)
  )
    throw badRequest('The record changed. Refresh before continuing.');
  if (type === 'email') await updateEmail(db, id, patch, { actor: access.actor });
  else
    await updateRecord(
      db,
      ENROL_RECORD_BY_KEY[type].path,
      id,
      type === 'deal' ? { data: { ...current, ...patch } } : patch,
      { access },
    );
}
export async function applyQuality(db, items, access, safeOnly = false) {
  const issues = await quality(db);
  if (!safeOnly && (!Array.isArray(items) || items.length > 100)) throw badRequest('Choose up to 100 changes.');
  const chosen = safeOnly
    ? issues.filter((i) => i.safe).slice(0, 100)
    : items.map((item) =>
        issues.find(
          (i) =>
            i.type === item.type &&
            i.id === item.id &&
            i.source === item.source &&
            JSON.stringify(i.patch) === JSON.stringify(item.patch) &&
            JSON.stringify(i.before) === JSON.stringify(item.before),
        ),
      );
  for (const i of chosen) {
    if (!i?.patch || (!i.safe && safeOnly)) throw badRequest('Refresh to review current suggestions.');
    await write(db, i, access);
    await logChange(
      db,
      null,
      i.type,
      i.id,
      i.source,
      { before: i.before, patch: i.patch, verified: i.verified },
      access.actor,
    );
  }
  return { count: chosen.length };
}
export async function undoChange(db, id, access) {
  const row = (await db.query('SELECT * FROM data_changes WHERE id=$1 AND undone_at IS NULL FOR UPDATE', [id])).rows[0];
  if (!row?.detail.patch || row.rule_id) throw badRequest('This change cannot be undone.');
  await write(db, { type: row.record_type, id: row.record_id, ...row.detail }, access, true);
  await db.query('UPDATE data_changes SET undone_at=now() WHERE id=$1', [id]);
  await audit(db, { actor: access.actor, action: 'undo', recordType: 'data_changes', recordId: id });
  return { id };
}

export async function configureChecks(db, body, actor) {
  const spec = Object.fromEntries(['format', 'company', 'postcode', 'listing', 'mail'].map((k) => [k, body?.[k] === true]));
  const before = (await db.query("SELECT spec FROM data_rules WHERE id='quality' FOR UPDATE")).rows[0].spec;
  await db.query("UPDATE data_rules SET spec=$1,checked_at=NULL,updated_at=now(),last_error=NULL WHERE id='quality'", [
    JSON.stringify(spec),
  ]);
  await audit(db, { actor, action: 'update', recordType: 'data_rules', recordId: 'quality', before, after: spec });
  return spec;
}

export async function automaticChecks(db, now) {
  const due =
    "id='quality' AND EXISTS (SELECT 1 FROM jsonb_each_text(spec) WHERE value='true') AND (checked_at IS NULL OR checked_at <= $1::timestamptz - interval '15 minutes')";
  if (!(await db.query('SELECT id FROM data_rules WHERE ' + due, [now])).rows.length) return;
  if ((await setting(db, 'recipe_kill_switch'))?.enabled) return;
  try {
    await db.transaction(async (tx) => {
      const job = (await tx.query('SELECT spec FROM data_rules WHERE ' + due + ' FOR UPDATE SKIP LOCKED', [now])).rows[0];
      if (!job) return;
      const undone = (await tx.query('SELECT record_type,record_id,source FROM data_changes WHERE undone_at IS NOT NULL'))
        .rows;
      const blocked = new Set(undone.map((r) => [r.record_type, r.record_id, r.source].join('/')));
      const issues = await quality(tx);
      for (const i of issues
        .filter((i) => i.category && job.spec[i.category] && !blocked.has([i.type, i.id, i.source].join('/')))
        .slice(0, 100)) {
        await write(tx, i, { ...FULL_ACCESS, actor: 'scheduler' });
        await logChange(
          tx,
          null,
          i.type,
          i.id,
          i.source,
          { before: i.before, patch: i.patch, verified: i.verified, automatic: true },
          'scheduler',
        );
      }
      await tx.query("UPDATE data_rules SET checked_at=$1,last_error=NULL WHERE id='quality'", [now]);
    });
  } catch (e) {
    await db.query("UPDATE data_rules SET checked_at=$1,last_error=$2 WHERE id='quality'", [
      now,
      String(e.message).slice(0, 220),
    ]);
  }
}

// Conservative merge. Never change the recipient of active communications, a portal or an agreement.
export async function mergeDuplicates(db, { id, other }, access) {
  if (!id || !other || id === other) throw badRequest('Choose two contacts.');
  const pair = (
    await db.query('SELECT * FROM contacts WHERE id IN ($1,$2) AND deleted_at IS NULL ORDER BY id FOR UPDATE', [id, other])
  ).rows;
  const keep = pair.find((r) => r.id === id),
    duplicate = pair.find((r) => r.id === other);
  if (
    !keep?.email ||
    !duplicate ||
    normal(keep.email) !== normal(duplicate.email) ||
    normal(keep.name) !== normal(duplicate.name)
  )
    throw badRequest('Only identical names and email addresses can be merged.');
  const protectedRows = await db.query(
    `SELECT 1 WHERE EXISTS(SELECT 1 FROM portal_links WHERE contact_id=$1)
    OR EXISTS(SELECT 1 FROM engagement_plans WHERE contact_id=$1)
    OR EXISTS(SELECT 1 FROM outreach_targets WHERE contact_id=$1)
    OR EXISTS(SELECT 1 FROM agent_terms WHERE contact_id=$1)
    OR EXISTS(SELECT 1 FROM recipes WHERE attached_record_type='contact' AND attached_record_id=$1)
    OR EXISTS(SELECT 1 FROM recipe_runs WHERE record_type='contact' AND record_id=$1 AND status NOT IN ('failed','completed','expired','cancelled'))`,
    [other],
  );
  if (protectedRows.rows.length)
    throw badRequest('Review linked outreach, portal access, agent terms or active recipes before merging.');
  const patch = {};
  for (const key of ['company_id', 'company', 'phone', 'preferred_channel', 'kind', 'follow_up_days', 'next_follow_up_on']) {
    const clean = key === 'phone' ? normalizePhone : normal;
    if (duplicate[key] && keep[key] && clean(duplicate[key]) !== clean(keep[key]))
      throw badRequest('Resolve conflicting ' + key.replaceAll('_', ' ') + ' first.');
    if (duplicate[key] && !keep[key]) patch[key] = duplicate[key];
  }
  const custom = { ...keep.custom };
  for (const [key, v] of Object.entries(duplicate.custom || {})) {
    if (Object.hasOwn(custom, key) && JSON.stringify(custom[key]) !== JSON.stringify(v))
      throw badRequest('Resolve conflicting custom fields first.');
    custom[key] = v;
  }
  if (duplicate.do_not_call) patch.do_not_call = true;
  if (duplicate.core_team) patch.core_team = true;
  for (const key of ['trades', 'tags']) patch[key] = [...new Set([...(keep[key] || []), ...(duplicate[key] || [])])];
  patch.notes = [...new Set([keep.notes, duplicate.notes].filter(Boolean))].join('\n');
  patch.custom = custom;
  await updateRecord(db, 'contacts', id, patch, { access });
  const moved = {};
  const links = {
    tasks: 'owner_contact_id',
    properties: 'letting_agent_id',
    statements: 'agent_contact_id',
    tenancies: 'agent_contact_id',
    agent_findings: 'agent_contact_id',
    record_links: 'contact_id',
    emails: 'contact_id',
    contact_activities: 'contact_id',
    invoices: 'contact_id',
    call_records: 'contact_id',
    viewings: 'contact_id',
  };
  for (const [table, key] of Object.entries(links)) {
    const ids = (
      await db.query('UPDATE ' + table + ' SET ' + key + '=$1 WHERE ' + key + '=$2 RETURNING id', [id, other])
    ).rows.map((r) => r.id);
    if (ids.length) moved[table] = ids;
  }
  await db.query(
    'INSERT INTO timeline_hidden(contact_id,item_key) SELECT $1,item_key FROM timeline_hidden WHERE contact_id=$2 ON CONFLICT DO NOTHING',
    [id, other],
  );
  await db.query(
    "INSERT INTO record_emails(record_type,record_id,email_id) SELECT 'contacts',$1,email_id FROM record_emails WHERE record_type='contacts' AND record_id=$2 ON CONFLICT DO NOTHING",
    [id, other],
  );
  const { deleteRecord } = await import('./records.js');
  await deleteRecord(db, 'contacts', other, { access });
  await logChange(db, null, 'contact', id, 'Merged duplicate', { other, moved }, access.actor);
  return { id };
}
