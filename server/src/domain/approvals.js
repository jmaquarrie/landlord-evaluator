// Approval queue. An assistant (Hermes, n8n) proposes; a person approves or rejects (Today page or
// a Home Assistant phone notification); the executor polls for approved items, carries them out
// and reports back. A message only becomes approved through sendGate.js.
import {reviewEngagement} from './engagementReview.js';
import {pageChange,prepareChange,applyChange} from './pageChanges.js';
import { audit } from './audit.js';
import { badRequest, conflict, notFound } from './errors.js';
import { forbidden } from './access.js';
import { newId } from './ids.js';
import { createFollowUp, isFollowUp, prepareFollowUp } from './followUps.js';
import { withReplyCode } from './replyCode.js';
import { setting } from './settings.js';
import { editedCall, isCallRequest, prepareCall, replaceWaiting } from './callRequests.js';
import { isKillSwitchOn, resolveAutonomyTier } from './autopilot.js';
import { sendDirectGmail } from './googleDirect.js';
import { filesToSend } from './filesToSend.js';
import { publishEvent } from './events.js';
import { clearanceFor, isMessage, mayApproveFrom, releasedOnly, releaseFor } from './sendGate.js';

const KINDS = ['email', 'message', 'ledger', 'freeagent', 'task', 'payment', 'call', 'recipe', 'other'];

export async function expireOld(db) {
  await db.query("UPDATE approvals SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < now()");
}

/**
 * `way` says which switch in Settings › Message approval covers a message, and only code in the app can say it: a
 * request can't. Without one it was written outside, so it always asks. `place` is given when a person pressed Send
 * themselves, which is their approval unless that switch says to ask first.
 */
export async function createApproval(db, body, { actor = 'automation', notify = null, way = null, place = null, quoteAmount = null, storage = null, fileIds = null, env = process.env, fetchImpl = fetch } = {}) {
  const given = { way, place, quoteAmount, storage, fileIds, env, fetchImpl };
  const cfg = (await setting(db, 'approvals')) || {};
  // Saving an invoice or touching FreeAgent is only ever chosen by the owner, in the Action window.
  if (body.payload?.action==='file_document') {
    const { outcome:_o, invoice:_i, payment:_p, href:_h, ...payload } = body.payload;
    body = { ...body, payload };
  }
  if (body.payload?.action==='record_change') {
    const {approval,reused} = await db.transaction(async tx=>{
      const proposal = await prepareChange(tx,body);
      // Serialise retries with identical targets, including creates without an ID.
      const key = [proposal.payload.type,proposal.record_id || '',proposal.payload.operation].join('/');
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))',[key]);
      const pending = (await tx.query(`SELECT * FROM approvals WHERE status='pending'
        AND (expires_at IS NULL OR expires_at>now()) AND payload=$1::jsonb
        AND record_id IS NOT DISTINCT FROM $2 LIMIT 1`,[JSON.stringify(proposal.payload),proposal.record_id || null])).rows[0];
      return pending ? {approval:pending,reused:true} : {approval:await insertApproval(tx,proposal,actor,cfg,given)};
    });
    return reused ? approval : notifyApproval(db,approval,notify,cfg);
  }
  const a = pageChange(body) ? await db.transaction(async tx=>insertApproval(tx,await prepareChange(tx,body),actor,cfg,given)) : isFollowUp(body)
    ? await db.transaction(async tx => insertApproval(tx, await prepareFollowUp(tx,body), actor,cfg,given))
    : body.kind==='call' && (!way || way==='assistant')
    ? await db.transaction(async tx => {
      const ready = await prepareCall(tx,body);
      await replaceWaiting(tx,ready.record_id,{actor});
      return insertApproval(tx,ready,actor,cfg,given);
    })
    : await insertApproval(db,body,actor,cfg,given);
  return notifyApproval(db,a,notify,cfg);
}

export async function notifyApproval(db,a,notify,cfg) {
  if (notify && a.status === 'pending' && (cfg||await setting(db,'approvals'))?.notify !== false) {
    try {
      if (await notify(a, { canApprove: await mayApproveFrom(db, a, 'links') })) await db.query('UPDATE approvals SET notified_at = now() WHERE id = $1', [a.id]);
    } catch {
      // A failed notification must not lose the proposal. It is still on Today.
    }
  }
  return a;
}

async function insertApproval(db, body, actor, cfg, { way: givenWay, place, quoteAmount, storage, fileIds, env, fetchImpl }) {
  const title = String(body?.title || '').trim();
  if (!title) throw badRequest('title is required');
  const kind = KINDS.includes(body.kind) ? body.kind : 'other';
  const days = Number(body.expiresInDays ?? cfg.expireAfterDays) || 0;
  const hours = Number(body.expiresInHours) || 0;
  const expiresAt = body.expiresAt
    ? new Date(body.expiresAt).toISOString()
    : hours > 0
      ? new Date(Date.now() + hours * 3600000).toISOString()
      : days > 0
        ? new Date(Date.now() + days * 86400000).toISOString()
        : null;
  const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};
  if (JSON.stringify(payload).length > 200000) throw badRequest('payload is too big');
  let autonomyTier = null;
  let autoApproveAt = null;
  const way = isMessage({ kind, payload }) ? givenWay || 'outside' : null;
  // A recipe's messages are let go by its engine, which knows what was approved in the run.
  if (way && !way.startsWith('recipe_')) {
    const { tier, undoWindowMinutes } = await resolveAutonomyTier(db, way, { quoteAmount });
    autonomyTier = tier;
    // Outreach is only checked once its plan is saved, so it goes on the next minute's round.
    const soon = tier === 'auto' && body.record_type === 'engagement';
    if (soon) autonomyTier = 'undo';
    if (tier === 'undo' || soon) autoApproveAt = new Date(Date.now() + (soon ? 0 : undoWindowMinutes * 60000)).toISOString();
  }
  const summaryText = body.summary ? String(body.summary).slice(0, 4000) : null;
  const finalSummary = autonomyTier === 'undo' && summaryText
    ? `${summaryText}\n\n(Goes in ${Math.max(1, Math.round((Date.parse(autoApproveAt) - Date.now()) / 60000))} min unless you stop it.)`.slice(0, 4000)
    : summaryText;
  const { rows } = await db.query(
    `INSERT INTO approvals (id, kind, title, summary, payload, record_type, record_id, entity_id, executor, requested_by, expires_at, dedupe_key, autonomy_tier, auto_approve_at, way, file_ids)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12, $13, $14::timestamptz, $15, $16) RETURNING *`,
    [newId(), kind, title.slice(0, 200), finalSummary, JSON.stringify(payload),
      body.record_type ? String(body.record_type).slice(0, 40) : null, body.record_id ? String(body.record_id).slice(0, 80) : null,
      body.entity_id || null, String(body.executor || 'n8n').slice(0, 40), actor, expiresAt, body.dedupe_key ? String(body.dedupe_key).slice(0, 2000) : null,
      autonomyTier, autoApproveAt, way, fileIds || []],
  );
  const a = rows[0];
  await audit(db, { actor, action: 'propose', recordType: 'approvals', recordId: a.id, after: a });
  publishEvent('approval', { id: a.id, status: a.status, kind: a.kind });
  // They pressed Send, and that way of sending doesn't ask twice.
  if (autonomyTier === 'auto' && place) return decide(db, a.id, { decision: 'approve' }, { actor, place, storage, env, fetchImpl });
  if (autonomyTier === 'auto' && !(await isKillSwitchOn(db))) {
    try {
      return await decide(db, a.id, { decision: 'approve', note: 'Sent without asking, as set in Message approval' }, { actor: 'autopilot', storage, env, fetchImpl });
    } catch {
      return a;
    }
  }
  return a;
}

export async function listApprovals(db, { recordId = null, status = null, executor = null, limit = 100, todayAccount = null } = {}) {
  await expireOld(db);
  const where = [];
  const params = [];
  if (status) { params.push(String(status).split(',')); where.push(`status = ANY($${params.length})`); }
  if (recordId) {
    // Include approvals whose destination is inferred from payload references or a route.
    const ref = '$' + params.push(String(recordId));
    where.push(`(a.record_id=${ref} OR a.entity_id=${ref} OR strpos(a.payload::text,${ref})>0)`);
  }
  if (executor) { params.push(executor); where.push(`executor = $${params.length}`); }
  // Only the sender chosen in Settings › Email is offered approved emails. Otherwise a Hermes job left
  // running beside n8n could send the same one twice.
  if (executor === 'hermes' && String(status) === 'approved') {
    // Its copy has no files with it, so one that needs them waits for a sender that can.
    where.push("a.file_ids = '{}'");
    where.push(`NOT (a.kind = 'email' AND a.payload->>'action' = 'send_email' AND EXISTS (SELECT 1 FROM (
      SELECT value FROM settings WHERE key = 'email' ORDER BY effective_from DESC LIMIT 1) s WHERE s.value->>'sendVia' = 'n8n'))`);
  }
  const join = todayAccount
    ? 'LEFT JOIN decision_snoozes s ON s.approval_id = a.id AND s.account_key = $' + params.push(todayAccount)
    : '';
  const extra = todayAccount ? ', s.until_at AS snoozed_until' : '';
  const order = todayAccount ? 'COALESCE(s.until_at > now(), false), ' : '';
  const { rows } = await db.query(
    `SELECT a.*${extra} FROM approvals a ${join} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY ${order}created_at DESC LIMIT ${Math.min(500, Number(limit) || 100)}`,
    params,
  );
  // This is where Hermes and n8n pick messages up, so permission is checked again here.
  if (executor && String(status) === 'approved') rows.splice(0, rows.length, ...await releasedOnly(db, rows, { actor: 'app' }));
  if (executor !== 'hermes' || String(status) !== 'approved') return rows;
  // Hermes sends the body it is given, so its copy carries the reply code. The approval itself doesn't change.
  const settings = await setting(db, 'email');
  return rows.map((a) => (a.kind === 'email' && a.payload?.action === 'send_email'
    ? { ...a, payload: { ...a.payload, ...withReplyCode(settings, a.id, { body: a.payload.body }) } } : a));
}

export async function snoozeDecision(db, id, account, until, actor) {
  const time = typeof until === 'string' ? Date.parse(until) : NaN;
  if (until !== null && (!Number.isFinite(time) || time <= Date.now()))
    throw badRequest('Choose a future date and time.');
  return db.transaction(async tx => {
    const { rows: [item] } = await tx.query('SELECT status, expires_at FROM approvals WHERE id=$1 FOR UPDATE', [id]);
    if (!item) throw notFound('Approval not found');
    const expiry = item.expires_at && +new Date(item.expires_at);
    if (item.status !== 'pending' || (expiry && expiry <= Date.now())) throw conflict('This decision is no longer pending.');
    if (expiry && time >= expiry) throw badRequest('Choose a time before this decision expires.');
    const keys = [id, account];
    const before = (await tx.query('SELECT until_at FROM decision_snoozes WHERE approval_id=$1 AND account_key=$2', keys)).rows[0];
    const snoozed_until = until === null ? null : new Date(time).toISOString();
    if (snoozed_until) {
      await tx.query(`INSERT INTO decision_snoozes (approval_id,account_key,until_at) VALUES ($1,$2,$3)
        ON CONFLICT (approval_id,account_key) DO UPDATE SET until_at=excluded.until_at`, [...keys, snoozed_until]);
    } else {
      await tx.query('DELETE FROM decision_snoozes WHERE approval_id=$1 AND account_key=$2', keys);
    }
    await audit(tx, { actor, action: snoozed_until ? 'snooze' : 'restore', recordType:'approvals',
      recordId:id, before, after:{until_at:snoozed_until} });
    return { snoozed_until };
  });
}

async function get(db, id) {
  const a = (await db.query('SELECT * FROM approvals WHERE id = $1', [id])).rows[0];
  if (!a) throw notFound('Approval not found');
  return a;
}

/**
 * approve | reject (or deny). Only pending items; edits to the payload may come with approval. `place` says a person
 * did it, and where. Without it a message goes only if its switch, its recipe's override or `cover` allows it.
 */
export async function decide(db, id, { decision, note = null, payload = undefined, choice = undefined, text = undefined }, { actor, edits = null, storage = null, place = null, cover = null, env = process.env, fetchImpl = fetch }) {
  const by = { place, cover };
  const before = await get(db, id);
  if (before.way === 'assistant' && decision === 'approve' && place !== 'app') throw forbidden('Review this Maestro request in NectarOS.');
  if (before.status !== 'pending') throw conflict(`Already ${before.status}`);
  const normDecision = decision === 'deny' ? 'reject' : decision;
  if (!['approve', 'reject'].includes(normDecision)) throw badRequest('decision is approve or reject');
  const status = normDecision === 'approve' ? 'approved' : 'rejected';
  if (status==='approved' && before.way==='assistant' && before.requested_by==='Maestro' && before.dedupe_key?.startsWith('agent_watch:')) {
    const checks=await db.query(`SELECT f.status,c.email,c.deleted_at FROM agent_findings f
      JOIN contacts c ON c.id=f.agent_contact_id WHERE f.approval_id=$1`,[id]);
    if (!checks.rows.length || checks.rows.some(r=>r.deleted_at || r.status!=='open' || r.email!==before.payload.to))
      throw conflict('Agent details or questions changed. Reject this draft and review the current findings.');
  }
  let nextPayload = payload && typeof payload === 'object' && normDecision === 'approve' ? payload : before.payload;
  if (choice !== undefined && normDecision === 'approve') {
    nextPayload = { ...(nextPayload && typeof nextPayload === 'object' ? nextPayload : {}), choice };
  }
  if (status === 'approved' && before.payload?.rent_ledger_entry_id) {
    const entry = (await db.query('SELECT * FROM rent_ledger_entries WHERE id=$1', [before.payload.rent_ledger_entry_id])).rows[0];
    if (!entry || JSON.stringify(before.payload.rent_snapshot) !== JSON.stringify(
      [entry.expected_amount, entry.received_amount, entry.status, entry.due_on, entry.discrepancy_flags],
    )) throw badRequest('Rent details have changed. Reject this request and review the ledger again.');
    const { checkChase } = await import('./rentLedger.js');
    await checkChase(db, entry);
  }
  if (status === 'approved' && before.payload?.mustChoose) {
    // A question needs an answer: pressing Approve without one used to take the first in the list.
    const picked = nextPayload.choice == null ? null : (before.payload.options || []).find((o) => o.key === String(nextPayload.choice));
    const answer = before.payload.allowText ? String(text ?? nextPayload.text ?? '').trim().slice(0, 2000) : '';
    if (nextPayload.choice != null && nextPayload.choice !== '' && !picked) throw badRequest('That is not one of the choices.');
    if (!picked && !answer) throw badRequest(before.payload.options?.length ? 'Choose one first.' : 'Write an answer first.');
    nextPayload = { ...before.payload, choice: picked?.key ?? null, text: answer || null };
  }
  if (status === 'approved' && before.payload?.action === 'approve_emails') {
    // What was shown is what is approved. Only who is left out can be chosen.
    const known = before.payload.messages.map((m) => m.key);
    const skip = (Array.isArray(nextPayload.skip) ? nextPayload.skip : []).filter((k) => known.includes(k));
    if (skip.length === known.length) throw badRequest('Leave at least one person in, or reject it.');
    nextPayload = { ...before.payload, skip };
  }
  // A recipe sends what it worked out. It can be refused here, not reworded.
  if (['recipe_text', 'recipe_call'].includes(before.payload?.action)) nextPayload = before.payload;
  if (status==='approved' && isCallRequest(before)) nextPayload = editedCall(before.payload, nextPayload);
  if (status==='approved' && before.record_type==='engagement') {
    return db.transaction(async tx=>saveDecision(tx,before,status,actor,note,await reviewEngagement(tx,before,nextPayload),decision,by));
  }
  if (status==='approved' && pageChange(before)) {
    if (before.payload.action==='record_change' && (payload!==undefined || choice!==undefined))
      throw badRequest('Reject and request a fresh change to edit the proposal.');
    return db.transaction(async tx=>{
      // Values the owner changed in the Action window get the same checks as a fresh proposal.
      const change = edits ? JSON.parse(JSON.stringify(await prepareChange(tx,{...before,payload:edits}))) : before;
      await saveDecision(tx,before,status,actor,note,change,decision,by);
      const result=await applyChange(tx,change,actor);
      return complete(tx,id,{result},{actor:'app'});
    });
  }
  if(status==='approved' && pageChange({payload:nextPayload})) throw badRequest('Queue a new page change.');
  if(status==='approved' && [before.payload.action,nextPayload.action].includes('publish_agent') && payload!==undefined)
    throw badRequest('Queue the current agent revision from Agent Workshop.');
  if (status === 'approved' && isFollowUp(before)) {
    if (nextPayload.action && nextPayload.action !== before.payload.action) throw badRequest('The task action cannot change.');
    return db.transaction(async tx => {
      const edited = { ...before.payload, name: nextPayload.name ?? before.payload.name,
        due_on: nextPayload.due_on === undefined ? before.payload.due_on : nextPayload.due_on };
      const proposal = await prepareFollowUp(tx,{...before,payload:edited},{editing:id});
      const approved = await saveDecision(tx,before,status,actor,note,proposal,decision,by);
      const result = await createFollowUp(tx,approved,actor);
      return complete(tx,id,{result},{actor:'app'});
    });
  }
  if (status === 'approved' && isFollowUp({payload:nextPayload})) throw badRequest('Queue a new project task.');
  const saved = await saveDecision(db,before,status,actor,note,{...before,payload:nextPayload},decision,by);
  if (status === 'approved' && saved.kind === 'email' && saved.payload?.action === 'send_email') {
    const emailCfg = await setting(db, 'email');
    if (emailCfg?.sendVia === 'google' || saved.executor === 'google') {
      try {
        const withCode = { ...saved.payload, ...withReplyCode(emailCfg, saved.id, { body: saved.payload.body }) };
        const result = await sendDirectGmail(db, env, {
          to: withCode.to,
          cc: withCode.cc,
          subject: withCode.subject,
          body: withCode.body,
          html: withCode.html,
          inReplyTo: withCode.inReplyTo,
          references: withCode.references,
          from: withCode.mailbox,
          files: await filesToSend(db, storage, saved.file_ids),
          clearance: await clearanceFor(db, saved.id, { sending: withCode }),
        }, { fetchImpl });
        return complete(db, id, { ok: true, result }, { actor: 'google' });
      } catch (err) {
        return complete(db, id, { ok: false, result: { error: err?.message || 'Google send failed' } }, { actor: 'google' });
      }
    }
  }
  // A mail service that sends as soon as it is asked (MAIL_WEBHOOK_URL) is only asked once the email is approved.
  if (status === 'approved' && saved.kind === 'email' && saved.executor === 'webhook') {
    try {
      const { mailWebhook } = await import('./recipes/providers.js');
      return complete(db, id, { ok: true, result: await mailWebhook(db, saved, { url: env.MAIL_WEBHOOK_URL, fetchImpl }) }, { actor: 'webhook' });
    } catch (err) {
      return complete(db, id, { ok: false, result: { error: err?.message || 'The mail service refused it' } }, { actor: 'webhook' });
    }
  }
  return saved;
}

async function saveDecision(db,before,status,actor,note,proposal,decision,by) {
  const { id } = before;
  const release = status === 'approved' ? await releaseFor(db, before, proposal.payload, by) : { released_by: null, covered_by: null };
  const { rows } = await db.query(
    `UPDATE approvals SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, payload = $5, title = $6, summary = $7, released_by = $8, covered_by = $9, updated_at = now()
     WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, status, actor, note ? String(note).slice(0, 1000) : null, JSON.stringify(proposal.payload), proposal.title, proposal.summary, release.released_by, release.covered_by],
  );
  if (!rows[0]) throw conflict('Decided by someone else just now');
  await audit(db, { actor, action: decision, recordType: 'approvals', recordId: id, before, after: rows[0] });
  publishEvent('approval', { id, status: rows[0].status, kind: rows[0].kind });
  return rows[0];
}

/** The executor reports what happened to an approved item. */
export async function complete(db, id, { ok = true, result = null }, { actor }) {
  const before = await get(db, id);
  if (before.status !== 'approved') throw conflict(`Only approved items can be completed (this one is ${before.status})`);
  const { rows } = await db.query(
    'UPDATE approvals SET status = $2, executed_at = now(), result = $3, updated_at = now() WHERE id = $1 RETURNING *',
    [id, ok ? 'done' : 'failed', result === null ? null : JSON.stringify(result)],
  );
  const request=before.payload?.viewingRequest;
  if(ok && before.kind==='email' && before.way==='direct_email' && before.record_type==='deal'
      && request && ['book','cancel'].includes(request.purpose) && before.record_id===before.payload.dealId){
    const changed=await db.query(`UPDATE deals SET data=data||jsonb_build_object('awaitingViewing',$1::boolean),updated_at=now()
      WHERE id=$2 AND data->>'stage' IS NOT DISTINCT FROM $3 AND stage IS NOT DISTINCT FROM $4
      AND lower(trim(data->>'agentEmail'))=lower($5)
      AND (data->>'awaitingViewing') IS NOT DISTINCT FROM $6 RETURNING id`,
      [request.purpose==='book',before.record_id,request.dataStage,request.stage,before.payload.to?.[0],request.previous]);
    if(changed.rows.length)await audit(db,{actor,action:'update',recordType:'deals',recordId:before.record_id,
      after:{awaitingViewing:request.purpose==='book',approvalId:id}});
  }
  await audit(db, { actor, action: ok ? 'done' : 'failed', recordType: 'approvals', recordId: id, before, after: rows[0] });
  return rows[0];
}

/**
 * Home Assistant phone notification with Approve / Reject buttons (HA companion app actions).
 * Config: HA_URL, HA_TOKEN (long-lived access token), HA_NOTIFY_SERVICE (e.g. mobile_app_my_phone).
 */
export function homeAssistantNotifier({ url, token, service, fetchImpl = fetch }) {
  if (!url || !token || !service) return null;
  return async (a, { canApprove = true } = {}) => {
    const res = await fetchImpl(`${url.replace(/\/$/, '')}/api/services/notify/${encodeURIComponent(service)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Approval needed',
        message: `${a.title}${a.summary ? `\n${a.summary.slice(0, 300)}` : ''}`,
        data: {
          tag: `approval-${a.id}`,
          actions: [
            ...(canApprove ? [{ action: `PROPERTY_OS_APPROVE_${a.id}`, title: 'Approve' }] : []),
            { action: `PROPERTY_OS_REJECT_${a.id}`, title: 'Reject' },
          ],
        },
      }),
    });
    return res.ok;
  };
}

/**
 * Webhook notification (n8n, or anything that takes a POST): the approval as JSON plus the
 * addresses to approve or reject it. n8n can pass it on to Telegram, email or Hermes, and call
 * back with the automation token and X-Approval-Token (APPROVAL_TOKEN) when you tap a button.
 * Config: APPROVAL_WEBHOOK_URL, optional APPROVAL_WEBHOOK_SECRET (sent as X-Webhook-Secret).
 */
export function webhookNotifier({ url, secret = null, appUrl = null, fetchImpl = fetch }) {
  if (!url) return null;
  return async (a, { canApprove = true } = {}) => {
    const base = String((typeof appUrl === 'function' ? appUrl() : appUrl) || '').replace(/\/$/, '');
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(secret ? { 'x-webhook-secret': secret } : {}) },
      body: JSON.stringify({
        event: 'approval.created',
        approval: { id: a.id, kind: a.kind, title: a.title, summary: a.summary, executor: a.executor, entity_id: a.entity_id, created_at: a.created_at },
        decide: { method: 'POST', url: `${base}/api/approvals/${a.id}/decide`, ...(canApprove ? { approve: { decision: 'approve' } } : {}), reject: { decision: 'reject' } },
        open: base ? `${base}/#/` : null,
      }),
    });
    return res.ok;
  };
}

/** Several notifiers as one: true if any of them delivered. */
export function combineNotifiers(...list) {
  const fns = list.filter(Boolean);
  if (!fns.length) return null;
  return async (a, opts) => {
    let ok = false;
    for (const fn of fns) {
      try { if (await fn(a, opts)) ok = true; } catch { /* keep going */ }
    }
    return ok;
  };
}
