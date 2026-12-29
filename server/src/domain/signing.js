// Built-in e-signature requests: opaque SHA-256 hashed signing links, typed/drawn signatures,
// approval-gated invite emails, and pdf-lib Audit Certificate PDFs attached to the owning record.
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { audit } from './audit.js';
import { createApproval } from './approvals.js';
import { assertCan, entityOfRow, forbidden } from './access.js';
import { can, typeArea } from './areaRules.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { newId } from './ids.js';
import { getRecord, resource } from './records.js';
import { RECORD_TYPE_PATHS } from './resources.js';

export const generateToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(String(token || '')).digest('hex');

const MAX_DRAWN_BYTES = 200 * 1024;

/** Who owns the record a file is on. Throws unless the caller may change that record, as for the file itself. */
async function entityOfAttachment(db, access, recordType, recordId, chosen) {
  const type = RECORD_TYPE_PATHS[recordType];
  const outside = access && !access.isOwner;
  if (!type) {
    if (outside) throw forbidden();
    return chosen || null;
  }
  const r = resource(type);
  const row = await getRecord(db, type, recordId, { access });
  await assertCan(db, r, access, row, 'write');
  const entity = await entityOfRow(db, r, row);
  // Contacts and the like belong to nobody in particular. Only an owner may say whose the document is.
  return entity || (outside ? null : chosen || null);
}

const mayUse = (access, recordType) => can(access, typeArea(recordType));

/** Build a clean Audit Certificate PDF documenting the e-signature event and document hash. */
export async function buildAuditCertificatePdf({ request, filename, signedAtIso, ip, userAgent, signatureType, signatureText, signaturePngBytes }) {
  const doc = await PDFDocument.create();
  doc.setTitle(`Signature Audit Certificate - ${request.title}`);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const oblique = await doc.embedFont(StandardFonts.HelveticaOblique);
  const known = new Set(regular.getCharacterSet());
  const clean = (s) => [...String(s ?? '').replace(/\s+/g, ' ')].map((c) => {
    if (known.has(c.codePointAt(0))) return c;
    const base = c.normalize('NFD')[0];
    return known.has(base.codePointAt(0)) ? base : '?';
  }).join('');

  const page = doc.addPage([595, 842]);
  const M = 48;
  const INK = rgb(0.09, 0.11, 0.13);
  const SOFT = rgb(0.42, 0.45, 0.5);
  const LINE = rgb(0.84, 0.86, 0.89);
  const ACCENT = rgb(0.76, 0.25, 0.05);
  let y = 785;

  const drawText = (s, x, yy, { size = 10, font = regular, color = INK } = {}) => {
    page.drawText(clean(s), { x, y: yy, size, font, color });
  };
  const rule = (yy) => page.drawLine({ start: { x: M, y: yy }, end: { x: 595 - M, y: yy }, thickness: 0.75, color: LINE });

  drawText('NECTAROS E-SIGNATURE AUDIT CERTIFICATE', M, y, { size: 9, font: bold, color: ACCENT });
  y -= 26;
  drawText(request.title, M, y, { size: 18, font: bold });
  y -= 18;
  drawText(`Request ID: ${request.id}`, M, y, { size: 9, color: SOFT });
  y -= 16;
  rule(y);
  y -= 28;

  const rows = [
    ['Document file', filename],
    ['Document SHA-256', request.document_sha256],
    ['Signer name', request.signer_name],
    ['Signer email', request.signer_email],
    ['Signed at (UTC)', signedAtIso],
    ['Signer IP address', ip || 'Not recorded'],
    ['User agent', String(userAgent || 'Not recorded').slice(0, 90)],
    ['Signature method', signatureType === 'drawn' ? 'Drawn signature' : 'Typed signature'],
  ];

  for (const [label, value] of rows) {
    drawText(label, M, y, { size: 9, font: bold, color: SOFT });
    drawText(value, M + 135, y, { size: 9, font: regular, color: INK });
    y -= 22;
  }

  y -= 8;
  rule(y);
  y -= 26;
  drawText('Captured signature', M, y, { size: 10, font: bold, color: SOFT });
  y -= 14;

  page.drawRectangle({ x: M, y: y - 92, width: 360, height: 84, borderColor: LINE, borderWidth: 1, color: rgb(0.985, 0.985, 0.99) });
  if (signatureType === 'drawn' && signaturePngBytes) {
    const img = await doc.embedPng(signaturePngBytes);
    const scale = Math.min(320 / img.width, 64 / img.height, 1);
    page.drawImage(img, { x: M + 18, y: y - 82, width: img.width * scale, height: img.height * scale });
  } else {
    drawText(signatureText || request.signer_name, M + 20, y - 56, { size: 22, font: oblique, color: INK });
  }

  y -= 124;
  rule(y);
  y -= 22;
  drawText('The signer confirmed electronic consent and acceptance of the referenced document above.', M, y, { size: 8.5, color: SOFT });
  y -= 14;
  drawText('Verify integrity by comparing the SHA-256 digest of the original file against the hash recorded in this certificate.', M, y, { size: 8.5, color: SOFT });

  return Buffer.from(await doc.save());
}

/** Create a new e-signature request for an existing attachment (optionally queueing an invite email in Approvals). */
export async function createSigningRequest(db, storage, input, { actor = 'owner', access, notify = null, address = '', by = {} } = {}) {
  const {
    entity_id: inputEntityId,
    record_type,
    record_id,
    attachment_id,
    title,
    message = null,
    signer_name,
    signer_email,
    expiresInDays = 14,
    proposeEmail = false,
  } = input || {};

  if (!record_type || !record_id || !attachment_id) throw badRequest('record_type, record_id and attachment_id are required');
  if (!String(title || '').trim()) throw badRequest('title is required');
  if (!String(signer_name || '').trim() || !String(signer_email || '').trim()) throw badRequest('signer_name and signer_email are required');
  if (!mayUse(access, record_type)) throw forbidden();

  const att = (await db.query(
    'SELECT * FROM attachments WHERE id = $1 AND record_type = $2 AND record_id = $3',
    [attachment_id, record_type, record_id],
  )).rows[0];
  if (!att) throw notFound('Attachment not found on this record');

  if (att.storage === 'link') throw badRequest('A web address can\'t be signed. Upload the document itself.');
  const entityId = await entityOfAttachment(db, access, record_type, record_id, inputEntityId);
  if (!entityId) throw badRequest('Could not determine owning entity for this document');
  if (inputEntityId && inputEntityId !== entityId) throw badRequest('Document does not belong to the selected entity');
  if (access && !access.isOwner && !access.write.has(entityId)) throw forbidden();

  const filePath = await storage.localFile(att);
  const fileBuf = await readFile(filePath);
  const documentSha256 = createHash('sha256').update(fileBuf).digest('hex');

  const id = newId();
  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);
  const days = Math.min(Math.max(Number(expiresInDays) || 14, 1), 90);
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();

  const { rows } = await db.query(
    `INSERT INTO signing_requests (
       id, entity_id, record_type, record_id, attachment_id, title, message,
       signer_name, signer_email, token_hash, status, expires_at,
       document_sha256, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sent',$11,$12,$13)
     RETURNING *`,
    [
      id, entityId, record_type, record_id, attachment_id, String(title).trim(), message ? String(message).trim() : null,
      String(signer_name).trim(), String(signer_email).trim(), tokenHash, expiresAt,
      documentSha256, actor,
    ],
  );
  const { token_hash: _th, signature_image_data: _si, ...request } = rows[0];
  await audit(db, { actor, action: 'create_signing_request', recordType: record_type, recordId: record_id, after: { id, title: request.title, signer_email: request.signer_email, expires_at: request.expires_at } });

  const signPath = `#/sign/${rawToken}`;
  let approval = null;
  if (proposeEmail) {
    approval = await createApproval(db, {
      kind: 'email',
      executor: 'n8n',
      entity_id: entityId,
      record_type,
      record_id,
      title: `Send signing link to ${request.signer_name}`,
      summary: `${request.title} · ${request.signer_email}`,
      payload: {
        action: 'send_email',
        to: request.signer_email,
        subject: `Please sign: ${request.title}`,
        body: `Hi ${request.signer_name},\n\n${request.message ? `${request.message}\n\n` : ''}Please review and sign "${request.title}" using this link (valid until ${expiresAt.slice(0, 10)}):\n${address}/${signPath}\n\nThank you.`,
        signing_request_id: id,
      },
    }, { actor, notify, ...by });
  }

  return { request, signPath, token: rawToken, approval };
}

/** List signing requests within the caller's entity scope (never exposes token_hash or drawn PNG blob). */
export async function listSigningRequests(db, { entityId = null, recordType = null, recordId = null } = {}, { access } = {}) {
  const params = [];
  const where = ['1=1'];
  if (access && !access.isOwner) {
    const ids = [...access.read];
    if (!ids.length) return [];
    params.push(ids);
    where.push(`s.entity_id = ANY($${params.length})`);
  }
  if (entityId) { params.push(entityId); where.push(`s.entity_id = $${params.length}`); }
  if (recordType) { params.push(recordType); where.push(`s.record_type = $${params.length}`); }
  if (recordId) { params.push(recordId); where.push(`s.record_id = $${params.length}`); }

  const rows = (await db.query(
    `SELECT s.id, s.entity_id, s.record_type, s.record_id, s.attachment_id, s.title, s.message,
            s.signer_name, s.signer_email, s.status, s.expires_at, s.viewed_at, s.signed_at,
            s.signature_type, s.document_sha256, s.certificate_attachment_id, s.created_at,
            a.filename
       FROM signing_requests s
       LEFT JOIN attachments a ON a.id = s.attachment_id
      WHERE ${where.join(' AND ')}
      ORDER BY s.created_at DESC`,
    params,
  )).rows;
  return rows.filter((row) => mayUse(access, row.record_type));
}

/** Revoke a signing request immediately. */
export async function revokeSigningRequest(db, id, { actor = 'owner', access } = {}) {
  const row = (await db.query('SELECT * FROM signing_requests WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Signing request not found');
  if (access && !access.isOwner && !access.write.has(row.entity_id)) throw forbidden();
  if (!mayUse(access, row.record_type)) throw forbidden();
  if (row.status === 'signed') throw badRequest('A signed request cannot be revoked');

  const { rows } = await db.query(
    "UPDATE signing_requests SET status = 'revoked', updated_at = now() WHERE id = $1 AND status <> 'signed' RETURNING id, status, updated_at",
    [id],
  );
  if (!rows.length) throw badRequest('A signed request cannot be revoked');
  await audit(db, { actor, action: 'revoke_signing_request', recordType: row.record_type, recordId: row.record_id, after: rows[0] });
  return rows[0];
}

async function loadSigningByToken(db, token, { allowSigned = false } = {}) {
  if (!token || String(token).length < 16) throw notFound('Signing link not found');
  const row = (await db.query(
    `SELECT s.*, a.filename, a.mime
       FROM signing_requests s
       JOIN attachments a ON a.id = s.attachment_id
      WHERE s.token_hash = $1`,
    [hashToken(token)],
  )).rows[0];
  if (!row) throw notFound('Signing link not found');
  if (row.status === 'revoked') throw new HttpError(410, 'This signing link has been revoked.');
  if (row.status !== 'signed' && new Date(row.expires_at).getTime() < Date.now()) {
    await db.query("UPDATE signing_requests SET status = 'expired', updated_at = now() WHERE id = $1 AND status IN ('sent', 'viewed')", [row.id]);
    throw new HttpError(410, 'This signing link has expired.');
  }
  if (!allowSigned && row.status === 'signed') throw new HttpError(410, 'This document has already been signed.');
  return row;
}

/** Public view of a signing request (transitions sent -> viewed on first visit). */
export async function getPublicSigning(db, token) {
  const row = await loadSigningByToken(db, token, { allowSigned: true });
  let status = row.status;
  let viewedAt = row.viewed_at;
  if (status === 'sent') {
    const upd = (await db.query(
      "UPDATE signing_requests SET status = 'viewed', viewed_at = now(), updated_at = now() WHERE id = $1 AND status = 'sent' RETURNING status, viewed_at",
      [row.id],
    )).rows[0];
    if (!upd) return getPublicSigning(db, token);
    status = upd.status;
    viewedAt = upd.viewed_at;
    await audit(db, { actor: `signer:${row.signer_email}`, action: 'signing_viewed', recordType: row.record_type, recordId: row.record_id, after: { id: row.id } });
  }
  return {
    title: row.title,
    message: row.message,
    signer_name: row.signer_name,
    signer_email: row.signer_email,
    filename: row.filename,
    mime: row.mime,
    status,
    expires_at: row.expires_at,
    viewed_at: viewedAt,
    signed_at: row.signed_at,
    document_sha256: row.document_sha256,
    has_certificate: Boolean(row.certificate_attachment_id),
  };
}

/** Public read-only access to the source document bytes for signing preview. */
export async function getPublicSigningFile(db, storage, token) {
  const row = await loadSigningByToken(db, token, { allowSigned: true });
  const att = (await db.query('SELECT * FROM attachments WHERE id = $1', [row.attachment_id])).rows[0];
  if (!att) throw notFound('Source document missing');
  const buf = await readFile(await storage.localFile(att));
  return { buffer: buf, filename: att.filename, mime: att.mime || 'application/octet-stream' };
}

/** Complete signing, generate Audit Certificate PDF, attach it to the owning record, and audit. */
export async function completePublicSigning(db, storage, token, body = {}, { ip = null, userAgent = null } = {}) {
  const row = await loadSigningByToken(db, token, { allowSigned: false });
  if (body.consent !== true) throw badRequest('You must confirm consent to sign electronically.');

  const sigType = body.signature_type === 'drawn' ? 'drawn' : 'typed';
  let sigText = null;
  let sigDataUrl = null;
  let sigPngBytes = null;

  if (sigType === 'typed') {
    sigText = String(body.signature_text || '').trim().slice(0, 120);
    if (!sigText) throw badRequest('Enter your name to sign.');
  } else {
    sigDataUrl = String(body.signature_image_data || '').trim();
    if (!sigDataUrl.startsWith('data:image/png;base64,')) throw badRequest('Drawn signature must be a PNG image.');
    sigPngBytes = Buffer.from(sigDataUrl.slice('data:image/png;base64,'.length), 'base64');
    if (!sigPngBytes.length || sigPngBytes.length > MAX_DRAWN_BYTES) throw badRequest('Drawn signature is invalid or too large.');
    try { await (await PDFDocument.create()).embedPng(sigPngBytes); } catch { throw badRequest('Drawn signature is invalid or too large.'); }
  }

  const signedAtIso = new Date().toISOString();
  const certBuf = await buildAuditCertificatePdf({
    request: row,
    filename: row.filename,
    signedAtIso,
    ip,
    userAgent,
    signatureType: sigType,
    signatureText: sigText,
    signaturePngBytes: sigPngBytes,
  });

  const certId = newId();
  const certFilename = `signed-certificate-${row.id}.pdf`;
  const storageKey = path.join(row.record_type, String(row.record_id).replace(/[^\w-]/g, '_'), `${certId}-${certFilename}`);
  const where = await storage.save({ id: certId, record_type: row.record_type, record_id: row.record_id, filename: certFilename, mime: 'application/pdf', storage_key: storageKey }, certBuf);
  // Store the PDF before opening a transaction. Only the winning signer publishes it.
  try {
    await db.transaction(async (tx) => {
      // Taken in one step, so two people pressing Sign at once can't both sign.
      const taken = await tx.query(
        `UPDATE signing_requests
            SET status = 'signed',
                signed_at = $2,
                signed_ip = $3,
                signed_user_agent = $4,
                signature_type = $5,
                signature_text = $6,
                signature_image_data = $7,
                updated_at = now()
          WHERE id = $1 AND expires_at > now() AND status IN ('sent', 'viewed')
          RETURNING id`,
        [row.id, signedAtIso, ip || null, userAgent ? String(userAgent).slice(0, 300) : null, sigType, sigText, sigDataUrl],
      );
      if (!taken.rows.length) throw new HttpError(410, 'This document has already been signed.');

      await tx.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id)
         VALUES ($1,$2,$3,$4,'application/pdf',$5,$6,$7,$8,$9)`,
        [certId, row.record_type, row.record_id, certFilename, certBuf.length, where.storage, storageKey, ['signed-certificate'], where.drive_file_id],
      );
      await tx.query('UPDATE signing_requests SET certificate_attachment_id = $2 WHERE id = $1', [row.id, certId]);
      await audit(tx, {
        actor: `signer:${row.signer_email}`,
        action: 'signing_completed',
        recordType: row.record_type,
        recordId: row.record_id,
        after: { id: row.id, signature_type: sigType, document_sha256: row.document_sha256, certificate_attachment_id: certId },
      });

    });
  } catch (err) {
    // A disconnect at commit is ambiguous. Never remove a possibly published file.
    const stored = await db.query('SELECT id FROM attachments WHERE id=$1', [certId]).catch(() => null);
    if (stored && !stored.rows.length) await storage.remove({ id: certId, storage_key: storageKey, ...where });
    throw err;
  }

  return {
    status: 'signed',
    signed_at: signedAtIso,
    document_sha256: row.document_sha256,
    certificate_attachment_id: certId,
  };
}

/** Public download of the Audit Certificate PDF once signed. */
export async function getPublicSigningCertificate(db, storage, token) {
  const row = await loadSigningByToken(db, token, { allowSigned: true });
  if (row.status !== 'signed' || !row.certificate_attachment_id) throw notFound('Audit certificate is not available yet.');
  const att = (await db.query('SELECT * FROM attachments WHERE id = $1', [row.certificate_attachment_id])).rows[0];
  if (!att) throw notFound('Audit certificate file missing.');
  const buf = await readFile(await storage.localFile(att));
  return { buffer: buf, filename: att.filename, mime: 'application/pdf' };
}
