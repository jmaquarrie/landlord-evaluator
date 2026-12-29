import { enterFirstStage } from './dealStage.js';
// Vendor outreach: letters to owners of houses you would like to buy (off-market leads).
// The app prints the letters; you post them. Nothing is sent from the app.
import { NEW_DEAL_PLAN } from '../../../src/lib/defaults.js';
import { audit } from './audit.js';
import { badRequest, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { setting } from './settings.js';

const POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const normAddress = (a, pc) => `${String(a || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}|${String(pc || '').toUpperCase().replace(/\s+/g, '')}`;

export const DEFAULT_LETTER = `{date}

{owner}
{address}
{postcode}

Dear {owner},

I am a local landlord looking to buy a house in your street. If you have ever thought about selling, I would like to talk to you.

I can buy without a chain, in the condition the house is in now, and on the timescale that suits you. There are no estate agent fees.

If this might be of interest now or in the future, please call or text me on {sender_phone} or email {sender_email}. If not, please ignore this letter and I am sorry to have troubled you.

Yours sincerely,

{sender_name}
{sender_address}`;

/** Lines of pasted text -> targets. Each line: an address with its postcode; an owner's name may follow a ";". */
export function parseTargets(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const [addrPart, ownerPart] = raw.split(';');
    const line = addrPart.trim().replace(/\s+/g, ' ');
    if (!line) continue;
    const m = line.match(POSTCODE);
    const postcode = m ? `${m[1]} ${m[2]}`.toUpperCase() : null;
    const address = (m ? line.replace(m[0], '') : line).replace(/[,\s]+$/, '').trim();
    if (!address) continue;
    out.push({ address: address.slice(0, 200), postcode, owner_name: ownerPart?.trim().slice(0, 120) || null });
  }
  return out.slice(0, 1000);
}

/** Fill a letter's {fields}. Unknown fields are left as they are so mistakes are visible. */
export function mergeLetter(letter, target, sender = {}, on = today()) {
  const date = new Date(`${on}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const fields = {
    date, owner: target.owner_name || 'The Owner', address: target.address || '', postcode: target.postcode || '',
    sender_name: sender.senderName || '', sender_phone: sender.senderPhone || '', sender_email: sender.senderEmail || '', sender_address: sender.senderAddress || '',
  };
  return String(letter || DEFAULT_LETTER).replace(/\{(\w+)\}/g, (all, k) => (k in fields ? fields[k] : all)).replace(/\n{3,}/g, '\n\n');
}

async function campaignOf(db, id) {
  const c = (await db.query('SELECT * FROM outreach_campaigns WHERE id = $1', [id])).rows[0];
  if (!c) throw notFound('Campaign not found');
  return c;
}

/** Adds targets, skipping addresses already in the campaign and any marked "do not contact" anywhere. */
export async function addTargets(db, campaignId, targets, { actor = 'user' } = {}) {
  await campaignOf(db, campaignId);
  const all = (await db.query('SELECT campaign_id, address, postcode, status FROM outreach_targets')).rows;
  const here = new Set(all.filter((t) => t.campaign_id === campaignId).map((t) => normAddress(t.address, t.postcode)));
  const blocked = new Set(all.filter((t) => t.status === 'do_not_contact').map((t) => normAddress(t.address, t.postcode)));
  const counts = { added: 0, duplicate: 0, doNotContact: 0 };
  for (const t of targets) {
    const key = normAddress(t.address, t.postcode);
    if (blocked.has(key)) { counts.doNotContact++; continue; }
    if (here.has(key)) { counts.duplicate++; continue; }
    here.add(key);
    await db.query(
      'INSERT INTO outreach_targets (id, campaign_id, address, postcode, owner_name, deal_id) VALUES ($1, $2, $3, $4, $5, $6)',
      [newId(), campaignId, t.address, t.postcode || null, t.owner_name || null, t.deal_id || null],
    );
    counts.added++;
  }
  await audit(db, { actor, action: 'outreach_add', recordType: 'outreach_campaigns', recordId: campaignId, after: counts });
  return counts;
}

/** Deals as targets (e.g. long listed or dropped ones: the owner may sell direct later). */
export async function targetsFromDeals(db, dealIds) {
  if (!Array.isArray(dealIds) || !dealIds.length) throw badRequest('dealIds must be a list');
  const rows = (await db.query('SELECT id, data FROM deals WHERE id = ANY($1)', [dealIds.slice(0, 500)])).rows;
  return rows.filter((d) => d.data?.address).map((d) => ({ address: d.data.address, postcode: d.data.postcode || null, deal_id: d.id }));
}

/** Letters due: never sent, or sent and the follow-up date has come (up to the most letters allowed). */
export async function lettersDue(db, campaignId, { on = today() } = {}) {
  const c = await campaignOf(db, campaignId);
  const cfg = (await setting(db, 'outreach')) || {};
  const max = Number(cfg.maxSends) || 3;
  const targets = (await db.query('SELECT * FROM outreach_targets WHERE campaign_id = $1 ORDER BY postcode, address', [campaignId])).rows;
  const due = targets.filter((t) => t.status === 'to_send' || (t.status === 'sent' && t.follow_up_on && t.follow_up_on <= on && t.sends < max));
  return {
    campaign: c,
    sender: { senderName: cfg.senderName, senderPhone: cfg.senderPhone, senderEmail: cfg.senderEmail, senderAddress: cfg.senderAddress },
    senderMissing: ['senderName', 'senderPhone'].filter((k) => !cfg[k]),
    letters: due.map((t) => ({ target: t, text: mergeLetter(c.letter, t, cfg, on) })),
  };
}

/** After posting: marks letters sent, sets the next letter date, logs it on linked contacts. */
export async function markSent(db, campaignId, targetIds, { on = today(), actor = 'user' } = {}) {
  await campaignOf(db, campaignId);
  const cfg = (await setting(db, 'outreach')) || {};
  const max = Number(cfg.maxSends) || 3;
  const days = Number(cfg.followUpDays) || 42;
  const rows = (await db.query('SELECT * FROM outreach_targets WHERE campaign_id = $1 AND id = ANY($2)', [campaignId, targetIds || []])).rows;
  if (rows.length) {
    const ids = [];
    const sendsList = [];
    const followUps = [];
    const actIds = [];
    const actContacts = [];
    const actSummaries = [];
    const actDeals = [];
    for (const t of rows) {
      const sends = (t.sends || 0) + 1;
      ids.push(t.id);
      sendsList.push(sends);
      followUps.push(sends < max ? addDays(on, days) : null);
      if (t.contact_id) {
        actIds.push(newId());
        actContacts.push(t.contact_id);
        actSummaries.push(`Letter ${sends} about ${t.address}`);
        actDeals.push(t.deal_id || null);
      }
    }
    await db.query(
      `UPDATE outreach_targets o
       SET status = 'sent', sends = v.sends, sent_on = $4, follow_up_on = v.follow_up, updated_at = now()
       FROM unnest($1::text[], $2::int[], $3::date[]) AS v(id, sends, follow_up)
       WHERE o.id = v.id`,
      [ids, sendsList, followUps, on],
    );
    if (actIds.length) {
      await db.query(
        `INSERT INTO contact_activities (id, contact_id, kind, direction, happened_at, summary, deal_id, created_by)
         SELECT v.id, v.contact_id, 'letter', 'out', $5, v.summary, v.deal_id, $6
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[]) AS v(id, contact_id, summary, deal_id)`,
        [actIds, actContacts, actSummaries, actDeals, `${on}T12:00:00Z`, actor],
      );
    }
  }
  await audit(db, { actor, action: 'outreach_sent', recordType: 'outreach_campaigns', recordId: campaignId, after: { count: rows.length, on } });
  return { marked: rows.length };
}

/** An owner replied and wants to talk: make (or reuse) a deal and a vendor contact, linked together. */
export async function targetToDeal(db, targetId, { actor = 'user' } = {}) {
  const t = (await db.query('SELECT * FROM outreach_targets WHERE id = $1', [targetId])).rows[0];
  if (!t) throw notFound('Target not found');
  let dealId = t.deal_id;
  if (!dealId) {
    dealId = newId();
    const day = today();
    const data = {
      id: dealId, createdAt: new Date().toISOString(), stage: 'Lead', source: 'outreach', address: t.address, postcode: t.postcode || '',
      propertyType: 'terraced', beds: 3, askingPrice: 0, purchasePrice: 0, refurbCost: 0, arv: 0, rent: 0, signals: ['off-market'],
      listedOn: day, firstSeenOn: day, lastSeenOn: day, notes: `Owner replied to a letter (${t.sends || 1} sent).${t.notes ? ` ${t.notes}` : ''}`,
      offers: [], refurbItems: [], ...NEW_DEAL_PLAN, serviceCharge: 0, nation: 'england', tenure: 'freehold', priceHistory: [],
    };
    await db.query('INSERT INTO deals (id, stage, data, owner_user_id) VALUES ($1, $2, $3, owner_user_for($4))', [dealId, 'Lead', JSON.stringify(data), actor]);
    await enterFirstStage(db,{id:dealId,stage:'Lead',data});
    await audit(db, { actor, action: 'create', recordType: 'deals', recordId: dealId, after: { source: 'outreach', address: t.address } });
  }
  let contactId = t.contact_id;
  if (!contactId && t.owner_name) {
    contactId = newId();
    await db.query("INSERT INTO contacts (id, kind, name, owner_user_id) VALUES ($1, 'Vendor', $2, owner_user_for($3))", [contactId, t.owner_name, actor]);
  }
  if (contactId) {
    const linked = (await db.query("SELECT 1 FROM record_links WHERE contact_id = $1 AND record_type = 'deal' AND record_id = $2", [contactId, dealId])).rows.length;
    if (!linked) await db.query("INSERT INTO record_links (id, contact_id, record_type, record_id, role) VALUES ($1, $2, 'deal', $3, 'Vendor')", [newId(), contactId, dealId]);
    await db.query(
      "INSERT INTO contact_activities (id, contact_id, kind, direction, summary, deal_id, created_by) VALUES ($1, $2, 'letter', 'in', $3, $4, $5)",
      [newId(), contactId, `Replied to our letter about ${t.address}`, dealId, actor],
    );
  }
  await db.query("UPDATE outreach_targets SET status = 'deal', deal_id = $2, contact_id = $3, follow_up_on = NULL, updated_at = now() WHERE id = $1", [t.id, dealId, contactId]);
  return { deal_id: dealId, contact_id: contactId };
}

/** Campaigns with counts by status and letters due. */
export async function campaignSummary(db, { on = today() } = {}) {
  const cfg = (await setting(db, 'outreach')) || {};
  const max = Number(cfg.maxSends) || 3;
  const campaigns = (await db.query('SELECT * FROM outreach_campaigns WHERE NOT archived ORDER BY created_at DESC')).rows;
  const targets = (await db.query('SELECT campaign_id, status, sends, follow_up_on FROM outreach_targets')).rows;
  return campaigns.map((c) => {
    const mine = targets.filter((t) => t.campaign_id === c.id);
    const counts = {};
    for (const t of mine) counts[t.status] = (counts[t.status] || 0) + 1;
    const due = mine.filter((t) => t.status === 'to_send' || (t.status === 'sent' && t.follow_up_on && t.follow_up_on <= on && t.sends < max)).length;
    const replies = mine.filter((t) => ['replied', 'interested', 'not_interested', 'deal'].includes(t.status)).length;
    const sent = mine.filter((t) => t.sends > 0).length;
    return { ...c, total: mine.length, counts, due, sent, replies, replyRate: sent ? Math.round((replies / sent) * 1000) / 10 : null, deals: counts.deal || 0 };
  });
}
