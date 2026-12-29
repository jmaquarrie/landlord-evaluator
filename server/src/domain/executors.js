// Approved items the app carries out itself (executor 'app'), rather than n8n or Hermes.
import { publishAgent } from './workshop.js';
import { complete, decide } from './approvals.js';
import { agencies } from './agencies.js';
import { audit } from './audit.js';
import { explainApproved, proposeExplanation } from './freeagentBooks.js';
import { confirmInvoiceFromEmail, fileDocument, maintenanceFromEmail } from './email.js';
import { postStatement } from './statements.js';
import { createRecord } from './records.js';
import { placeApprovedCall } from './callRequests.js';
import { sendApprovedWhatsapp } from './whatsapp.js';

const ownerAs = (actor) => ({ actor, isOwner: true, read: new Set(), write: new Set() });

async function addLines(db, a, { actor }) {
  const made = [];
  for (const l of a.payload?.lines || []) {
    const prop = l.property_id ? (await db.query('SELECT id, entity_id FROM properties WHERE id = $1', [l.property_id])).rows[0] : null;
    if (!prop) return { ok: false, result: { error: 'Each line needs a property', made } };
    const row = await createRecord(db, 'ledger', {
      entity_id: prop.entity_id, property_id: prop.id, date: l.date, amount: l.amount, category: l.category,
      description: l.description || null, source: 'email', external_ref: `email:${a.payload.emailId}:${made.length}`,
    }, { access: ownerAs(actor) });
    made.push(row.id);
  }
  return { ok: true, result: { ledger_lines: made } };
}

// "File this" can also mean: it is a bill, so save it as one. The owner chose that, the figures and the
// payment in the Action window (decisionForms.js).
async function fileOrInvoice(db, a, ctx) {
  const { outcome, emailId, attachmentId, invoice, payment, href } = a.payload || {};
  if (href) return { ok: true, result: { href } }; // Read into Statements or Scans before the decision was used up.
  if (outcome !== 'invoice') return fileDocument(db, a);
  const { actor } = ctx;
  const { invoice: saved } = await confirmInvoiceFromEmail(db, emailId, { ...invoice, attachment_id: attachmentId, attachment_ids: [attachmentId] }, { actor });
  if (!saved.property_id) await fileDocument(db, { payload: { attachmentId, entity_id: saved.entity_id } });
  const result = { invoice_id: saved.id, href: '#/finance/invoices' };
  if (payment?.id) {
    await db.query("UPDATE invoices SET bank_transaction_id = $2, status = 'Paid', due_value = 0, updated_at = now() WHERE id = $1", [saved.id, payment.id]);
    await audit(db, { actor, action: 'match-payment', recordType: 'invoices', recordId: saved.id, after: { bank_transaction_id: payment.id } });
  }
  if (payment?.category_url) {
    // The invoice is safe whatever FreeAgent says, so a refusal there is reported and not fatal.
    try {
      const ask = await proposeExplanation(db, payment.id, { categoryUrl: payment.category_url, description: [invoice.supplier, invoice.reference, invoice.description].filter(Boolean).join(' · ') }, { actor });
      const done = await runAppExecutor(db, await decide(db, ask.id, { decision: 'approve', note: `Chosen while filing ${a.payload.filename}` }, { actor, place: 'app' }), ctx);
      if (done.status === 'done') result.freeagent = 'explained';
      else result.warning = `The invoice is saved, but FreeAgent was not updated: ${done.result?.error || 'no reason given'}`;
    } catch (err) {
      result.warning = `The invoice is saved, but FreeAgent was not updated: ${err.message}`;
    }
  }
  return { ok: true, result };
}

const HANDLERS = {
  'call:place_call': (db, a, ctx) => placeApprovedCall(db, a, ctx),
  'call:direct_call': (db, a, ctx) => placeApprovedCall(db, a, ctx),
  'task:start_maintenance': (db,a,{actor}) => db.transaction(async tx => {
    const {rows} = await tx.query(`SELECT e.id FROM emails e JOIN properties p ON p.id=e.property_id
      WHERE e.id=$1 AND e.direction='in' AND e.property_id=$2 AND e.contact_id=$3 AND e.status<>'ignored'
        AND p.letting_agent_id=ANY($5) AND p.entity_id=$4 AND p.status<>'sold' FOR UPDATE`,
      [a.record_id,a.payload.propertyId,a.payload.contactId,a.entity_id,(await agencies(tx)).members(a.payload.contactId)]);
    if (a.record_type!=='email' || !rows.length) throw new Error('Review the current property and agent before starting work.');
    const {project} = await maintenanceFromEmail(tx,a.record_id,{name:a.payload.name,template_id:a.payload.template_id},{access:ownerAs(actor)});
    return {ok:true,result:{projectId:project.id}};
  }),
  'other:publish_agent': publishAgent,
  'freeagent:explain': (db, a, ctx) => explainApproved(db, ctx.freeagent, a, { fetchImpl: ctx.fetchImpl }),
  'other:file_document': fileOrInvoice,
  'ledger:add_lines': (db, a, ctx) => addLines(db, a, ctx),
  'ledger:post_statement': async (db, a, ctx) => ({ ok: true, result: await postStatement(db, a.payload.statementId, { actor: ctx.actor }).then((r) => ({ posted: r?.posted ?? true })) }),
  'message:send_whatsapp': (db, a, ctx) => sendApprovedWhatsapp(db, a, ctx),
};

export async function runAppExecutor(db, approval, { freeagent = null, fetchImpl = fetch, env=process.env, actor = 'app', askAi = null } = {}) {
  const handler = HANDLERS[`${approval.kind}:${approval.payload?.action}`];
  if (!handler) return complete(db, approval.id, { ok: false, result: { error: 'The app has no way to carry out this kind of item' } }, { actor: 'app' });
  let out;
  try {
    out = await handler(db, approval, { freeagent, fetchImpl, env, actor, askAi });
  } catch (err) {
    out = { ok: false, result: { error: err.message } };
  }
  return complete(db, approval.id, out, { actor: 'app' });
}
