import { round2 } from '../../../src/lib/finance/payments.js';
// Invoices in FreeAgent, one account per owning entity. An invoice raised from a property goes to
// the FreeAgent account of the entity that owns the property on the invoice date (hard rule 1).
// The owner's click is the approval: invoices are created as Drafts in FreeAgent and nothing is
// emailed from here (mark as sent, or email it from FreeAgent). Automated callers can't create them.
// FreeAgent docs: https://dev.freeagent.com/docs/invoices, /docs/contacts, /docs/profit_and_loss
import { badRequest, HttpError, notFound } from './errors.js';
import { audit } from './audit.js';
import { newId, today } from './ids.js';
import { clientFor } from './freeagent.js';
import { ownerOn } from './records.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ITEM_TYPES = ['Services', 'Products', 'Hours', 'Days', 'Months', 'Expenses', 'Comment', ''];
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const idOf = (url) => String(url || '').split('/').pop();

const faName = (c) => c.organisation_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Unnamed';

/** Active contacts in an entity's FreeAgent account (to pick who the invoice is to). */
export async function freeagentContacts(db, cfg, entityId, { fetchImpl = fetch } = {}) {
  const client = await clientFor(db, cfg, entityId, { fetchImpl });
  const list = await client.all('/v2/contacts', 'contacts', { view: 'active', sort: 'name' });
  return list.map((c) => ({ url: c.url, name: faName(c), email: c.email || null }));
}

/** The FreeAgent contact for an app contact: same email if one exists, otherwise a new one. */
async function contactInFreeagent(db, client, contactId, { actor }) {
  const c = (await db.query('SELECT id, name, company, email FROM contacts WHERE id = $1', [contactId])).rows[0];
  if (!c) throw notFound('Contact not found');
  const email = String(c.email || '').split(/[,;\s]+/)[0]?.toLowerCase() || '';
  if (email) {
    const found = (await client.all('/v2/contacts', 'contacts', { view: 'all' })).find((x) => String(x.email || '').toLowerCase() === email);
    if (found) return { url: found.url, name: faName(found) };
  }
  const [first, ...rest] = String(c.name || '').trim().split(/\s+/);
  const body = c.company
    ? { organisation_name: c.company, first_name: first || undefined, last_name: rest.join(' ') || undefined }
    : rest.length ? { first_name: first, last_name: rest.join(' ') } : { organisation_name: c.name };
  if (email) body.email = email;
  const r = await client.post('/v2/contacts', { contact: body });
  const url = r.location || r.body?.contact?.url;
  if (!url) throw badRequest('FreeAgent did not return the new contact');
  await audit(db, { actor, action: 'freeagent-contact', recordType: 'contacts', recordId: c.id, after: { url } });
  return { url, name: c.company || c.name };
}

/** The FreeAgent contact for a name typed on an invoice: the same name, then the same email, otherwise a new one. */
async function contactNamed(client, { name, email, address }) {
  const same = (a, b) => Boolean(b) && String(a || '').trim().toLowerCase() === String(b).trim().toLowerCase();
  const list = await client.all('/v2/contacts', 'contacts', { view: 'all' });
  const found = list.find((c) => same(faName(c), name)) || list.find((c) => same(c.email, email));
  if (found) return { url: found.url, name: faName(found) };
  const [address1, address2, address3] = String(address || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const r = await client.post('/v2/contacts', { contact: { organisation_name: name, ...(email && { email }), ...(address1 && { address1 }), ...(address2 && { address2 }), ...(address3 && { address3 }) } });
  const url = r.location || r.body?.contact?.url;
  if (!url) throw badRequest('FreeAgent did not return the new contact');
  return { url, name };
}

/** A landlord's FreeAgent account needs a property on every invoice, and refuses the field from anyone else. */
async function landlordProperty(db, client, entityId, propertyId) {
  const { company_type: type } = (await db.query('SELECT company_type FROM freeagent_connections WHERE entity_id = $1', [entityId])).rows[0] || {};
  if (!/landlord/i.test(type || '')) return {};
  const ref = propertyId && (await db.query('SELECT freeagent_ref FROM properties WHERE id = $1', [propertyId])).rows[0]?.freeagent_ref;
  if (/\/properties\//.test(ref || '')) return { property: ref };
  const list = (await client.get('/v2/properties')).properties || [];
  if (list.length === 1) return { property: list[0].url };
  throw badRequest(propertyId ? 'Link this property to the one in FreeAgent first, in Settings › Finance' : 'This FreeAgent account needs a property on every invoice. Choose one of this owner’s properties.');
}

function cleanItems(items) {
  if (!Array.isArray(items) || !items.length) throw badRequest('Add at least one line');
  return items.slice(0, 100).map((it, i) => {
    const description = String(it?.description || '').trim().slice(0, 500);
    if (!description) throw badRequest(`Line ${i + 1} needs a description`);
    const type = it.item_type ?? 'Services';
    if (!ITEM_TYPES.includes(type)) throw badRequest(`Line ${i + 1}: unknown type ${type}`);
    const quantity = num(it.quantity) ?? 1;
    const price = num(it.price);
    if (type !== 'Comment' && !Number.isFinite(price)) throw badRequest(`Line ${i + 1} needs a price`);
    if (!Number.isFinite(quantity)) throw badRequest(`Line ${i + 1}: quantity must be a number`);
    const vat = num(it.sales_tax_rate);
    if (vat !== null && !Number.isFinite(vat)) throw badRequest(`Line ${i + 1}: VAT rate must be a number`);
    return { description, item_type: type, quantity, price: price ?? 0, ...(vat !== null ? { sales_tax_rate: vat } : {}) };
  });
}

/** Total of the lines, VAT included, before FreeAgent replies with its own figures. */
export function invoiceTotal(items) {
  return round2(items.reduce((s, it) => s + (it.item_type === 'Comment' ? 0 : it.quantity * it.price * (1 + (it.sales_tax_rate || 0) / 100)), 0));
}

const fromFreeagent = (inv) => ({
  status: inv.status || null,
  reference: inv.reference || null,
  total_value: num(inv.total_value),
  due_value: num(inv.due_value),
  due_on: inv.due_on || null,
  currency: inv.currency || null,
  paid_value: num(inv.paid_value),
  paid_on: inv.paid_on || null,
  written_off_on: inv.written_off_date || null,
});

/**
 * Create a Draft invoice in the FreeAgent account of the entity (or of the property's owner).
 * @param {{entity_id?, property_id?, contact_id?, to?: {name, email?, address?}, freeagent_contact?, dated_on?, payment_terms_in_days?, reference?, comments?, items}} input
 */
export async function createInvoice(db, cfg, input = {}, { actor = 'owner', fetchImpl = fetch } = {}) {
  const datedOn = input.dated_on || today();
  if (!DATE.test(datedOn)) throw badRequest('dated_on must be YYYY-MM-DD');
  let entityId = input.entity_id || null;
  if (input.property_id) {
    const owner = await ownerOn(db, input.property_id, datedOn);
    if (!owner) throw badRequest(`That property has no owner on ${datedOn}`);
    if (entityId && entityId !== owner) throw badRequest('The property belongs to another entity on that date');
    entityId = owner;
  }
  if (!entityId) throw badRequest('Choose the entity or property');
  const items = cleanItems(input.items);
  const terms = num(input.payment_terms_in_days) ?? 30;
  if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw badRequest('Payment terms must be 0 to 365 days');
  const client = await clientFor(db, cfg, entityId, { fetchImpl });

  const property = await landlordProperty(db, client, entityId, input.property_id);

  let contact;
  if (input.to?.name) contact = await contactNamed(client, input.to);
  else if (input.freeagent_contact) contact = { url: String(input.freeagent_contact), name: input.contact_name || null };
  else if (input.contact_id) contact = await contactInFreeagent(db, client, input.contact_id, { actor });
  else throw badRequest('Choose who the invoice is to');

  const body = {
    contact: contact.url,
    ...property,
    dated_on: datedOn,
    payment_terms_in_days: terms,
    ...(input.reference ? { reference: String(input.reference).slice(0, 100) } : {}),
    ...(input.comments ? { comments: String(input.comments).slice(0, 2000) } : {}),
    invoice_items: items.map((it) => ({ ...it, price: String(it.price), quantity: String(it.quantity) })),
  };
  const r = await client.post('/v2/invoices', { invoice: body });
  const inv = r.body?.invoice || {};
  const url = inv.url || r.location;
  if (!url) throw badRequest('FreeAgent did not return the new invoice');
  const row = (await db.query(
    `INSERT INTO invoices (id, entity_id, property_id, contact_id, freeagent_url, freeagent_contact, contact_name, reference, dated_on, due_on,
       payment_terms_in_days, status, total_value, due_value, currency, items, comments, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
    [newId(), entityId, input.property_id || null, input.contact_id || null, url, contact.url, contact.name, inv.reference || input.reference || null,
      datedOn, inv.due_on || null, terms, inv.status || 'Draft', num(inv.total_value) ?? invoiceTotal(items), num(inv.due_value), inv.currency || null,
      JSON.stringify(items), input.comments || null, actor],
  )).rows[0];
  await audit(db, { actor, action: 'freeagent-invoice', recordType: 'invoices', recordId: row.id, after: { entity_id: entityId, url, total: row.total_value } });
  return row;
}

/** FreeAgent says whether an invoice we sent there is paid (decision 233). */
async function settle(db, inv, actor) {
  const [from, to] = ['Paid', 'Overpaid'].includes(inv.status) ? ['issued', 'paid']
    : ['Draft', 'Scheduled To Email', 'Open', 'Overdue', 'Written-off', 'Part written-off'].includes(inv.status) ? ['paid', 'issued'] : [];
  if (!to) return;
  const { rows } = await db.query(
    `UPDATE sales_invoices SET status = $3, paid_on = $4, updated_at = now()
      WHERE status = $2 AND freeagent_invoice_id = (SELECT id FROM invoices WHERE freeagent_url = $1) RETURNING id, number, status, paid_on`,
    [inv.url, from, to, to === 'paid' ? inv.paid_on || today() : null]);
  for (const r of rows) await audit(db, { actor, action: to === 'paid' ? 'paid' : 'unpaid', recordType: 'sales_invoices', recordId: r.id, after: { ...r, from: 'freeagent' } });
}

const contactName = async (client, url) => { try { return faName((await client.get(url)).contact || {}); } catch { return null; } };

/** Brings one kept copy up to date with what FreeAgent sent, and the invoice it came from if it is one of ours. */
export async function refreshCopy(db, client, existing, inv, { actor }) {
  const f = fromFreeagent(inv);
  const items = Array.isArray(inv.invoice_items) ? inv.invoice_items.map((it) => ({ description: it.description, item_type: it.item_type, quantity: num(it.quantity), price: num(it.price), sales_tax_rate: num(it.sales_tax_rate) })) : null;
  const moved = inv.contact && inv.contact !== existing.freeagent_contact;
  const name = moved ? await contactName(client, inv.contact) : null;
  await db.query(
    `UPDATE invoices SET status = $2, reference = $3, total_value = $4, due_value = $5, due_on = $6, currency = $7, dated_on = coalesce($8, dated_on), items = coalesce($9::jsonb, items),
        paid_value = $10, paid_on = $11, written_off_on = $12, freeagent_contact = coalesce($13, freeagent_contact), contact_name = coalesce($14, contact_name), removed_at = NULL, updated_at = now()
      WHERE id = $1`,
    [existing.id, f.status, f.reference, f.total_value, f.due_value, f.due_on, f.currency, inv.dated_on || null, items && JSON.stringify(items), f.paid_value, f.paid_on, f.written_off_on, inv.contact || null, name]);
  await settle(db, { ...inv, url: existing.freeagent_url }, actor);
}

/** Notes that a kept invoice is no longer in FreeAgent. */
export async function markRemoved(db, row, { actor }) {
  await db.query('UPDATE invoices SET removed_at = now(), updated_at = now() WHERE id = $1 AND removed_at IS NULL', [row.id]);
  await audit(db, { actor, action: 'freeagent-invoice-gone', recordType: 'invoices', recordId: row.id, before: { status: row.status, reference: row.reference } });
}

/** Read every invoice in an entity's FreeAgent account and refresh the copies here. */
export async function syncInvoices(db, cfg, entityId, { fetchImpl = fetch, actor = 'owner' } = {}) {
  const client = await clientFor(db, cfg, entityId, { fetchImpl });
  // Read first: one made here while FreeAgent is answering isn't missing from its answer.
  const kept = new Map((await db.query('SELECT id, freeagent_url, freeagent_contact, status, reference, removed_at FROM invoices WHERE entity_id = $1 AND freeagent_url IS NOT NULL', [entityId])).rows.map((r) => [r.freeagent_url, r]));
  const list = (await client.all('/v2/invoices', 'invoices', { view: 'all', nested_invoice_items: 'true' })).filter((inv) => inv.url);
  const names = new Map();
  let added = 0;
  for (const inv of list) {
    const existing = kept.get(inv.url) || (await db.query('SELECT id, freeagent_url, freeagent_contact FROM invoices WHERE freeagent_url = $1', [inv.url])).rows[0];
    if (existing) {
      await refreshCopy(db, client, existing, inv, { actor });
      continue;
    }
    if (inv.contact && !names.has(inv.contact)) names.set(inv.contact, await contactName(client, inv.contact));
    const f = fromFreeagent(inv);
    const items = (inv.invoice_items || []).map((it) => ({ description: it.description, item_type: it.item_type, quantity: num(it.quantity), price: num(it.price), sales_tax_rate: num(it.sales_tax_rate) }));
    await db.query(
      `INSERT INTO invoices (id, entity_id, freeagent_url, freeagent_contact, contact_name, reference, dated_on, due_on, payment_terms_in_days,
         status, total_value, due_value, currency, items, comments, paid_value, paid_on, written_off_on, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'freeagent') ON CONFLICT (freeagent_url) DO NOTHING`,
      [newId(), entityId, inv.url, inv.contact || null, names.get(inv.contact) || null, f.reference, inv.dated_on || today(), f.due_on,
        num(inv.payment_terms_in_days) ?? 30, f.status, f.total_value, f.due_value, f.currency, JSON.stringify(items), inv.comments || null, f.paid_value, f.paid_on, f.written_off_on],
    );
    added++;
  }
  // Not in the list: ask for it by itself, and only believe a plain "not found".
  const seen = new Set(list.map((inv) => inv.url));
  let removed = 0;
  for (const row of kept.values()) {
    if (seen.has(row.freeagent_url) || row.removed_at) continue;
    try {
      const { invoice } = await client.get(row.freeagent_url);
      if (invoice) await refreshCopy(db, client, row, invoice, { actor });
    } catch (err) {
      if (err.upstream !== 404) throw err;
      await markRemoved(db, row, { actor });
      removed++;
    }
  }
  if (added || actor !== 'autopilot') await audit(db, { actor, action: 'freeagent-invoice-sync', recordType: 'entity', recordId: entityId, after: { invoices: list.length, added, removed } });
  return { entity_id: entityId, invoices: list.length, added, removed };
}

/** The invoices part of a routine sync. The bank lines are already saved, so a fault here is reported and doesn't undo them. */
export async function syncInvoicesToo(db, cfg, entityId, options) {
  try { return { invoices: await syncInvoices(db, cfg, entityId, options) }; } catch (err) {
    if (!(err instanceof HttpError)) console.error('invoices from FreeAgent', err);
    return { invoices_error: err instanceof HttpError ? err.message : 'FreeAgent’s invoices could not be read' };
  }
}

/** Mark a Draft as sent in FreeAgent (you sent it yourself, or will from FreeAgent). */
export async function markInvoiceSent(db, cfg, id, { fetchImpl = fetch, actor = 'owner' } = {}) {
  const row = (await db.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Invoice not found');
  const client = await clientFor(db, cfg, row.entity_id, { fetchImpl });
  await client.put(`${row.freeagent_url}/transitions/mark_as_sent`);
  const inv = (await client.get(row.freeagent_url)).invoice || {};
  const f = fromFreeagent(inv);
  const out = (await db.query(
    'UPDATE invoices SET status = $2, due_value = $3, due_on = coalesce($4, due_on), reference = coalesce($5, reference), updated_at = now() WHERE id = $1 RETURNING *',
    [id, f.status || 'Open', f.due_value, f.due_on, f.reference],
  )).rows[0];
  await audit(db, { actor, action: 'freeagent-invoice-sent', recordType: 'invoices', recordId: id, before: { status: row.status }, after: { status: out.status } });
  return out;
}

/** Invoices kept here, newest first, with a link into FreeAgent. */
export async function listInvoices(db, { entityId = null, propertyId = null, contactId = null, limit = 200 } = {}) {
  const where = [];
  const params = [];
  if (entityId) where.push(`i.entity_id = $${params.push(entityId)}`);
  if (propertyId) where.push(`i.property_id = $${params.push(propertyId)}`);
  if (contactId) where.push(`i.contact_id = $${params.push(contactId)}`);
  params.push(Math.min(1000, Number(limit) || 200));
  const rows = (await db.query(
    `SELECT i.*, (SELECT s.id FROM sales_invoices s WHERE s.freeagent_invoice_id = i.id LIMIT 1) AS sales_invoice_id, p.name AS property_name, f.subdomain, f.environment,
            (SELECT json_agg(json_build_object('id',a.id,'filename',a.filename)) FROM attachments a
             WHERE a.email_id=i.source_email_id AND (i.source_attachment_id IS NULL OR a.id=i.source_attachment_id)) AS files
       FROM invoices i
       LEFT JOIN properties p ON p.id = i.property_id LEFT JOIN freeagent_connections f ON f.entity_id = i.entity_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY i.dated_on DESC, i.created_at DESC LIMIT $${params.length}`,
    params,
  )).rows;
  return rows.map(({ subdomain, environment, ...r }) => ({
    ...r,
    web_url: subdomain && r.freeagent_url ? `https://${subdomain}.${environment === 'sandbox' ? 'sandbox.' : ''}freeagent.com/invoices/${idOf(r.freeagent_url)}` : null,
  }));
}

/** Link an invoice to a property (one the entity owned on the invoice date) or clear it. */
export async function linkInvoice(db, id, { property_id }, { actor = 'owner' } = {}) {
  const row = (await db.query('SELECT * FROM invoices WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Invoice not found');
  if (property_id && (await ownerOn(db, property_id, row.dated_on)) !== row.entity_id) throw badRequest('That property belonged to another entity on the invoice date');
  const out = (await db.query('UPDATE invoices SET property_id = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, property_id || null])).rows[0];
  await audit(db, { actor, action: 'update', recordType: 'invoices', recordId: id, before: { property_id: row.property_id }, after: { property_id: out.property_id } });
  return out;
}

/** Profit and loss summary straight from an entity's FreeAgent account (12 months at most). */
export async function freeagentPnl(db, cfg, entityId, { from = null, to = null, fetchImpl = fetch } = {}) {
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) throw badRequest('Dates must be YYYY-MM-DD');
  const client = await clientFor(db, cfg, entityId, { fetchImpl });
  const s = (await client.get('/v2/accounting/profit_and_loss/summary', { from_date: from, to_date: to })).profit_and_loss_summary || {};
  const conn = (await db.query('SELECT company_name FROM freeagent_connections WHERE entity_id = $1', [entityId])).rows[0];
  return {
    entity_id: entityId,
    account: conn?.company_name || null,
    from: s.from || from,
    to: s.to || to,
    income: num(s.income),
    expenses: num(s.expenses),
    operating_profit: num(s.operating_profit),
    less: (s.less || []).map((x) => ({ title: x.title, total: num(x.total) })),
    retained_profit: num(s.retained_profit),
    fetched_at: new Date().toISOString(),
  };
}
