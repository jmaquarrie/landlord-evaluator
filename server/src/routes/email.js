import { emailsOfRecord } from '../domain/recordEmails.js';
import { emailTimeline } from '../domain/emailThreads.js';
import { createApproval } from '../domain/approvals.js';
import { sentBy } from '../domain/sendGate.js';
import { addressesIn } from '../domain/emails.js';
import { invoiceFile } from '../domain/salesInvoices.js';
import { badRequest } from '../domain/errors.js';
import { audit } from '../domain/audit.js';
import { chatJson } from '../domain/ai.js';
// Email section (owner only). Hermes or n8n posts messages to /api/email/intake with the automation
// token; the owner reads them, drafts, sends (an approval Hermes/n8n carries out) and files documents.
//   POST  /api/email/intake                    one message (see domain/email.js ingestEmail)
//   GET   /api/email?status=open|later|new|read|done|ignored&type=&q=&contact_id=&domain=&property_id=&inbox=
//   GET   /api/email/:id/files/:fileId/text      what an attachment says (PDF, Word, Excel, text, scans)
//   POST  /api/email/:id/files/:fileId/details {refresh?}   AI: what it is, key facts, what to do
//   GET   /api/email/settings                  domains to read and how (for Hermes)
//   GET   /api/email/senders                   who has written, per domain
//   GET   /api/email/skipped                   what AI triage left out lately (sender and subject only)
//   POST  /api/email/follow-address {address, follow?}  follow one sender (e.g. one AI skipped)
//   GET   /api/email/:id                        the email, its files, drafts and earlier mail
//   POST  /api/email/ignore-address {address, ignore?}  "Always ignore": the sender never reaches To do
//   POST  /api/email/bulk {ids, action: archive|later|reopen, remind_at?} or {action: restore, items}
//   PATCH /api/email/:id {status?, property_id?, remind_at?}
//   DELETE /api/email/:id?replies=true          delete it for good (a person only)
//   POST  /api/email/:id/drafts {instruction?}  AI draft (Hermes), saved as a draft
//   POST  /api/email/:id/drafts/blank           an empty draft to write yourself
//   PATCH /api/email/drafts/:id {to?, subject?, body?}
//   POST  /api/email/drafts/:id/send {to?, subject?, body?}   = approve; Hermes/n8n sends it
//   POST  /api/email/drafts/:id/reject {feedback?}            taught to later drafts
//   POST  /api/email/:id/maintenance {property_id?, name?}    start a Maintenance project from it
//   GET   /api/email/capture-contact?email=     what NectarOS has for a sender (Chrome extension in Gmail)
//   POST  /api/email/:id/contact {name?, kind?, company?, phone?}   Add Contact on an email (a person only)
//   POST  /api/email/capture-contact {contact, company?}      add or complete the contact and company
import {mailSync,latestSync} from '../domain/mailSync.js';
import {runMailWorkflows} from '../domain/n8nMail.js';
import {MAIL_SYNC_RESOURCE} from '../domain/resources.js';
import { dealRecipient } from '../domain/dealContact.js';
import { requireOwner } from '../domain/access.js';
import { forbidden } from '../domain/access.js';
import { aiConfig } from '../domain/statements.js';
import { askAgent,defaultAgentFor } from '../domain/hermes.js';
import {
  addContactFromEmail, linkContactEmails,
  classifyEmailAttention, classifyPendingAttention, contactInbox, clipEmail, confirmInvoiceFromEmail, createDraft, discardDraft, archiveDraft, restoreDraft, emailCounts,
  emailSettings, extractInvoiceFromEmail, extractStatementFromEmail, getEmail, ingestEmail, ingestN8nEmail, listEmails, listEmailTags,
  bulkUpdateEmails, maintenanceFromEmail, sendingAddresses, setFollowedSender, setIgnoredSender, rejectDraft, editReply, emailTargets, sendDraft, sendersByDomain, syncDraftWithApproval, updateEmail, writeDraft,
} from '../domain/email.js';
import { accessOf, actorOf } from './records.js';
import { captureContact, lookupCapture } from '../domain/contactCapture.js';
import { createTaskFromEmail, planEmailNextStep } from '../domain/nextStepAi.js';
import { emailFileDetails, emailFileText } from '../domain/emailFiles.js';
import { claimOutbox, outbox, requeue } from '../domain/outbox.js';
import { skippedByAi } from '../domain/emailTriage.js';

import { removeEmail } from '../domain/contactTimeline.js';

export default async function emailRoutes(app, { db, readScan = () => {}, listeners = new Set(), followJobs = async () => {}, storage, notify = null, fetchImpl = fetch, env = process.env, statementAi = aiConfig() }) {
  app.addHook('preHandler', async (req) => {
    if (req.routeOptions.url?.startsWith('/api/email')) requireOwner(accessOf(req));
  });
  const ask = async ({ system, user, job }) => askAgent(db, { system, user, job,agent:await defaultAgentFor(db,'email_drafts') }, { fetchImpl, env });

  const manual=mailSync(db,{env,fetchImpl,logger:app.log});
  app.addHook('onClose',()=>manual.close());
  function human(req){
    const access=accessOf(req);
    if (MAIL_SYNC_RESOURCE.scope!=='owner' || !access.isOwner || access.automation) throw forbidden('Sign in as the owner to manage the inbox.');
  }
  app.post('/api/email/compose', async req=>{
    human(req);
    const actor=actorOf(req);
    const {contactId:chosen,dealId,mailbox,subject,body,emailId}=req.body || {};
    // A blank new email (F-574): the owner typed the address, so it needn't be saved anywhere first.
    const blank=req.body?.blank===true && !chosen && !dealId && !emailId;
    const to=blank ? addressesIn(req.body.to)[0] : req.body?.to;
    if(blank && !to) throw badRequest('Enter a full email address.');
    const settings=await emailSettings(db);
    // A deal's listing contact can be written to without first being added to Contacts (F-507).
    if(dealId) await dealRecipient(db,dealId,to);
    const known=(dealId || blank) && !chosen ? (await db.query("SELECT id FROM contacts WHERE lower(email)=lower($1) AND deleted_at IS NULL LIMIT 1",[String(to)])).rows[0] : null;
    const contactId=chosen || known?.id;
    const c=chosen ? (await db.query('SELECT email FROM contacts WHERE id=$1 AND deleted_at IS NULL',[chosen])).rows[0] : null;
    if((!blank && (chosen || !dealId) && !addressesIn(c?.email || '').includes(to)) || !sendingAddresses(settings).includes(mailbox)) throw badRequest('Check the contact address and sending mailbox.');
    if(!subject?.trim() || !body?.trim() || /[\r\n]/.test(subject)) throw badRequest('Enter a subject and message.');
    // Only an issued invoice's own PDF can go with an email. Hermes is handed words only, so it would arrive without it.
    if(req.body?.invoiceId && settings.sendVia!=='n8n' && settings.sendVia!=='google') throw badRequest('Hermes can’t send files. Choose n8n or Google Direct in Settings › Email, or save the PDF and send it yourself.');
    const file=req.body?.invoiceId ? await invoiceFile(db,String(req.body.invoiceId),{actor,storage}) : null;
    // Answering an email keeps the conversation together, but only when it is from the person being written to.
    const answering=emailId ? (await db.query('SELECT id,message_id FROM emails WHERE id=$1 AND lower(from_address)=$2',[String(emailId),to])).rows[0] : null;
    if(emailId && !answering) throw badRequest('That email is from someone else. Reply from the email instead.');
    const projectId = req.body?.projectId;
    if (projectId && !(await db.query('SELECT id FROM projects WHERE id=$1 AND deleted_at IS NULL', [projectId])).rows.length)
      throw badRequest('Choose an existing project.');
    const payload={action:'send_email',...(projectId && {projectId}),...(answering && {emailId:answering.id,inReplyTo:answering.message_id}),...(contactId && {contactId}),...(dealId && {dealId}),mailbox,account:mailbox,to:[to],subject,body,via:settings.sendVia};
    if(dealId && !projectId && ['book','cancel'].includes(req.body.viewingPurpose)){
      const deal=(await db.query("SELECT stage,data->>'stage' AS current_stage,data->>'awaitingViewing' AS previous FROM deals WHERE id=$1",[dealId])).rows[0];
      payload.viewingRequest={purpose:req.body.viewingPurpose,stage:deal.stage,dataStage:deal.current_stage,previous:deal.previous};
    }
    return db.transaction(async tx=>{
      const approval=await createApproval(tx,{kind:'email',executor:settings.sendVia || 'hermes',
        record_type:projectId ? 'project' : dealId ? 'deal' : contactId ? 'contact' : null,record_id:projectId || dealId || contactId || null,title:'Email '+to+' · '+subject,summary:body.slice(0,4000),payload},{actor,storage,...(file && {fileIds:[file.id]}),...sentBy(accessOf(req),'direct_email')});
      return {id:approval.id,status:approval.status==='pending' ? 'waiting' : 'queued'};
    });
  });

  // Approved emails on their way out. n8n collects them; the owner can see, resend or drop a stuck one.
  app.post('/api/email/outbox/claim', async (req) => claimOutbox(db, { mailbox: req.body?.mailbox || null, by: 'n8n', files: req.body?.files === true, storage }));
  app.get('/api/email/outbox', async (req) => { human(req); return outbox(db); });
  app.post('/api/email/outbox/:id/send-again', async (req) => {
    human(req);
    const a = await requeue(db, req.params.id, { actor: actorOf(req) });
    await syncDraftWithApproval(db, a);
    return outbox(db);
  });

  app.get('/api/email/sync',async req=>{human(req);return latestSync(db)});
  app.post('/api/email/sync',async (req,reply)=>{
    human(req);
    const result=await manual.start(actorOf(req));
    reply.code(202);
    return result;
  });
  // The Sync button: n8n's mail workflows check the inbox now. What they find arrives through n8n-ingest.
  app.post('/api/email/sync/n8n',async req=>{human(req);return runMailWorkflows(db,actorOf(req),{logger:app.log})});
  app.get('/api/email/follow/:contactId',async req=>{
    human(req);
    return contactInbox(db,req.params.contactId);
  });
  app.put('/api/email/follow/:contactId',async req=>{
    human(req);
    return contactInbox(db,req.params.contactId,req.body,actorOf(req));
  });

  // An open inbox waits for an insert. Never pass mailbox content to listeners.
  app.get('/api/email/changes',async (req,reply)=>{
    human(req);
    reply.header('cache-control','no-store');
    return new Promise(resolve=>{
      const finish = changed => {
        listeners.delete(wake);
        clearTimeout(timer);
        reply.raw.off('close',closed);
        resolve({changed});
      };
      const wake=()=>finish(true);
      const closed=()=>finish(false);
      const timer=setTimeout(closed,25000);
      listeners.add(wake);
      reply.raw.once('close',closed);
    });
  });

  app.post('/api/email/intake', { bodyLimit: 60 * 1024 * 1024 }, async (req, reply) => {
    const out = await ingestEmail(db, req.body || {}, { storage, actor: actorOf(req), notify, ask, ai: statementAi, fetchImpl });
    for (const scan of out.captures || []) readScan(scan);
    if (out.id && !out.duplicate) {reply.code(201); await followJobs(); for (const wake of listeners) wake();}
    return out;
  });
  app.post('/api/email/n8n-ingest', { bodyLimit: 60 * 1024 * 1024 }, async (req, reply) => {
    const access = accessOf(req);
    const actor = access.automation && !req.headers['x-actor'] ? 'n8n' : actorOf(req);
    const out = await ingestN8nEmail(db, req.body || {}, { storage, actor, notify, ai: statementAi, env, fetchImpl });
    for (const scan of out.captures || []) readScan(scan);
    if (out.id && !out.duplicate) {reply.code(201); await followJobs(); for (const wake of listeners) wake();}
    return out;
  });
  app.post('/api/email/clip', async (req, reply) => {
    const out = await clipEmail(db, req.body || {}, { actor: actorOf(req) });
    for (const scan of out.captures || []) readScan(scan);
    if (out.id && !out.duplicate) {reply.code(201); await followJobs(); for (const wake of listeners) wake();}
    return out;
  });
  app.get('/api/email/capture-contact', async (req) => lookupCapture(db, { email: req.query.email }));
  app.post('/api/email/capture-contact', async (req, reply) => {
    const out = await db.transaction(async (tx) => {
      const saved = await captureContact(tx, req.body || {}, { actor: actorOf(req) });
      await linkContactEmails(tx, saved.contact_id, { actor: actorOf(req) });
      return saved;
    });
    if (out.contact_added || out.company_added) reply.code(201);
    return out;
  });
  app.get('/api/email', async (req) => listEmails(db, {
    status: req.query.status || null, type: req.query.type || null, q: req.query.q || null, limit: req.query.limit,
    projectId: req.query.project_id || null, offset: req.query.offset, direction: req.query.direction, contactId: req.query.contact_id || null, domain: req.query.domain || null, propertyId: req.query.property_id || null, dealId: req.query.deal_id || null,
    tag: req.query.tag || null, hasAttachment: req.query.hasAttachment ?? req.query.has_attachment ?? null, from: req.query.from || null,
    entityId: req.query.entity_id, inbox: req.query.inbox || null, conversations: req.query.conversations === 'true',
    needsAttention: req.query.needs_attention ?? req.query.needsAttention ?? null,
  }));
  app.get('/api/email/property-options', async () => emailTargets(db));
  app.get('/api/email/counts', async (req) => emailCounts(db, req.query));
  app.get('/api/email/tags', async () => listEmailTags(db));
  app.get('/api/email/settings', async () => {
    const s = await emailSettings(db);
    const sent = s.accounts.filter((a) => a.sent).map((a) => a.address);
    const seen = (await db.query(
      "SELECT lower(mailbox) AS mailbox, max(received_at) AS last_email FROM emails WHERE mailbox IS NOT NULL GROUP BY 1",
    )).rows;
    const last = new Map(seen.map((r) => [r.mailbox, r.last_email]));
    // Every inbox mail was read from, for the filter on the Email page: accounts first, then older ones.
    const inboxes = [...s.accounts.map(({ address, label }) => ({ address, label })),
      ...[...new Set(seen.flatMap((r) => addressesIn(r.mailbox)))].filter((a) => !s.accounts.some((x) => x.address === a)).map((address) => ({ address, label: '' }))];
    return { inboxes, accounts: s.accounts.map((a) => ({ ...a, last_email: last.get(a.address) || null })),
      domains: s.domains, contacts: s.contacts || [], ignoreSenders: s.ignoreSenders || [], remindAt: s.remindAt, lookbackDays: s.lookbackDays, sendVia: s.sendVia, autoDraft: s.autoDraft,
      aiTriage: s.aiTriage === true, includeSent: sent.length > 0, ownAddresses: sent };
  });
  app.get('/api/email/skipped', async (req) => skippedByAi(db, { limit: req.query.limit }));
  app.post('/api/email/follow-address', async (req) => {
    human(req);
    const address = addressesIn(req.body?.address)[0];
    if (!address) throw badRequest('Enter a full email address.');
    return setFollowedSender(db, address, req.body?.follow !== false, actorOf(req));
  });
  app.post('/api/email/ignore-address', async (req) => {
    human(req);
    const address = addressesIn(req.body?.address)[0];
    if (!address) throw badRequest('Enter a full email address.');
    return setIgnoredSender(db, address, req.body?.ignore !== false, actorOf(req));
  });
  app.post('/api/email/bulk', async (req) => {
    human(req);
    return bulkUpdateEmails(db, req.body || {}, { actor: actorOf(req) });
  });
  app.get('/api/email/senders', async () => sendersByDomain(db));
  app.post('/api/email/classify-attention', async (req) => classifyPendingAttention(db, {
    limit: req.body?.limit, force: req.body?.force === true, ai: statementAi, env, fetchImpl, actor: actorOf(req),
  }));
  app.get('/api/email/:id', async (req) => {
    const detail = await getEmail(db, req.params.id);
    if (req.query.timeline === '1') detail.timeline = await emailTimeline(db, req.params.id);
    return detail;
  });
  // The emails a deal, event, task, project or contact was made from.
  app.get('/api/email/from/:type/:recordId', async (req) => ({ emails: await emailsOfRecord(db, req.params.type, req.params.recordId) }));
  app.post('/api/email/:id/classify-attention', async (req) => {
    const classification = await classifyEmailAttention(db, req.params.id, { ai: statementAi, env, fetchImpl, persist: true, actor: actorOf(req), resolveAi: true });
    return { ...(await getEmail(db, req.params.id)), classification };
  });
  app.post('/api/email/:id/contact', async (req, reply) => {
    human(req);
    const out = await db.transaction((tx) => addContactFromEmail(tx, req.params.id, req.body || {}, { actor: actorOf(req) }));
    if (out.contact_added) reply.code(201);
    return out;
  });
  app.post('/api/email/:id/maintenance', async (req, reply) => {
    const out = await db.transaction(tx => maintenanceFromEmail(tx, req.params.id, req.body || {}, { access: accessOf(req) }));
    await followJobs();
    reply.code(201);
    return out;
  });
  app.post('/api/email/:id/ai-next-step', async (req) => {
    return planEmailNextStep(db, req.params.id, {
      instruction: req.body?.instruction ? String(req.body.instruction).slice(0, 1000) : null,
      askAi: statementAi,
      env,
      fetchImpl,
      actor: actorOf(req),
    });
  });
  app.post('/api/email/:id/task', async (req, reply) => {
    const res = await db.transaction((tx) => createTaskFromEmail(tx, req.params.id, {
      ...(req.body || {}),
      access: accessOf(req),
    }));
    reply.code(201);
    return res;
  });
  app.post('/api/email/:id/extract-invoice', async (req, reply) => {
    if (req.body?.confirm === true) {
      if (accessOf(req).automation) throw forbidden('Confirming an invoice needs a person');
      const out = await confirmInvoiceFromEmail(db, req.params.id, req.body, { actor: actorOf(req) });
      reply.code(201);
      return out;
    }
    return extractInvoiceFromEmail(db, req.params.id, { attachmentId: req.body?.attachment_id ? String(req.body.attachment_id) : null, storage, ai: statementAi, env, fetchImpl, actor: actorOf(req) });
  });
  app.post('/api/email/:id/confirm-invoice', async (req, reply) => {
    if (accessOf(req).automation) throw forbidden('Confirming an invoice needs a person');
    const out = await confirmInvoiceFromEmail(db, req.params.id, req.body || {}, { actor: actorOf(req) });
    reply.code(201);
    return out;
  });
  app.get('/api/email/:id/files/:fileId/text', async (req) => emailFileText(db, req.params.id, req.params.fileId, { storage }));
  app.post('/api/email/:id/files/:fileId/details', async (req) => emailFileDetails(db, req.params.id, req.params.fileId, {
    storage, ai: statementAi, env, fetchImpl, actor: actorOf(req), refresh: req.body?.refresh === true,
  }));
  app.post('/api/email/:id/extract-statement', async (req, reply) => {
    const out = await extractStatementFromEmail(db, req.params.id, { 
      storage, ai: statementAi, env, fetchImpl, actor: actorOf(req),
      attachmentId: req.body?.attachment_id ? String(req.body.attachment_id) : null, replaceInvoice: req.body?.replace_invoice === true && !accessOf(req).automation,
    });
    if (!out.alreadyExists) reply.code(201);
    return out;
  });
  // For good: the next import leaves it out too. The automation can't do this.
  app.delete('/api/email/:id', async (req) => {
    human(req);
    return db.transaction((tx) => removeEmail(tx, req.params.id, { replies: req.query.replies === 'true', access: accessOf(req) }));
  });

  app.patch('/api/email/:id', async (req) => updateEmail(db, req.params.id, req.body || {}, { actor: actorOf(req) }));

  app.post('/api/email/:id/drafts', async (req, reply) => {
    const body = await writeDraft(db, req.params.id, { instruction: req.body?.instruction || null }, { ask });
    reply.code(201);
    return createDraft(db, req.params.id, { body, source: 'ai' }, { actor: actorOf(req) });
  });
  app.post('/api/email/:id/drafts/blank', async (req, reply) => {
    reply.code(201);
    return createDraft(db, req.params.id, { body: '', source: 'owner' }, { actor: actorOf(req) });
  });
  app.patch('/api/email/drafts/:id', async (req) => {
    human(req);
    return editReply(db, req.params.id, req.body || {}, { actor: actorOf(req) });
  });
  app.delete('/api/email/drafts/:id', async (req) => discardDraft(db, req.params.id, { actor: actorOf(req) }));
  app.post('/api/email/drafts/:id/archive', async (req) => {
    human(req);
    return archiveDraft(db, req.params.id, { actor: actorOf(req) });
  });
  app.post('/api/email/drafts/:id/restore', async (req) => {
    human(req);
    return restoreDraft(db, req.params.id, { actor: actorOf(req) });
  });
  app.post('/api/email/drafts/:id/send', async (req) => {
    // Pressing Send is the owner's approval, so the automation token can't do it.
    if (accessOf(req).automation || accessOf(req).manager) throw forbidden('Sending needs the owner');
    return sendDraft(db, req.params.id, req.body || {}, { actor: actorOf(req) });
  });
  app.post('/api/email/drafts/:id/reject', async (req) => rejectDraft(db, req.params.id, { feedback: req.body?.feedback }, { actor: actorOf(req) }));

  // F-720: Schedule an email to send later (in 1 hour, tomorrow, or custom date/time)
  app.post('/api/email/schedule', async (req) => {
    if (accessOf(req).automation) throw forbidden('Scheduling an email needs a person');
    const b = req.body || {};
    const to = String(b.to || '').trim();
    const sendAt = String(b.sendAt || b.send_at || '').trim();
    if (!to) throw badRequest('Recipient email address is required.');
    if (!sendAt || Number.isNaN(Date.parse(sendAt))) throw badRequest('A valid send time is required.');
    const actor = actorOf(req);
    const { rows } = await db.query(
      `INSERT INTO scheduled_emails (account_id, to_addr, cc_addr, bcc_addr, subject, body, thread_id, reply_to_message_id, record_type, record_id, send_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        b.accountId || b.mailbox || null,
        to,
        b.cc || null,
        b.bcc || null,
        String(b.subject || ''),
        String(b.body || ''),
        b.threadId || null,
        b.replyToMessageId || null,
        b.recordType || null,
        b.recordId || null,
        new Date(sendAt).toISOString(),
        actor,
      ],
    );
    await audit(db, { actor, action: 'schedule', recordType: 'scheduled_email', recordId: rows[0].id });
    return { scheduled: rows[0] };
  });

  // F-713: Short AI summary at top of multi-message email threads (cached per thread + message count)
  app.get('/api/email/:id/thread-summary', async (req) => {
    const email = await getEmail(db, req.params.id);
    const thread = Array.isArray(email?.thread) ? email.thread : Array.isArray(email?.earlier) ? [email, ...email.earlier] : [];
    const count = thread.length;
    if (count < 2) return { summary: null, count };
    const threadKey = String(email.thread_id || email.subject || email.id).slice(0, 200);
    try {
      const { rows } = await db.query(
        'SELECT summary, message_count FROM email_thread_summaries WHERE thread_key = $1',
        [threadKey],
      );
      if (rows[0] && Number(rows[0].message_count) === count && rows[0].summary) {
        return { summary: rows[0].summary, count, cached: true };
      }
    } catch { /* ignore if cache table unavailable */ }

    const snippet = thread.slice(0, 8).map((m) => {
      const who = m.from_name || m.from_address || 'Sender';
      const text = String(m.body_text || m.snippet || '').replace(/\s+/g, ' ').slice(0, 350);
      return `${who}: ${text}`;
    }).join('\n');

    let summary = null;
    try {
      const out = await chatJson({
        db,
        feature: 'email_thread_summary',
        system: 'Summarise this email thread in 1 to 2 short, plain UK English sentences. Return ONLY JSON: {"summary": string}. Focus on the current status and any open question or next step.',
        user: `Subject: ${email.subject || '(no subject)'}\n\n${snippet}`,
        maxTokens: 160,
      });
      summary = String(out?.summary || '').trim().slice(0, 400) || null;
    } catch {
      const latest = thread[0];
      summary = `${count} messages in this thread. Latest from ${latest?.from_name || latest?.from_address || 'sender'}: ${String(latest?.snippet || latest?.body_text || '').replace(/\s+/g, ' ').slice(0, 160)}`;
    }

    if (summary) {
      try {
        await db.query(
          `INSERT INTO email_thread_summaries (thread_key, summary, message_count, updated_at)
           VALUES ($1, $2, $3, now())
           ON CONFLICT (thread_key) DO UPDATE SET summary = EXCLUDED.summary, message_count = EXCLUDED.message_count, updated_at = now()`,
          [threadKey, summary, count],
        );
      } catch { /* ignore */ }
    }
    return { summary, count };
  });

  // F-715: Reusable signature snippets + per-account auto-signature selection
  app.get('/api/email/signatures', async () => {
    const { rows } = await db.query(
      `SELECT value FROM settings WHERE key = 'email_signatures' ORDER BY effective_from DESC LIMIT 1`,
    );
    const val = rows[0]?.value || {};
    return {
      snippets: Array.isArray(val.snippets) ? val.snippets : [],
      perAccount: val.perAccount && typeof val.perAccount === 'object' ? val.perAccount : {},
    };
  });

  app.put('/api/email/signatures', async (req) => {
    human(req);
    const b = req.body || {};
    const snippets = Array.isArray(b.snippets)
      ? b.snippets.map((s) => ({
          id: String(s.id || Math.random().toString(36).slice(2, 10)),
          name: String(s.name || 'Signature').trim().slice(0, 80),
          body: String(s.body || '').slice(0, 2000),
        })).filter((s) => s.body.trim())
      : [];
    const perAccount = b.perAccount && typeof b.perAccount === 'object' ? b.perAccount : {};
    const value = { snippets, perAccount };
    await db.query(
      `INSERT INTO settings (key, value, effective_from)
       VALUES ('email_signatures', $1::jsonb, CURRENT_DATE)
       ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value`,
      [JSON.stringify(value)],
    );
    await audit(db, { actor: actorOf(req), action: 'update', recordType: 'settings', recordId: 'email_signatures' });
    return value;
  });
}
