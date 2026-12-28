// Revocable, expiring, optionally passcode-protected read-only share links for broker/JV packs.
// Strictly single-entity isolated: a lender_pack link never mixes owners.
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { audit } from './audit.js';
import { forbidden } from './access.js';
import { can } from './areaRules.js';
import { clearLoginFailures, takeTry } from './auth.js';
import { HttpError, badRequest, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { lenderPack } from './lending.js';
import { packPdf } from './lenderPdf.js';
import { generateToken, hashToken } from './signing.js';

// What a manager needs to share, see or stop each kind. A property pack shows its price and value, which are Finance.
const AREAS = { lender_pack: ['finance'], deal_pack: ['deals'], property_pack: ['properties', 'finance'] };
const mayShare = (access, kind) => (AREAS[kind] || []).every((area) => can(access, area));

export function hashPasscode(passcode) {
  const p = String(passcode || '').trim();
  if (!p) return null;
  const salt = randomBytes(16).toString('hex');
  const key = scryptSync(p, salt, 32).toString('hex');
  return `${salt}:${key}`;
}

export function verifyPasscode(passcode, storedHash) {
  if (!storedHash) return true;
  const p = String(passcode || '').trim();
  if (!p) return false;
  const [salt, expectedHex] = String(storedHash).split(':');
  if (!salt || !expectedHex) return false;
  const actual = scryptSync(p, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

/** Create a revocable share link scoped to one owning entity. */
export async function createShareLink(db, input, { actor = 'owner', access } = {}) {
  const {
    entity_id,
    kind = 'lender_pack',
    record_id = null,
    title,
    recipient_name = null,
    recipient_email = null,
    passcode = '',
    allow_download = true,
    expiresInDays = 14,
  } = input || {};

  if (!entity_id) throw badRequest('entity_id is required');
  if (!Object.hasOwn(AREAS, kind)) throw badRequest('Invalid share link kind');
  if (!String(title || '').trim()) throw badRequest('title is required');
  if (access && !access.isOwner && !access.write.has(entity_id)) throw forbidden();
  if (!mayShare(access, kind)) throw forbidden();

  if (kind === 'deal_pack') {
    if (!record_id) throw badRequest('record_id is required for a deal pack link');
    const deal = (await db.query('SELECT id, entity_id FROM deals WHERE id = $1', [record_id])).rows[0];
    if (!deal || deal.entity_id !== entity_id) throw badRequest('Deal not found in this entity');
  } else if (kind === 'property_pack') {
    if (!record_id) throw badRequest('record_id is required for a property pack link');
    const prop = (await db.query('SELECT id, entity_id FROM properties WHERE id = $1', [record_id])).rows[0];
    if (!prop || prop.entity_id !== entity_id) throw badRequest('Property not found in this entity');
  }

  const id = newId();
  const rawToken = generateToken();
  const tokenHash = hashToken(rawToken);
  const passcodeHash = hashPasscode(passcode);
  const days = Math.min(Math.max(Number(expiresInDays) || 14, 1), 90);
  const expiresAt = new Date(Date.now() + days * 86400000).toISOString();

  const { rows } = await db.query(
    `INSERT INTO share_links (
       id, entity_id, kind, record_id, title, recipient_name, recipient_email,
       token_hash, passcode_hash, allow_download, expires_at, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING id, entity_id, kind, record_id, title, recipient_name, recipient_email,
               allow_download, expires_at, revoked_at, view_count, last_viewed_at, created_at`,
    [
      id, entity_id, kind, record_id || null, String(title).trim(),
      recipient_name ? String(recipient_name).trim() : null,
      recipient_email ? String(recipient_email).trim() : null,
      tokenHash, passcodeHash, Boolean(allow_download), expiresAt, actor,
    ],
  );
  const link = { ...rows[0], has_passcode: Boolean(passcodeHash) };
  await audit(db, { actor, action: 'create_share_link', recordType: 'share_link', recordId: id, after: { entity_id, kind, record_id, expires_at: expiresAt, has_passcode: link.has_passcode } });
  return { link, sharePath: `#/share/${rawToken}`, token: rawToken };
}

/** List share links visible to the caller. */
export async function listShareLinks(db, { entityId = null, kind = null, recordId = null } = {}, { access } = {}) {
  const params = [];
  const where = ['1=1'];
  if (access && !access.isOwner) {
    const ids = [...access.read];
    if (!ids.length) return [];
    params.push(ids);
    where.push(`entity_id = ANY($${params.length})`);
  }
  if (entityId) { params.push(entityId); where.push(`entity_id = $${params.length}`); }
  if (kind) { params.push(kind); where.push(`kind = $${params.length}`); }
  if (recordId) { params.push(recordId); where.push(`record_id = $${params.length}`); }

  const rows = (await db.query(
    `SELECT id, entity_id, kind, record_id, title, recipient_name, recipient_email,
            (passcode_hash IS NOT NULL) AS has_passcode, allow_download,
            expires_at, revoked_at, view_count, last_viewed_at, created_at
       FROM share_links
      WHERE ${where.join(' AND ')}
      ORDER BY created_at DESC`,
    params,
  )).rows;
  return rows.filter((row) => mayShare(access, row.kind));
}

/** Immediately revoke a share link. */
export async function revokeShareLink(db, id, { actor = 'owner', access } = {}) {
  const row = (await db.query('SELECT * FROM share_links WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Share link not found');
  if (access && !access.isOwner && !access.write.has(row.entity_id)) throw forbidden();
  if (!mayShare(access, row.kind)) throw forbidden();

  const { rows } = await db.query(
    'UPDATE share_links SET revoked_at = now() WHERE id = $1 RETURNING id, revoked_at',
    [id],
  );
  await audit(db, { actor, action: 'revoke_share_link', recordType: 'share_link', recordId: id, after: rows[0] });
  return rows[0];
}

async function loadActiveShareLink(db, token) {
  if (!token || String(token).length < 16) throw notFound('Share link not found');
  const row = (await db.query('SELECT * FROM share_links WHERE token_hash = $1', [hashToken(token)])).rows[0];
  if (!row) throw notFound('Share link not found');
  if (row.revoked_at) throw new HttpError(410, 'This share link has been revoked.');
  if (new Date(row.expires_at).getTime() < Date.now()) throw new HttpError(410, 'This share link has expired.');
  return row;
}

/** Whether this passcode opens the link. Ten guesses in 15 minutes, then it waits. */
function opens(link, passcode) {
  if (!link.passcode_hash) return true;
  if (!String(passcode || '').trim()) return false;
  const tries = `share:${link.id}`;
  if (!takeTry(tries)) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
  if (!verifyPasscode(passcode, link.passcode_hash)) return false;
  clearLoginFailures(tries);
  return true;
}

/** Resolve a public share link payload, enforcing passcode check and single-entity isolation. */
export async function getPublicSharePayload(db, token, passcode = '') {
  const link = await loadActiveShareLink(db, token);
  if (!opens(link, passcode)) {
    return {
      locked: true,
      requiresPasscode: true,
      title: link.title,
      kind: link.kind,
      expires_at: link.expires_at,
    };
  }

  await db.query(
    'UPDATE share_links SET view_count = view_count + 1, last_viewed_at = now() WHERE id = $1',
    [link.id],
  );

  const meta = {
    locked: false,
    title: link.title,
    kind: link.kind,
    recipient_name: link.recipient_name,
    allow_download: Boolean(link.allow_download),
    expires_at: link.expires_at,
  };

  if (link.kind === 'lender_pack') {
    const figures = await lenderPack(db, { at: today(), entityIds: [link.entity_id] });
    return { ...meta, data: figures };
  }

  if (link.kind === 'deal_pack') {
    const deal = (await db.query('SELECT id, entity_id, stage, data FROM deals WHERE id = $1 AND entity_id = $2', [link.record_id, link.entity_id])).rows[0];
    if (!deal) throw notFound('Shared deal not found');
    const d = deal.data || {};
    return {
      ...meta,
      data: {
        stage: deal.stage,
        address: d.address || d.name || 'Deal',
        postcode: d.postcode || null,
        askingPrice: d.askingPrice ?? null,
        offerPrice: d.offerPrice ?? null,
        refurb: d.refurbCost ?? null,
        gdv: d.arv ?? null,
        rent: d.rent ?? null,
        strategy: d.strategy || null,
      },
    };
  }

  const prop = (await db.query(
    'SELECT id, name, address, postcode, nation, tenure, status, strategy, beds, purchase_price, acquired_on FROM properties WHERE id = $1 AND entity_id = $2',
    [link.record_id, link.entity_id],
  )).rows[0];
  if (!prop) throw notFound('Shared property not found');
  const val = (await db.query('SELECT amount, valued_on, source FROM valuations WHERE property_id = $1 ORDER BY valued_on DESC LIMIT 1', [prop.id])).rows[0] || null;
  const ten = (await db.query("SELECT rent, rent_frequency, status FROM tenancies WHERE property_id = $1 AND status <> 'ended' ORDER BY start_on DESC LIMIT 1", [prop.id])).rows[0] || null;
  return { ...meta, data: { property: prop, latestValuation: val, activeTenancy: ten } };
}

/** Generate and return the PDF schedule for an active lender_pack share link. */
export async function getPublicSharePdf(db, token, passcode = '') {
  const link = await loadActiveShareLink(db, token);
  if (!opens(link, passcode)) {
    throw new HttpError(403, 'Passcode required to download this pack.');
  }
  if (!link.allow_download) throw forbidden('Downloads are disabled for this share link.');
  if (link.kind !== 'lender_pack') throw badRequest('PDF schedule export is only available for lender pack links.');
  const figures = await lenderPack(db, { at: today(), entityIds: [link.entity_id] });
  const buf = await packPdf(figures, []);
  return { buffer: Buffer.from(buf), filename: `lender-pack-${today()}.pdf` };
}
