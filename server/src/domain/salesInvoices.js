// Invoices you send, from a person or from an owner (decision 233). Each sender has its own details and run of numbers.
// A draft can be changed or deleted. Issuing uses up the number, keeps the sender's details as they were and saves the PDF;
// after that it can only be marked paid, or made void and copied. FreeAgent is a choice for each sender.
import path from 'node:path';
import { addDays, copyDiffers, invoiceNeeds, invoiceNumber, invoiceTotals, num, numberInRun, pdfName, pounds, settledThere, suggestPrefix, undoStep } from '../../../src/lib/invoiceDoc.js';
import { audit } from './audit.js';
import { badRequest, conflict, HttpError, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { invoicePdf } from './invoicePdf.js';
import { clientFor } from './freeagent.js';
import { createInvoice, markRemoved, refreshCopy, syncInvoices } from './invoices.js';
import { ownerOn } from './records.js';

const TYPE = 'sales_invoices';

// Advance only after creating the draft. The original issue date anchors month ends.
export async function repeatDue(db) {
  const due = await db.query("SELECT id FROM sales_invoices WHERE next_repeat <= $1 AND status IN ('issued','paid') ORDER BY next_repeat LIMIT 100",[today()]);
  for (const {id} of due.rows) {
    try {
      await db.transaction(async tx=>{
        const row = (await tx.query("SELECT * FROM sales_invoices WHERE id=$1 AND next_repeat <= $2 AND status IN ('issued','paid') FOR UPDATE SKIP LOCKED",[id,today()])).rows[0];
        if (!row) return;
        const actor = row.created_by;
        const draft = await createDraft(tx,{...row,number:null,dated_on:row.next_repeat,supplied_on:null,repeat_months:0},{actor});
        await tx.query('UPDATE sales_invoices SET series_id=$2, occurrence=$3 WHERE id=$1',[draft.id,id,row.next_repeat]);
        await tx.query(`UPDATE sales_invoices SET repeat_error=NULL, next_repeat=(dated_on + make_interval(months =>
          (extract(year from next_repeat)::int-extract(year from dated_on)::int)*12
          + extract(month from next_repeat)::int-extract(month from dated_on)::int + repeat_months))::date WHERE id=$1`,[id]);
      });
    } catch {
      await db.query("UPDATE sales_invoices SET repeat_error='Check sender and invoice details before repeating' WHERE id=$1 AND next_repeat <= $2",[id,today()]);
    }
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clean = (v, n = 200) => String(v ?? '').replace(/\r\n?/g, '\n').trim().slice(0, n);
const oneLine = (v, n = 200) => clean(v, n).replace(/\s+/g, ' ');
const orNull = (v) => v || null;
const NO_ACCOUNT = 'Choose a FreeAgent account for this sender in Settings › Finance first';

// ----- Senders -----

/** FreeAgent accounts a sender may use: an owner's own, or for a person the account of a sole owner that is them. */
async function accountsFor(db, { entity_id, person_id }) {
  return (await db.query(
    `SELECT f.entity_id AS id, e.name FROM freeagent_connections f JOIN entities e ON e.id = f.entity_id
      WHERE e.id = $1 OR (e.kind = 'sole' AND EXISTS (SELECT 1 FROM entity_shares s WHERE s.entity_id = e.id AND s.person_id = $2
        AND s.effective_from <= $3 AND (s.effective_to IS NULL OR s.effective_to >= $3)))
      ORDER BY e.name`, [entity_id || null, person_id || null, today()],
  )).rows;
}

/** Everyone an invoice can be from. One with no `id` hasn't been set up yet and carries what we already know, which takes the Owners area to see. */
export async function listSenders(db, { owners = true } = {}) {
  const [saved, entities, people] = await Promise.all([
    db.query('SELECT * FROM invoice_senders ORDER BY name'),
    db.query('SELECT id, name, kind, company_number FROM entities WHERE archived_at IS NULL ORDER BY name'),
    db.query('SELECT id, name, email, phone FROM people ORDER BY name'),
  ]);
  const taken = saved.rows.map((s) => s.prefix);
  const start = (known) => {
    const prefix = suggestPrefix(known.name, taken);
    taken.push(prefix);
    return { id: null, address: '', email: null, phone: null, company_number: null, account_name: null, sort_code: null, account_number: null, next_number: 1, terms_days: 14, vat_registered: false, vat_number: null, freeagent_entity_id: null, ...known, prefix };
  };
  const all = !owners ? saved.rows : [
    ...saved.rows,
    ...entities.rows.filter((e) => !saved.rows.some((s) => s.entity_id === e.id)).map((e) => start({ entity_id: e.id, person_id: null, name: e.name, company_number: ['ltd_company', 'llp'].includes(e.kind) ? e.company_number : null })),
    ...people.rows.filter((p) => !saved.rows.some((s) => s.person_id === p.id)).map((p) => start({ entity_id: null, person_id: p.id, name: p.name, email: p.email, phone: p.phone })),
  ];
  return Promise.all(all.map(async (s) => ({ ...s, kind: s.person_id ? 'person' : 'entity', accounts: await accountsFor(db, s) })));
}

/** Set up or change a sender, named by the owner or person it is. */
export async function saveSender(db, body = {}, { actor }) {
  const entity_id = body.entity_id || null;
  const person_id = body.person_id || null;
  if (Boolean(entity_id) === Boolean(person_id)) throw badRequest('Choose one owner or one person');
  const name = oneLine(body.name);
  if (!name) throw badRequest('Enter the name to print on invoices');
  const prefix = oneLine(body.prefix, 20).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9/-]{0,9}$/.test(prefix) || prefix.endsWith('-')) throw badRequest('Numbers can start with up to 10 letters and figures, such as SH');
  const next = Number(body.next_number ?? 1);
  if (!Number.isInteger(next) || next < 1 || next > 99999999) throw badRequest('The next number must be 1 or more');
  const terms = Number(body.terms_days ?? 14);
  if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw badRequest('Days to pay must be 0 to 365');
  const digits = (v) => String(v || '').replace(/[\s-]/g, '');
  const sort = digits(body.sort_code);
  const account = digits(body.account_number);
  if (sort && !/^\d{6}$/.test(sort)) throw badRequest('A sort code has 6 figures');
  if (account && !/^\d{6,10}$/.test(account)) throw badRequest('An account number usually has 8 figures');
  if (Boolean(sort) !== Boolean(account)) throw badRequest('Enter both the sort code and the account number');
  const freeagent = body.freeagent_entity_id || null;
  if (freeagent && !(await accountsFor(db, { entity_id, person_id })).some((a) => a.id === freeagent)) throw badRequest('Invoices can only go to this sender’s own FreeAgent account');
  const row = {
    name, address: clean(body.address, 500), email: orNull(oneLine(body.email)), phone: orNull(oneLine(body.phone, 40)), company_number: orNull(oneLine(body.company_number, 20)),
    account_name: orNull(oneLine(body.account_name)), sort_code: sort ? sort.match(/../g).join('-') : null, account_number: orNull(account), prefix, next_number: next, terms_days: terms,
    vat_registered: body.vat_registered === true, vat_number: orNull(oneLine(body.vat_number, 20)), freeagent_entity_id: freeagent,
  };
  const clash = (await db.query('SELECT name FROM invoice_senders WHERE lower(prefix) = lower($1) AND entity_id IS DISTINCT FROM $2 AND person_id IS DISTINCT FROM $3', [prefix, entity_id || '', person_id || ''])).rows[0];
  if (clash) throw conflict(`${clash.name} already uses ${prefix}. Choose another start for these numbers.`);
  const col = entity_id ? 'entity_id' : 'person_id';
  const before = (await db.query(`SELECT * FROM invoice_senders WHERE ${col} = $1`, [entity_id || person_id])).rows[0] || null;
  const keys = Object.keys(row);
  const out = before
    ? (await db.query(`UPDATE invoice_senders SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, [before.id, ...Object.values(row)])).rows[0]
    : (await db.query(`INSERT INTO invoice_senders (id, entity_id, person_id, ${keys.join(', ')}) VALUES ($1, $2, $3, ${keys.map((_, i) => `$${i + 4}`).join(', ')}) RETURNING *`, [newId(), entity_id, person_id, ...Object.values(row)])).rows[0];
  await audit(db, { actor, action: before ? 'update' : 'create', recordType: 'invoice_senders', recordId: out.id, before, after: out });
  return (await listSenders(db)).find((s) => s.id === out.id);
}

// ----- Who an invoice is to -----

/** Contacts, companies, your own owners and names typed before, each with the address last used for them. */
export async function recipients(db, { contacts: seesContacts = true } = {}) {
  const [past, contacts, companies, entities] = await Promise.all([
    db.query(`SELECT DISTINCT ON (lower(to_name)) to_name, to_address, to_email, contact_id, company_id, to_entity_id FROM sales_invoices
               WHERE to_name <> '' ORDER BY lower(to_name), (to_address <> '') DESC, updated_at DESC`),
    db.query(`SELECT c.id, c.name, c.company, c.email, co.address, co.name AS company_name FROM contacts c LEFT JOIN companies co ON co.id = c.company_id AND co.deleted_at IS NULL
               WHERE c.deleted_at IS NULL ORDER BY c.name LIMIT 5000`),
    db.query('SELECT id, name, email, address FROM companies WHERE deleted_at IS NULL ORDER BY name LIMIT 5000'),
    db.query('SELECT e.id, e.name, s.name AS sender_name, s.address, s.email FROM entities e LEFT JOIN invoice_senders s ON s.entity_id = e.id WHERE e.archived_at IS NULL ORDER BY e.name'),
  ]);
  const firstEmail = (v) => (seesContacts ? String(v || '').split(/[,;\s]+/)[0] : '');
  const last = (col, id) => { const p = past.rows.find((r) => r[col] === id); return p ? { name: p.to_name, address: p.to_address, email: p.to_email || '' } : {}; };
  return [
    ...past.rows.filter((r) => !r.contact_id && !r.company_id && !r.to_entity_id).map((r) => ({ key: `name:${r.to_name}`, group: 'Invoiced before', label: r.to_name, name: r.to_name, address: r.to_address, email: r.to_email || '' })),
    ...entities.rows.map((e) => ({ key: `entity:${e.id}`, group: 'Your owners', label: e.name, to_entity_id: e.id, name: e.sender_name || e.name, address: e.address || '', email: e.email || '', ...last('to_entity_id', e.id) })),
    ...companies.rows.map((c) => ({ key: `company:${c.id}`, group: 'Companies', label: c.name, company_id: c.id, name: c.name, address: seesContacts ? c.address || '' : '', email: firstEmail(c.email), ...last('company_id', c.id) })),
    ...contacts.rows.map((c) => ({ key: `contact:${c.id}`, group: 'Contacts', label: c.company ? `${c.name} · ${c.company}` : c.name, contact_id: c.id, name: c.company_name || c.company || c.name, address: seesContacts ? c.address || '' : '', email: firstEmail(c.email), ...last('contact_id', c.id) })),
  ];
}

// ----- Invoices -----

const SELECT = `SELECT s.*, i.status AS freeagent_status, i.freeagent_url, row_to_json(i) AS copy, f.subdomain, f.environment, p.name AS property_name,
    n.name AS sender_name, n.entity_id AS sender_entity_id, n.person_id AS sender_person_id, n.freeagent_entity_id,
    bt.description AS bank_transaction_description, bt.amount AS bank_transaction_amount, bt.dated_on AS bank_transaction_date,
    ba.name AS bank_account_name, bte.name AS bank_entity_name
  FROM sales_invoices s JOIN invoice_senders n ON n.id = s.sender_id LEFT JOIN properties p ON p.id = s.property_id
  LEFT JOIN invoices i ON i.id = s.freeagent_invoice_id LEFT JOIN freeagent_connections f ON f.entity_id = i.entity_id
  LEFT JOIN bank_transactions bt ON bt.id = s.bank_transaction_id LEFT JOIN bank_accounts ba ON ba.id = bt.bank_account_id LEFT JOIN entities bte ON bte.id = bt.entity_id`;
const shown = ({ subdomain, environment, freeagent_url, copy, ...r }) => ({
  ...r,
  ...(copy && {
    freeagent_removed: Boolean(copy.removed_at), freeagent_total: num(copy.total_value), freeagent_paid: num(copy.paid_value), freeagent_due: copy.due_value === null ? null : num(copy.due_value), written_off_on: copy.written_off_on,
    freeagent_differs: copy.removed_at || r.status === 'void' ? [] : copyDiffers(r, copy), freeagent_undo: r.status === 'void' && !copy.removed_at ? undoStep(copy, today()) : null,
  }),
  freeagent_link: subdomain && freeagent_url && !copy?.removed_at ? `https://${subdomain}.${environment === 'sandbox' ? 'sandbox.' : ''}freeagent.com/invoices/${freeagent_url.split('/').pop()}` : null,
});

/** Newest first. An owner's list also has the invoices of the sole owner's person, when they go to that owner's books. */
export async function listSales(db, { entityId = null, propertyId = null, contactId = null } = {}) {
  const params = [];
  const where = [];
  if (entityId) { const p = `$${params.push(entityId)}`; where.push(`(n.entity_id = ${p} OR n.freeagent_entity_id = ${p})`); }
  if (propertyId) where.push(`s.property_id = $${params.push(propertyId)}`);
  if (contactId) where.push(`s.contact_id = $${params.push(contactId)}`);
  return (await db.query(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.dated_on DESC, s.created_at DESC LIMIT 2000`, params)).rows.map(shown);
}

export async function getSale(db, id) {
  const row = (await db.query(`${SELECT} WHERE s.id = $1`, [id])).rows[0];
  if (!row) throw notFound('Invoice not found');
  return shown(row);
}

const locked = async (tx, id) => {
  const row = (await tx.query('SELECT * FROM sales_invoices WHERE id = $1 FOR UPDATE', [id])).rows[0];
  if (!row) throw notFound('Invoice not found');
  return row;
};

function cleanLines(list) {
  if (!Array.isArray(list)) return [];
  const figure = (v, what, i) => {
    const s = String(v ?? '').replace(/[£,\s]/g, '');
    if (!s) return '';
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(s) || Math.abs(Number(s)) > 9999999) throw badRequest(`Line ${i + 1}: the ${what} must be a number`);
    return s;
  };
  return list.slice(0, 100).map((l, i) => ({
    description: oneLine(l?.description, 500), quantity: figure(l?.quantity ?? '1', 'quantity', i), price: figure(l?.price, 'price', i),
    ...(l?.vat_rate !== undefined && l.vat_rate !== '' ? { vat_rate: String(Math.min(100, Math.max(0, num(l.vat_rate)))) } : {}),
  }));
}

/** What a draft holds, checked and with its sums done. Gaps are fine until it is issued. */
async function draftFrom(db, input) {
  const sender = (await db.query('SELECT * FROM invoice_senders WHERE id = $1', [input.sender_id || ''])).rows[0];
  if (!sender) throw badRequest('Choose who the invoice is from');
  const dated = input.dated_on || today();
  if (!DATE.test(dated) || (input.supplied_on && !DATE.test(input.supplied_on))) throw badRequest('Dates must be YYYY-MM-DD');
  const terms = Number(input.terms_days ?? sender.terms_days);
  if (!Number.isInteger(terms) || terms < 0 || terms > 365) throw badRequest('Days to pay must be 0 to 365');
  const number = oneLine(input.number, 40);
  const lines = cleanLines(input.lines);
  const { net, vat, total } = invoiceTotals(lines, sender.vat_registered);
  if (Math.abs(total) > 9999999) throw badRequest('That total is too large');
  return {
    sender_id: sender.id, number: orNull(number), contact_id: orNull(input.contact_id), company_id: orNull(input.company_id), to_entity_id: orNull(input.to_entity_id),
    to_name: oneLine(input.to_name), to_address: clean(input.to_address, 500), to_email: orNull(oneLine(input.to_email)), property_id: orNull(input.property_id),
    repeat_months: [1,3,12].includes(input.repeat_months) && !input.series_id ? input.repeat_months : 0,
    dated_on: dated, supplied_on: orNull(input.supplied_on), terms_days: terms, due_on: addDays(dated, terms), lines: JSON.stringify(lines), message: orNull(clean(input.message, 2000)), net, vat, total,
    purpose: orNull(clean(input.purpose, 2000)), pay_note: orNull(clean(input.pay_note, 1000)),
  };
}

export async function createDraft(db, input = {}, { actor }) {
  const d = await draftFrom(db, input);
  const keys = Object.keys(d);
  const id = newId();
  const row = (await db.query(`INSERT INTO sales_invoices (id, created_by, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING *`, [id, actor, ...Object.values(d)])).rows[0];
  await audit(db, { actor, action: 'create', recordType: TYPE, recordId: id, after: row });
  return getSale(db, id);
}

/** Saves the whole draft. The editor sends all of it each time. */
export async function saveDraft(db, id, input = {}, { actor }) {
  await db.transaction(async (tx) => {
    const before = await locked(tx, id);
    if (before.status !== 'draft') throw conflict('This invoice has been issued, so it can’t be changed. Make it void and copy it instead.');
    const d = await draftFrom(tx, input);
    const after = (await tx.query(`UPDATE sales_invoices SET ${Object.keys(d).map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, [id, ...Object.values(d)])).rows[0];
    const same = JSON.stringify({ ...before, updated_at: 0 }) === JSON.stringify({ ...after, updated_at: 0 });
    if (!same) await audit(tx, { actor, action: 'update', recordType: TYPE, recordId: id, before, after });
  });
  return getSale(db, id);
}

export async function removeDraft(db, id, { actor }) {
  await db.transaction(async (tx) => {
    const before = await locked(tx, id);
    if (before.status !== 'draft') throw conflict('Only a draft can be deleted. Make this one void instead, so its number is still accounted for.');
    await tx.query('DELETE FROM sales_invoices WHERE id = $1', [id]);
    await audit(tx, { actor, action: 'delete', recordType: TYPE, recordId: id, before });
  });
  return { ok: true };
}

/** Gives a draft its number and locks it. The PDF and FreeAgent come after, and neither can undo it. */
export async function issue(db, id, { freeagent = false } = {}, { actor, storage, cfg, fetchImpl }) {
  await db.transaction(async (tx) => {
    const before = await locked(tx, id);
    if (before.status !== 'draft') throw conflict('This invoice has already been issued');
    const sender = (await tx.query('SELECT * FROM invoice_senders WHERE id = $1 FOR UPDATE', [before.sender_id])).rows[0];
    if (freeagent && !sender.freeagent_entity_id) throw badRequest(NO_ACCOUNT);
    const needs = invoiceNeeds(before, sender);
    if (needs.length) throw badRequest(`Add ${needs.join(', ')}`);
    const used = async (n) => (await tx.query("SELECT 1 FROM sales_invoices WHERE sender_id = $1 AND lower(number) = lower($2) AND status <> 'draft'", [sender.id, n])).rows.length > 0;
    let number = before.number;
    if (number && await used(number)) throw conflict(`${sender.name} already has an invoice numbered ${number}`);
    let next = sender.next_number;
    if (!number) {
      while (await used(invoiceNumber(sender.prefix, next))) next++;
      number = invoiceNumber(sender.prefix, next);
    }
    const at = numberInRun(number, sender.prefix);
    if (at !== null && at >= sender.next_number) await tx.query('UPDATE invoice_senders SET next_number = $2, updated_at = now() WHERE id = $1', [sender.id, at + 1]);
    const lines = before.lines.filter((l) => l.description || num(l.price));
    const { net, vat, total } = invoiceTotals(lines, sender.vat_registered);
    const { id: _id, entity_id: _e, person_id: _p, prefix: _x, next_number: _n, terms_days: _t, created_at: _c, updated_at: _u, freeagent_entity_id: _f, ...details } = sender;
    const after = (await tx.query(
      `UPDATE sales_invoices SET status = 'issued',
          next_repeat = CASE WHEN repeat_months>0 THEN (dated_on + make_interval(months=>repeat_months))::date END,
          series_id = CASE WHEN repeat_months>0 THEN id ELSE series_id END, number = $2, sender = $3, issued_at = now(), supplied_on = coalesce(supplied_on, dated_on), lines = $4, net = $5, vat = $6, total = $7, updated_at = now()
        WHERE id = $1 RETURNING *`, [id, number, JSON.stringify(details), JSON.stringify(lines), net, vat, total])).rows[0];
    await audit(tx, { actor, action: 'issue', recordType: TYPE, recordId: id, before, after });
  });
  await invoiceFile(db, id, { actor, storage }).catch(() => null); // made again when it is next asked for
  if (freeagent) await toFreeagent(db, id, { actor, cfg, fetchImpl });
  return getSale(db, id);
}

const making = new Map();
/** The saved PDF of an issued invoice, as an attachments row, made if there isn't one. */
export function invoiceFile(db, id, options) {
  if (!making.has(id)) making.set(id, makeFile(db, id, options).finally(() => making.delete(id)));
  return making.get(id);
}
async function makeFile(db, id, { actor, storage }) {
  const row = (await db.query('SELECT * FROM sales_invoices WHERE id = $1', [id])).rows[0];
  if (!row) throw notFound('Invoice not found');
  if (row.status === 'draft') throw badRequest('Issue the invoice first, so it has a number');
  if (row.attachment_id) {
    const file = (await db.query('SELECT * FROM attachments WHERE id = $1', [row.attachment_id])).rows[0];
    if (file && await storage.localFile(file).then(() => true, () => false)) return file;
  }
  const buf = await invoicePdf({ ...row, status: 'issued' }, row.sender);
  const file = { id: newId(), record_type: 'sales_invoice', record_id: id, filename: pdfName(row), mime: 'application/pdf' };
  file.storage_key = path.join('sales_invoice', id, `${file.id}-invoice.pdf`);
  const where = await storage.save(file, buf);
  const saved = (await db.query(
    `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [file.id, file.record_type, id, file.filename, file.mime, buf.length, where.storage, file.storage_key, ['invoice'], where.drive_file_id])).rows[0];
  await db.query('UPDATE sales_invoices SET attachment_id = $2 WHERE id = $1', [id, file.id]);
  await audit(db, { actor, action: 'attach', recordType: TYPE, recordId: id, after: { id: file.id, filename: file.filename } });
  return saved;
}

/** Paid, or not after all, for invoices FreeAgent doesn't have. */
export async function setPaid(db, id, { paid_on = today(), paid = true, bank_transaction_id = null } = {}, { actor }) {
  if (paid && !DATE.test(paid_on || '')) throw badRequest('Enter the date it was paid');
  const txId = paid && bank_transaction_id ? String(bank_transaction_id).trim() : null;
  await db.transaction(async (tx) => {
    const before = await locked(tx, id);
    if (before.status !== (paid ? 'issued' : 'paid')) throw conflict(paid ? 'Only an issued invoice can be marked paid' : 'This invoice isn’t marked paid');
    if (before.freeagent_invoice_id && !(await tx.query('SELECT removed_at FROM invoices WHERE id = $1', [before.freeagent_invoice_id])).rows[0]?.removed_at) throw conflict('FreeAgent says when this one is paid. Explain the payment there, then press Refresh.');
    if (txId) {
      const exists = (await tx.query('SELECT id FROM bank_transactions WHERE id = $1', [txId])).rows[0];
      if (!exists) throw badRequest('Bank transaction not found');
    }
    const after = (await tx.query(
      'UPDATE sales_invoices SET status = $2, paid_on = $3, bank_transaction_id = $4, updated_at = now() WHERE id = $1 RETURNING *',
      [id, paid ? 'paid' : 'issued', paid ? paid_on : null, paid ? txId : null],
    )).rows[0];
    await audit(tx, { actor, action: paid ? 'paid' : 'unpaid', recordType: TYPE, recordId: id, before, after });
  });
  return getSale(db, id);
}

export async function makeVoid(db, id, { reason, freeagent = null } = {}, { actor, cfg, fetchImpl }) {
  await db.transaction(async (tx) => {
    const before = await locked(tx, id);
    if (before.status !== 'issued') throw conflict(before.status === 'paid' ? 'This invoice is paid. Mark it unpaid first.' : `This invoice is ${before.status === 'draft' ? 'a draft, so delete it' : 'already void'}`);
    const paid = num((await tx.query('SELECT paid_value FROM invoices WHERE id = $1 AND removed_at IS NULL', [before.freeagent_invoice_id])).rows[0]?.paid_value);
    if (paid) throw conflict(`FreeAgent has ${pounds(paid)} paid towards this invoice. Take that payment off there first, then refresh.`);
    const after = (await tx.query("UPDATE sales_invoices SET status = 'void', void_reason = $2, updated_at = now() WHERE id = $1 RETURNING *", [id, orNull(clean(reason, 500))])).rows[0];
    await audit(tx, { actor, action: 'void', recordType: TYPE, recordId: id, before, after });
  });
  if (freeagent) return undoInFreeagent(db, id, { expect: freeagent }, { actor, cfg, fetchImpl });
  return getSale(db, id);
}

/** A new draft with the same people and lines, dated today. */
export async function copySale(db, id, { actor }) {
  const { number: _n, dated_on: _d, supplied_on: _s, ...row } = await getSale(db, id);
  return createDraft(db, { ...row, repeat_months:0 }, { actor });
}

/** Creates a new versioned draft from an issued invoice, keeping the previous version in history (F-730). */
export async function reviseSale(db, id, { actor }) {
  const sale = await getSale(db, id);
  if (sale.status === 'paid') throw conflict('Paid invoices cannot be edited. Mark unpaid first.');
  if (sale.status !== 'issued') throw conflict('Only an issued invoice can be revised.');
  const baseNum = String(sale.number || '').replace(/-v\d+$/i, '');
  const match = /-v(\d+)$/i.exec(String(sale.number || ''));
  const nextVer = (match ? Number(match[1]) : 1) + 1;
  const nextNumber = baseNum ? `${baseNum}-v${nextVer}` : null;
  const { number: _n, ...row } = sale;
  const draft = await createDraft(db, { ...row, ...(nextNumber ? { number: nextNumber } : {}) }, { actor });
  await db.query(
    "UPDATE sales_invoices SET status = 'void', void_reason = $2, updated_at = now() WHERE id = $1",
    [id, `Superseded by ${draft.number || 'new version'}`],
  );
  await audit(db, {
    actor,
    action: 'revise',
    recordType: 'sales_invoices',
    recordId: id,
    before: { status: sale.status, number: sale.number },
    after: { status: 'void', superseded_by: draft.id, new_number: draft.number },
  });
  return draft;
}

// ----- FreeAgent -----

/** Puts an issued invoice in the sender's FreeAgent account as a draft with the same number. A refusal is kept on the invoice to try again. */
export async function toFreeagent(db, id, { actor, cfg, fetchImpl, accountId }) {
  // Two presses, or two tabs, can't make two.
  const key = `sales-invoice:${id}`;
  if (making.has(key)) throw conflict('It is already on its way to FreeAgent');
  const work = pushOne(db, id, { actor, cfg, fetchImpl, accountId });
  making.set(key, work);
  try { return await work; } finally { making.delete(key); }
}
async function pushOne(db, id, { actor, cfg, fetchImpl, accountId }) {
  const sale = await getSale(db, id);
  if (sale.status !== 'issued') throw conflict('Only an issued invoice can go to FreeAgent');
  if (sale.freeagent_invoice_id && !sale.freeagent_removed) throw conflict('This invoice is already in FreeAgent');
  const account = accountId || sale.target_account || sale.freeagent_entity_id;
  if (accountId && !(await accountsFor(db,{entity_id:sale.sender_entity_id,person_id:sale.sender_person_id})).some(a=>a.id===accountId)) throw badRequest(NO_ACCOUNT);
  if (account && !(await db.query('UPDATE sales_invoices SET target_account=$2 WHERE id=$1 AND (target_account IS NULL OR target_account=$2) RETURNING id',[id,account])).rows.length) throw conflict('Check the original FreeAgent account before retrying.');
  if (!account) throw badRequest(NO_ACCOUNT);
  const link = async (invoiceId) => {
    await db.query('UPDATE sales_invoices SET freeagent_invoice_id = $2, freeagent_contact = (SELECT freeagent_contact FROM invoices WHERE id = $2), freeagent_error = NULL, updated_at = now() WHERE id = $1', [id, invoiceId]);
    // Added again after it was deleted there: the copy of the old one says nothing any more.
    if (sale.freeagent_invoice_id && sale.freeagent_invoice_id !== invoiceId) await db.query('DELETE FROM invoices WHERE id = $1 AND removed_at IS NOT NULL', [sale.freeagent_invoice_id]);
  };
  try {
    if (sale.freeagent_error) {
      // It may have arrived last time although the reply never did.
      await syncInvoices(db, cfg, account, { fetchImpl, actor });
      const there = (await db.query('SELECT id FROM invoices WHERE entity_id = $1 AND lower(reference) = lower($2) AND total_value = $3 AND freeagent_url IS NOT NULL AND removed_at IS NULL LIMIT 1', [account, sale.number, sale.total])).rows[0];
      if (there) { await link(there.id); return getSale(db, id); }
    }
    // Only a property this account owned that day goes on its books. Work at someone else's is just a description.
    const owned = sale.property_id && (await ownerOn(db, sale.property_id, sale.dated_on)) === account;
    const made = await createInvoice(db, cfg, {
      entity_id: account, property_id: owned ? sale.property_id : null, contact_id: sale.contact_id, to: { name: sale.to_name, email: sale.to_email, address: sale.to_address },
      dated_on: sale.dated_on, payment_terms_in_days: sale.terms_days, reference: sale.number, comments: sale.message,
      items: sale.lines.map((l) => ({ description: l.description, item_type: 'Services', quantity: l.quantity === '' ? 1 : l.quantity, price: num(l.price), ...(sale.sender.vat_registered ? { sales_tax_rate: num(l.vat_rate) } : {}) })),
    }, { actor, fetchImpl });
    await link(made.id);
  } catch (err) {
    await db.query('UPDATE sales_invoices SET freeagent_error = $2, updated_at = now() WHERE id = $1', [id, err instanceof HttpError ? err.message.slice(0, 500) : 'FreeAgent could not be reached']);
    if (!(err instanceof HttpError)) console.error('invoice to FreeAgent', err);
  }
  return getSale(db, id);
}

/** Takes a void invoice out of FreeAgent, as far as it allows: a draft is deleted, one past its due date is cancelled, and any other goes back to a draft. */
export async function undoInFreeagent(db, id, { expect = null } = {}, { actor, cfg, fetchImpl }) {
  const key = `sales-invoice:${id}`;
  if (making.has(key)) throw conflict('FreeAgent is still answering about this one');
  const work = undoOne(db, id, expect, { actor, cfg, fetchImpl });
  making.set(key, work);
  try { return await work; } finally { making.delete(key); }
}
async function undoOne(db, id, expect, { actor, cfg, fetchImpl }) {
  const sale = await getSale(db, id);
  if (sale.status !== 'void') throw conflict('Make the invoice void first');
  const copy = sale.freeagent_invoice_id && (await db.query('SELECT * FROM invoices WHERE id = $1', [sale.freeagent_invoice_id])).rows[0];
  if (!copy || copy.removed_at) return sale;
  const fail = (message) => db.query('UPDATE sales_invoices SET freeagent_error = $2, updated_at = now() WHERE id = $1', [id, message]);
  try {
    const client = await clientFor(db, cfg, copy.entity_id, { fetchImpl });
    const read = async () => {
      try { return (await client.get(copy.freeagent_url)).invoice; } catch (err) {
        if (err.upstream !== 404) throw err;
        await markRemoved(db, copy, { actor });
        return null;
      }
    };
    const there = await read();
    if (there) {
      await refreshCopy(db, client, copy, there, { actor });
      const step = undoStep(there, today());
      // What was agreed to was for how it stood then: deleting a draft isn't deleting one that has since been sent.
      if (step && expect && step !== expect) throw conflict('This invoice has changed in FreeAgent since. Look at it, then try again.');
      if (!step && !settledThere(there)) throw conflict('FreeAgent has a payment for this invoice. Take it off there first.');
      if (step === 'delete') { await client.remove(copy.freeagent_url); await markRemoved(db, copy, { actor }); }
      else if (step) {
        await client.put(`${copy.freeagent_url}/transitions/${step === 'cancel' ? 'mark_as_cancelled' : 'mark_as_draft'}`);
        const now = await read();
        if (now) await refreshCopy(db, client, copy, now, { actor });
      }
      if (step) await audit(db, { actor, action: 'freeagent-invoice-undo', recordType: TYPE, recordId: id, after: { step } });
    }
    await db.query('UPDATE sales_invoices SET freeagent_error = NULL, updated_at = now() WHERE id = $1', [id]);
  } catch (err) {
    await fail(err instanceof HttpError ? err.message.slice(0, 500) : 'FreeAgent could not be reached');
    if (!(err instanceof HttpError)) console.error('invoice out of FreeAgent', err);
  }
  return getSale(db, id);
}
