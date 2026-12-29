// Approval queue. An assistant (Hermes, n8n) proposes; a person approves or rejects (Today page or
// a Home Assistant phone notification); the executor polls for approved items, carries them out
// and reports back. The app itself never sends anything.
import {reviewEngagement} from './engagementReview.js';
import {pageChange,prepareChange,applyChange} from './pageChanges.js';
import { audit } from './audit.js';
import { badRequest, conflict, notFound } from './errors.js';
import { newId } from './ids.js';
import { createFollowUp, isFollowUp, prepareFollowUp } from './followUps.js';
import { withReplyCode } from './replyCode.js';
import { setting } from './settings.js';
import { editedCall, isCallRequest, prepareCall, replaceWaiting } from './callRequests.js';
import { isKillSwitchOn, resolveAutonomyTier } from './autopilot.js';
import { sendDirectGmail } from './googleDirect.js';
import { filesToSend } from './filesToSend.js';
import { publishEvent } from './events.js';
import { rememberApproval } from './recipes/emailApprovals.js';

const KINDS = ['email', 'message', 'ledger', 'freeagent', 'task', 'payment', 'call', 'recipe', 'other'];

export async function expireOld(db) {
  await db.query("UPDATE approvals SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at < now()");
}

export async function createApproval(db, body, { actor = 'automation', notify = null } = {}) {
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
      return pending ? {approval:pending,reused:true} : {approval:await insertApproval(tx,proposal,actor,cfg)};
    });
    return reused ? approval : notifyApproval(db,approval,notify,cfg);
  }
  const a = pageChange(body) ? await db.transaction(async tx=>insertApproval(tx,await prepareChange(tx,body),actor,cfg)) : isFollowUp(body)
    ? await db.transaction(async tx => insertApproval(tx, await prepareFollowUp(tx,body), actor,cfg))
    : body.kind==='call' && body.record_type!=='recipe_run'
    ? await db.transaction(async tx => {
      const ready = await prepareCall(tx,body);
      await replaceWaiting(tx,ready.record_id,{actor});
      return insertApproval(tx,ready,actor,cfg);
    })
    : await insertApproval(db,body,actor,cfg);
  return notifyApproval(db,a,notify,cfg);
}

export async function notifyApproval(db,a,notify,cfg) {
  if (notify && (cfg||await setting(db,'approvals'))?.notify !== false) {
    try {
      if (await notify(a)) await db.query('UPDATE approvals SET notified_at = now() WHERE id = $1', [a.id]);
    } catch {
      // A failed notification must not lose the proposal. It is still on Today.
    }
  }
  return a;
}

async function insertApproval(db, body, actor, cfg) {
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
  if (body.autonomyCategory) {
    const { tier, undoWindowMinutes } = await resolveAutonomyTier(db, body.autonomyCategory, { quoteAmount: body.quoteAmount });
    autonomyTier = tier;
    if (tier === 'undo') {
      autoApproveAt = new Date(Date.now() + undoWindowMinutes * 60000).toISOString();
    }
  }
  const summaryText = body.summary ? String(body.summary).slice(0, 4000) : null;
  const finalSummary = autonomyTier === 'undo' && summaryText
    ? `${summaryText}\n\n(Auto-approves in ${Math.max(1, Math.round((Date.parse(autoApproveAt) - Date.now()) / 60000))} min unless cancelled.)`.slice(0, 4000)
    : summaryText;
  const { rows } = await db.query(
    `INSERT INTO approvals (id, kind, title, summary, payload, record_type, record_id, entity_id, executor, requested_by, expires_at, dedupe_key, autonomy_tier, auto_approve_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12, $13, $14::timestamptz) RETURNING *`,
    [newId(), kind, title.slice(0, 200), finalSummary, JSON.stringify(payload),
      body.record_type ? String(body.record_type).slice(0, 40) : null, body.record_id ? String(body.record_id).slice(0, 80) : null,
      body.entity_id || null, String(body.executor || 'n8n').slice(0, 40), actor, expiresAt, body.dedupe_key ? String(body.dedupe_key).slice(0, 2000) : null,
      autonomyTier, autoApproveAt],
  );
  const a = rows[0];
  await audit(db, { actor, action: 'propose', recordType: 'approvals', recordId: a.id, after: a });
  publishEvent('approval', { id: a.id, status: a.status, kind: a.kind });
  if (autonomyTier === 'auto' && !(await isKillSwitchOn(db))) {
    try {
      return await decide(db, a.id, { decision: 'approve', note: 'Auto-approved by autonomy tier' }, { actor: 'autopilot' });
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

/** approve | reject (or deny), by a person. Only pending items; edits to the payload may come with approval. */
export async function decide(db, id, { decision, note = null, payload = undefined, choice = undefined, text = undefined }, { actor, edits = null, storage = null }) {
  const before = await get(db, id);
  if (before.status !== 'pending') throw conflict(`Already ${before.status}`);
  const normDecision = decision === 'deny' ? 'reject' : decision;
  if (!['approve', 'reject'].includes(normDecision)) throw badRequest('decision is approve or reject');
  const status = normDecision === 'approve' ? 'approved' : 'rejected';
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
    // What was shown is what is approved. Only who is left out, and whether to remember it, can be chosen.
    const known = before.payload.messages.map((m) => m.key);
    const skip = (Array.isArray(nextPayload.skip) ? nextPayload.skip : []).filter((k) => known.includes(k));
    if (skip.length === known.length) throw badRequest('Leave at least one person in, or reject it.');
    nextPayload = { ...before.payload, skip, remember: nextPayload.remember !== false };
  }
  if (status==='approved' && isCallRequest(before)) nextPayload = editedCall(before.payload, nextPayload);
  if (status==='approved' && before.record_type==='engagement') {
    return db.transaction(async tx=>saveDecision(tx,before,status,actor,note,await reviewEngagement(tx,before,nextPayload),decision));
  }
  if (status==='approved' && pageChange(before)) {
    if (before.payload.action==='record_change' && (payload!==undefined || choice!==undefined))
      throw badRequest('Reject and request a fresh change to edit the proposal.');
    return db.transaction(async tx=>{
      // Values the owner changed in the Action window get the same checks as a fresh proposal.
      const change = edits ? JSON.parse(JSON.stringify(await prepareChange(tx,{...before,payload:edits}))) : before;
      await saveDecision(tx,before,status,actor,note,change,decision);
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
      const approved = await saveDecision(tx,before,status,actor,note,proposal,decision);
      const result = await createFollowUp(tx,approved,actor);
      return complete(tx,id,{result},{actor:'app'});
    });
  }
  if (status === 'approved' && isFollowUp({payload:nextPayload})) throw badRequest('Queue a new project task.');
  const saved = await saveDecision(db,before,status,actor,note,{...before,payload:nextPayload},decision);
  if (status === 'approved') await rememberApproval(db, before, saved, actor);
  if (status === 'approved' && saved.kind === 'email' && saved.payload?.action === 'send_email') {
    const emailCfg = await setting(db, 'email');
    if (emailCfg?.sendVia === 'google' || saved.executor === 'google') {
      try {
        const withCode = { ...saved.payload, ...withReplyCode(emailCfg, saved.id, { body: saved.payload.body }) };
        const result = await sendDirectGmail(db, process.env, {
          to: withCode.to,
          cc: withCode.cc,
          subject: withCode.subject,
          body: withCode.body,
          html: withCode.html,
          inReplyTo: withCode.inReplyTo,
          references: withCode.references,
          from: withCode.mailbox,
          files: await filesToSend(db, storage, saved.file_ids),
        });
        return complete(db, id, { ok: true, result }, { actor: 'google' });
      } catch (err) {
        return complete(db, id, { ok: false, result: { error: err?.message || 'Google send failed' } }, { actor: 'google' });
      }
    }
  }
  return saved;
}

async function saveDecision(db,before,status,actor,note,proposal,decision) {
  const { id } = before;
  const { rows } = await db.query(
    `UPDATE approvals SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, payload = $5, title = $6, summary = $7, updated_at = now()
     WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, status, actor, note ? String(note).slice(0, 1000) : null, JSON.stringify(proposal.payload), proposal.title, proposal.summary],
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
  await audit(db, { actor, action: ok ? 'done' : 'failed', recordType: 'approvals', recordId: id, before, after: rows[0] });
  return rows[0];
}

/**
 * Home Assistant phone notification with Approve / Reject buttons (HA companion app actions).
 * Config: HA_URL, HA_TOKEN (long-lived access token), HA_NOTIFY_SERVICE (e.g. mobile_app_my_phone).
 */
export function homeAssistantNotifier({ url, token, service, fetchImpl = fetch }) {
  if (!url || !token || !service) return null;
  return async (a) => {
    const res = await fetchImpl(`${url.replace(/\/$/, '')}/api/services/notify/${encodeURIComponent(service)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        title: 'Approval needed',
        message: `${a.title}${a.summary ? `\n${a.summary.slice(0, 300)}` : ''}`,
        data: {
          tag: `approval-${a.id}`,
          actions: [
            { action: `PROPERTY_OS_APPROVE_${a.id}`, title: 'Approve' },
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
  return async (a) => {
    const base = String((typeof appUrl === 'function' ? appUrl() : appUrl) || '').replace(/\/$/, '');
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(secret ? { 'x-webhook-secret': secret } : {}) },
      body: JSON.stringify({
        event: 'approval.created',
        approval: { id: a.id, kind: a.kind, title: a.title, summary: a.summary, executor: a.executor, entity_id: a.entity_id, created_at: a.created_at },
        decide: { method: 'POST', url: `${base}/api/approvals/${a.id}/decide`, approve: { decision: 'approve' }, reject: { decision: 'reject' } },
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
  return async (a) => {
    let ok = false;
    for (const fn of fns) {
      try { if (await fn(a)) ok = true; } catch { /* keep going */ }
    }
    return ok;
  };
}
