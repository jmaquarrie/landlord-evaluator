// Invoices you send (domain/salesInvoices.js). Owner, or a manager with Finance. Only a person makes, issues or changes one.
//   GET    /api/invoicing/senders                    everyone an invoice can be from, set up or not
//   PUT    /api/invoicing/senders                    { entity_id | person_id, name, address, prefix, ... } (owner)
//   GET    /api/invoicing/recipients                 who to invoice, with the address last used
//   GET    /api/invoicing/invoices?entity_id=&property_id=&contact_id=
//   POST   /api/invoicing/invoices                   a draft: { sender_id, to_name, to_address, lines: [{ description, quantity, price, vat_rate? }], ... }
//   GET, PUT, DELETE /api/invoicing/invoices/:id     PUT and DELETE for drafts only
//   POST   /api/invoicing/invoices/:id/issue         { freeagent? } gives it its number and locks it
//   GET    /api/invoicing/invoices/:id/pdf
//   POST   /api/invoicing/invoices/:id/paid | unpaid | void | copy | freeagent | freeagent-undo
//          void takes { reason?, freeagent?: 'delete' | 'cancel' | 'draft' }, what to do with FreeAgent's copy
import { forbidden, requireOwner } from '../domain/access.js';
import { freeagentConfig } from '../domain/freeagent.js';
import { withDomain } from '../domain/publicUrl.js';
import { invoicePdf } from '../domain/invoicePdf.js';
import { copySale, createDraft, getSale, invoiceFile, issue, listSales, listSenders, makeVoid, recipients, removeDraft, reviseSale, saveDraft, saveSender, setPaid, toFreeagent, undoInFreeagent } from '../domain/salesInvoices.js';
import { can } from '../domain/areaRules.js';
import { fileHeaders } from '../domain/webSafety.js';
import { createReadStream } from 'node:fs';
import { accessOf, actorOf } from './records.js';

export default async function invoicingRoutes(app, { db, storage, cfg: serverCfg = freeagentConfig(), fetchImpl }) {
  const cfg = withDomain(db, serverCfg);
  app.addHook('preHandler', async (req) => {
    if (!req.routeOptions.url?.startsWith('/api/invoicing/')) return;
    const access = accessOf(req);
    requireOwner(access);
    if (access.automation && req.method !== 'GET' && req.method !== 'HEAD') throw forbidden('Invoices need a person');
  });
  const by = (req) => ({ actor: actorOf(req), storage, cfg, fetchImpl });
  const one = '/api/invoicing/invoices/:id';

  app.get('/api/invoicing/senders', (req) => listSenders(db, { owners: can(accessOf(req), 'owners') }));
  app.put('/api/invoicing/senders', (req) => saveSender(db, req.body || {}, by(req)));
  app.get('/api/invoicing/recipients', (req) => recipients(db, { contacts: can(accessOf(req), 'contacts') }));
  app.get('/api/invoicing/invoices', (req) => listSales(db, { entityId: req.query.entity_id || null, propertyId: req.query.property_id || null, contactId: req.query.contact_id || null }));
  app.post('/api/invoicing/invoices', async (req, reply) => {
    const row = await createDraft(db, req.body || {}, by(req));
    reply.code(201);
    return row;
  });
  app.get(one, (req) => getSale(db, req.params.id));
  app.put(one, (req) => saveDraft(db, req.params.id, req.body || {}, by(req)));
  app.delete(one, (req) => removeDraft(db, req.params.id, by(req)));
  app.post(`${one}/issue`, (req) => issue(db, req.params.id, { freeagent: req.body?.freeagent === true }, by(req)));
  app.post(`${one}/paid`, (req) => setPaid(db, req.params.id, { paid_on: req.body?.paid_on, bank_transaction_id: req.body?.bank_transaction_id || null }, by(req)));
  app.post(`${one}/unpaid`, (req) => setPaid(db, req.params.id, { paid: false }, by(req)));
  app.post(`${one}/void`, (req) => makeVoid(db, req.params.id, { reason: req.body?.reason, freeagent: ['delete', 'cancel', 'draft'].includes(req.body?.freeagent) ? req.body.freeagent : null }, by(req)));
  app.post(`${one}/freeagent-undo`, (req) => undoInFreeagent(db, req.params.id, { expect: req.body?.expect || null }, by(req)));
  app.post(`${one}/freeagent`, (req) => toFreeagent(db, req.params.id, by(req)));
  app.post(`${one}/copy`, async (req, reply) => {
    const row = await copySale(db, req.params.id, by(req));
    reply.code(201);
    return row;
  });
  app.post(`${one}/revise`, async (req, reply) => {
    const row = await reviseSale(db, req.params.id, by(req));
    reply.code(201);
    return row;
  });
  app.get(`${one}/pdf`, async (req, reply) => {
    const row = await getSale(db, req.params.id);
    // A void one is drawn again with VOID across it. The file that was sent stays as it was.
    if (row.status === 'void') {
      fileHeaders(reply, 'application/pdf', `${row.number} void.pdf`);
      return reply.send(await invoicePdf(row, row.sender));
    }
    const file = await invoiceFile(db, row.id, by(req));
    fileHeaders(reply, file.mime, file.filename);
    return reply.send(createReadStream(await storage.localFile(file)));
  });
}
