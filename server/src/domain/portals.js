// Zero-login magic-link portals for contractors, tenants, and letting agents.
// Tokens are 32-byte random base64url strings; only SHA-256 hashes are stored in portal_links.
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { audit } from './audit.js';
import { createCapture, maybeAutoFileCapture, readCapture } from './captures.js';
import { badRequest, conflict, notFound } from './errors.js';
import { newId } from './ids.js';
import { startJob, advanceJobs } from './maintenance.js';
import { cleanAddress, publicUrl } from './publicUrl.js';
import { emitRecipeEvent } from './recipes/engine.js';

export const PORTAL_KINDS = ['contractor_job', 'tenant_repair', 'compliance_upload'];
const ALLOWED_MIME = /^(image\/(jpeg|jpg|png|webp|heic|heif)|application\/pdf)$/i;
const ALLOWED_EXT = /\.(jpe?g|png|webp|heic|heif|pdf)$/i;
const MAX_FILES = 5;
const MAX_FILE_BYTES = 15 * 1024 * 1024;

const hashToken = (token) => createHash('sha256').update(String(token || '')).digest('hex');
const safeName = (name) => path.basename(String(name || 'file')).replace(/[^\w.\- ]+/g, '_').slice(0, 180) || 'file';
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export async function createPortalLink(db, body = {}, { actor = 'owner', env = process.env } = {}) {
  const kind = String(body.kind || '');
  if (!PORTAL_KINDS.includes(kind)) throw badRequest('Invalid portal kind.');
  const propertyId = body.property_id || null;
  const projectId = body.project_id || null;
  const complianceId = body.compliance_id || null;
  const contactId = body.contact_id || null;
  const days = Math.max(1, Math.min(365, Number(body.expiresInDays) || (kind === 'tenant_repair' ? 180 : 14)));
  const maxSubmissions = Math.max(1, Math.min(100, Number(body.maxSubmissions) || (kind === 'tenant_repair' ? 20 : 3)));
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();

  if (kind === 'contractor_job') {
    if (!projectId) throw badRequest('project_id is required for a contractor portal.');
    const proj = (await db.query('SELECT id, property_id, name FROM projects WHERE id = $1 AND deleted_at IS NULL', [projectId])).rows[0];
    if (!proj) throw notFound('Project not found');
    body.property_id = propertyId || proj.property_id;
    body.title = body.title || proj.name;
  } else if (kind === 'tenant_repair') {
    if (!propertyId) throw badRequest('property_id is required for a tenant repair link.');
    const prop = (await db.query('SELECT id, name FROM properties WHERE id = $1', [propertyId])).rows[0];
    if (!prop) throw notFound('Property not found');
    body.title = body.title || `Report a repair · ${prop.name}`;
  } else if (kind === 'compliance_upload') {
    if (!propertyId) throw badRequest('property_id is required for a certificate upload link.');
    const prop = (await db.query('SELECT id, name FROM properties WHERE id = $1', [propertyId])).rows[0];
    if (!prop) throw notFound('Property not found');
    body.title = body.title || `Upload certificate · ${prop.name}`;
  }

  const base = cleanAddress(env.PORTAL_PUBLIC_URL) || publicUrl(db, env);
  const rawToken = randomBytes(32).toString('base64url');
  const id = newId();
  const { rows } = await db.query(
    `INSERT INTO portal_links (id, token_hash, kind, property_id, project_id, compliance_id, contact_id, title, instructions, recipient_name, max_submissions, expires_at, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::timestamptz,$13)
     RETURNING id, kind, property_id, project_id, compliance_id, contact_id, title, instructions, recipient_name, max_submissions, submissions_count, expires_at, revoked_at, created_by, created_at`,
    [
      id,
      hashToken(rawToken),
      kind,
      body.property_id || propertyId,
      projectId,
      complianceId,
      contactId,
      body.title ? String(body.title).slice(0, 200) : null,
      body.instructions ? String(body.instructions).slice(0, 1500) : null,
      body.recipient_name ? String(body.recipient_name).slice(0, 120) : null,
      maxSubmissions,
      expiresAt,
      actor,
    ],
  );
  await audit(db, { actor, action: 'create', recordType: 'portal_links', recordId: id, after: { kind, property_id: body.property_id || propertyId, project_id: projectId } });
  return { ...rows[0], url: base ? `${base}/portal/${rawToken}` : `/portal/${rawToken}`, token: rawToken };
}

export async function listPortalLinks(db, { propertyId = null, projectId = null, activeOnly = false } = {}) {
  const where = [];
  const params = [];
  if (propertyId) where.push(`l.property_id = $${params.push(propertyId)}`);
  if (projectId) where.push(`l.project_id = $${params.push(projectId)}`);
  if (activeOnly) where.push('l.revoked_at IS NULL AND l.expires_at > now() AND l.submissions_count < l.max_submissions');
  const { rows } = await db.query(
    `SELECT l.id, l.kind, l.property_id, l.project_id, l.compliance_id, l.title, l.recipient_name,
            l.max_submissions, l.submissions_count, l.expires_at, l.revoked_at, l.created_at,
            p.name AS property_name, j.name AS project_name
       FROM portal_links l
       LEFT JOIN properties p ON p.id = l.property_id
       LEFT JOIN projects j ON j.id = l.project_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY l.created_at DESC LIMIT 100`,
    params,
  );
  return rows;
}

export async function revokePortalLink(db, id, { actor = 'owner' } = {}) {
  const { rows } = await db.query(
    'UPDATE portal_links SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING id, kind',
    [id],
  );
  if (!rows[0]) throw notFound('Portal link not found or already revoked.');
  await audit(db, { actor, action: 'revoke', recordType: 'portal_links', recordId: id });
  return { ok: true, id };
}

export async function resolvePortalToken(db, rawToken) {
  if (!rawToken || String(rawToken).length < 20) return null;
  const { rows } = await db.query(
    `SELECT l.id, l.kind, l.property_id, l.project_id, l.compliance_id, l.contact_id, l.title,
            l.instructions, l.recipient_name, l.max_submissions, l.submissions_count, l.expires_at,
            p.name AS property_name, j.name AS project_name, c.rule_key AS compliance_rule_key
       FROM portal_links l
       LEFT JOIN properties p ON p.id = l.property_id
       LEFT JOIN projects j ON j.id = l.project_id
       LEFT JOIN compliance_items c ON c.id = l.compliance_id
      WHERE l.token_hash = $1
        AND l.revoked_at IS NULL
        AND l.expires_at > now()
        AND l.submissions_count < l.max_submissions
      LIMIT 1`,
    [hashToken(rawToken)],
  );
  return rows[0] || null;
}

export async function submitPortalLink(db, rawToken, { fields = {}, files = [] }, { storage, env = process.env, fetchImpl = fetch } = {}) {
  const portal = await resolvePortalToken(db, rawToken);
  if (!portal) throw notFound('This link is invalid, expired, or has already been used.');
  if (files.length > MAX_FILES) throw badRequest(`Upload up to ${MAX_FILES} files at a time.`);
  for (const f of files) {
    if (!ALLOWED_MIME.test(f.mime || '') && !ALLOWED_EXT.test(f.filename || '')) {
      throw badRequest('Only images (JPEG, PNG, WEBP, HEIC) and PDF files are accepted.');
    }
    if (f.buf.length > MAX_FILE_BYTES) throw badRequest('Each file must be 15 MB or smaller.');
  }

  // Atomically claim a submission slot.
  const claimed = (await db.query(
    `UPDATE portal_links SET submissions_count = submissions_count + 1
      WHERE id = $1 AND revoked_at IS NULL AND expires_at > now() AND submissions_count < max_submissions
      RETURNING id`,
    [portal.id],
  )).rows[0];
  if (!claimed) throw conflict('This link has already been used.');

  const saveAttachment = async (recordType, recordId, f, tags) => {
    const attId = newId();
    const filename = safeName(f.filename);
    const key = path.join(recordType, recordId, `${attId}-${filename}`);
    const saved = await storage.save({ id: attId, record_type: recordType, record_id: recordId, filename, mime: f.mime, storage_key: key }, f.buf);
    await db.query(
      `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [attId, recordType, recordId, filename, f.mime, f.buf.length, saved.storage, key, tags, saved.drive_file_id],
    );
    return attId;
  };

  if (portal.kind === 'contractor_job') {
    const amount = Number(String(fields.amount || '').replace(/[£,\s]/g, ''));
    const status = ['quote', 'booked', 'completed', 'update'].includes(fields.status) ? fields.status : 'update';
    const note = String(fields.note || '').trim().slice(0, 2000);
    const name = String(fields.name || portal.recipient_name || 'Contractor').trim().slice(0, 120);
    if (!note && !Number.isFinite(amount) && !files.length) throw badRequest('Please enter an update, quote amount, or attach a file.');
    const attIds = [];
    for (const f of files) attIds.push(await saveAttachment('project', portal.project_id, f, ['portal', status]));
    const summary = [
      `Contractor portal (${name}) — ${status}`,
      Number.isFinite(amount) && amount > 0 ? `Amount: £${amount.toFixed(2)}${fields.plusVat ? ' + VAT' : ''}` : null,
      note || null,
      attIds.length ? `${attIds.length} file${attIds.length === 1 ? '' : 's'} attached` : null,
    ].filter(Boolean).join('. ');
    if (portal.property_id) {
      await db.query(
        "INSERT INTO property_log_entries (id, property_id, entry_type, text, created_by) VALUES ($1,$2,'maintenance',$3,'portal:contractor')",
        [newId(), portal.property_id, summary.slice(0, 2000)],
      );
    }
    await audit(db, { actor: 'portal:contractor', action: 'submit', recordType: 'projects', recordId: portal.project_id, after: { status, amount: amount > 0 ? amount : null, files: attIds.length } });
    await advanceJobs(db, { projectId: portal.project_id }).catch(() => {});
    return { ok: true, kind: portal.kind, files: attIds.length };
  }

  if (portal.kind === 'tenant_repair') {
    const issue = String(fields.issue || '').trim().slice(0, 180);
    const details = String(fields.details || '').trim().slice(0, 2000);
    const urgency = fields.urgency === 'urgent' ? 'urgent' : 'normal';
    const tenantName = String(fields.name || '').trim().slice(0, 120);
    if (!issue) throw badRequest('Please describe the problem.');
    const prop = (await db.query('SELECT id, name, entity_id FROM properties WHERE id = $1', [portal.property_id])).rows[0];
    if (!prop) throw notFound('Property not found.');
    const projId = newId();
    const title = `${issue} (${urgency === 'urgent' ? 'Urgent' : 'Repair'})`.slice(0, 180);
    const data = {
      type: 'maintenance',
      source: 'portal:tenant',
      urgency,
      reportedBy: tenantName || null,
      notes: details || null,
    };
    await db.query(
      `INSERT INTO projects (id, entity_id, property_id, name, stage, data, owner_user_id)
       VALUES ($1,$2,$3,$4,'active',$5,(SELECT owner_user_id FROM properties WHERE id = $3))`,
      [projId, prop.entity_id, prop.id, title, JSON.stringify(data)],
    );
    const attIds = [];
    for (const f of files) attIds.push(await saveAttachment('project', projId, f, ['portal', 'tenant-repair']));
    await startJob(db, projId, { actor: 'portal:tenant' }).catch(() => {});
    await audit(db, { actor: 'portal:tenant', action: 'submit', recordType: 'projects', recordId: projId, after: { urgency, files: attIds.length } });
    return { ok: true, kind: portal.kind, projectId: projId, files: attIds.length };
  }

  if (portal.kind === 'compliance_upload') {
    if (!files.length) throw badRequest('Please attach at least one certificate photo or PDF.');
    const capId = newId();
    const attIds = [];
    for (const f of files) attIds.push(await saveAttachment('capture', capId, f, ['scan', 'portal']));
    const reading = {
      kind: 'certificate',
      property_id: portal.property_id || null,
      rule_key: portal.compliance_rule_key || null,
      fields: {},
    };
    const note = String(fields.note || `Uploaded via certificate link (${portal.recipient_name || 'agent'})`).slice(0, 500);
    await createCapture(db, { id: capId, source: 'portal', note, attachmentIds: attIds, reading, actor: 'portal:compliance' });
    // Read & optionally auto-file asynchronously so response stays snappy.
    readCapture(db, capId, { storage, env, fetchImpl, actor: 'portal:compliance' })
      .then(() => maybeAutoFileCapture(db, capId))
      .catch(() => {});
    emitRecipeEvent(db, 'scan.created', {
      recordType: 'capture',
      recordId: capId,
      propertyId: portal.property_id || null,
      kind: 'certificate',
      ruleKey: portal.compliance_rule_key || null,
      source: 'portal',
    }).catch(() => {});
    return { ok: true, kind: portal.kind, captureId: capId, files: attIds.length };
  }

  throw badRequest('Unsupported portal kind.');
}

export function renderPortalHtml(portal, { token = '', submitted = false, error = null } = {}) {
  const pageTitle = submitted
    ? 'Thank you — received'
    : (portal?.title || 'NectarOS Upload Portal');
  const subtitle = portal?.property_name || '';
  const body = !portal && !submitted
    ? `<div class="card error"><h1>Link expired or invalid</h1><p>${esc(error || 'Please ask the property manager for a new link.')}</p></div>`
    : submitted
      ? `<div class="card ok"><h1>Received</h1><p>Thank you. Your update has been logged safely and the property team has been notified.</p></div>`
      : `
      <form class="card" method="post" action="/portal/${esc(token)}/submit" enctype="multipart/form-data">
        <div class="brand">NectarOS</div>
        <h1>${esc(portal.title || 'Submit update')}</h1>
        ${subtitle ? `<p class="sub">${esc(subtitle)}</p>` : ''}
        ${portal.instructions ? `<p class="note">${esc(portal.instructions)}</p>` : ''}
        ${error ? `<div class="err">${esc(error)}</div>` : ''}
        ${portal.kind === 'contractor_job' ? `
          <label>Your name<input name="name" value="${esc(portal.recipient_name || '')}" placeholder="Name or company" /></label>
          <label>Update type
            <select name="status">
              <option value="quote">Submit a quote</option>
              <option value="booked">Confirm booking date</option>
              <option value="completed">Work completed</option>
              <option value="update">General update</option>
            </select>
          </label>
          <label>Quote or invoice amount (£, optional)<input name="amount" type="number" step="0.01" min="0" placeholder="0.00" /></label>
          <label class="chk"><input type="checkbox" name="plusVat" value="1" /> Amount excludes VAT</label>
          <label>Notes / booking date<textarea name="note" rows="4" placeholder="Details, proposed dates, or summary of work..."></textarea></label>
          <label>Photos, quote, or invoice (PDF/image, up to 5)<input type="file" name="files" multiple accept="image/*,.pdf" /></label>
        ` : portal.kind === 'tenant_repair' ? `
          <label>Your name<input name="name" placeholder="Full name" /></label>
          <label>What needs fixing?<input name="issue" required placeholder="e.g. Leaking kitchen tap" /></label>
          <label>Urgency
            <select name="urgency">
              <option value="normal">Normal</option>
              <option value="urgent">Urgent (leak, no heating, safety)</option>
            </select>
          </label>
          <label>Details &amp; best times for access<textarea name="details" rows="4" placeholder="Describe the issue and when access is convenient..."></textarea></label>
          <label>Photos (optional, up to 5)<input type="file" name="files" multiple accept="image/*" /></label>
        ` : `
          <label>Certificate file (PDF or photo, up to 5)<input type="file" name="files" required multiple accept="image/*,.pdf" /></label>
          <label>Note (optional)<textarea name="note" rows="3" placeholder="Any notes or renewal details..."></textarea></label>
        `}
        <button type="submit">Send securely</button>
      </form>`;

  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
<meta name="robots" content="noindex,nofollow" />
<title>${esc(pageTitle)}</title>
<style>
  body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:#f3f2ec; color:#11161c; padding:max(20px,env(safe-area-inset-top)) 16px max(24px,env(safe-area-inset-bottom)); -webkit-tap-highlight-color:transparent; }
  .card { max-width:520px; margin:20px auto; background:#fff; border:1px solid #e2dfd5; border-radius:14px; padding:20px; box-shadow:0 4px 16px rgba(17,22,28,.06); }
  .brand { font-size:12px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:#b4690e; margin-bottom:8px; }
  h1 { font-size:20px; margin:0 0 6px; }
  p { font-size:14px; line-height:1.5; color:#4b5563; margin:0 0 14px; }
  .sub { font-weight:600; color:#11161c; }
  .note { background:#f9f8f4; border-left:3px solid #d97f00; padding:10px 12px; border-radius:6px; }
  .err { background:#fef2f2; color:#991b1b; border:1px solid #fecaca; padding:10px 12px; border-radius:8px; margin-bottom:14px; font-size:13px; }
  .ok h1 { color:#065f46; }
  .error h1 { color:#991b1b; }
  label { display:block; font-size:13px; font-weight:600; margin:12px 0; color:#1f2937; }
  label.chk { display:flex; align-items:center; gap:10px; font-weight:500; min-height:44px; }
  input, select, textarea { display:block; width:100%; box-sizing:border-box; margin-top:6px; padding:10px 12px; min-height:44px; font:inherit; font-size:16px; border:1px solid #d1d5db; border-radius:8px; background:#fff; color:#11161c; }
  label.chk input { width:20px; height:20px; min-height:20px; margin:0; }
  button { width:100%; min-height:48px; margin-top:16px; padding:12px 16px; border:0; border-radius:10px; background:#11161c; color:#fff; font-weight:600; font-size:16px; cursor:pointer; }
  button:hover { background:#1f2937; }
  @media (prefers-color-scheme: dark) {
    body { background:#0e1318; color:#e8ecf0; }
    .card { background:#171d25; border-color:#2b3541; }
    p { color:#9ca8b5; }
    .sub, label { color:#e8ecf0; }
    .note { background:#0e1318; border-left-color:#ff7a59; color:#e8ecf0; }
    .err { background:#3a1919; color:#fecaca; border-color:#7f1d1d; }
    .ok h1 { color:#6ee7b7; }
    .error h1 { color:#fca5a5; }
    input, select, textarea { background:#0e1318; border-color:#2b3541; color:#e8ecf0; }
    button { background:#ff7a59; color:#11161c; }
    button:hover { opacity:0.92; background:#ff7a59; }
  }
</style>
</head>
<body>${body}</body>
</html>`;
}
