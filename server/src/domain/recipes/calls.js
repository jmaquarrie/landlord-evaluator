// Call record processing, phone normalization, contact/property matching,
// triage rule evaluation, inbox actions, DNC enforcement, and retention purge.

import { FULL_ACCESS } from '../access.js';
import { chatJson } from '../ai.js';
import { audit } from '../audit.js';
import { badRequest, notFound } from '../errors.js';
import { newId } from '../ids.js';
import { createRecord, ownerOn } from '../records.js';
import { templateOfType, projectFromTemplate } from '../projects.js';
import { setting } from '../settings.js';
import { buildDisclosure, checkSafetyGate, resolveOwnerName, writeRecipeAudit } from './safety.js';

export function normalizePhone(phone) {
  if (!phone) return '';
  let s = String(phone).trim().replace(/[\s\-().]/g, '');
  if (!s) return '';
  if (s.startsWith('0044')) s = `+44${s.slice(4)}`;
  else if (/^0[12378]\d{8,9}$/.test(s)) s = `+44${s.slice(1)}`;
  return s;
}

const DNC_TRANSCRIPT_REGEX = /\b(do not call|don't call me|stop calling|remove me from your list|take me off your list|never call)\b/i;

function transcriptToText(transcript) {
  if (!transcript) return '';
  if (typeof transcript === 'string') return transcript;
  if (Array.isArray(transcript)) {
    return transcript.map((t) => t?.text || t?.message || '').filter(Boolean).join(' ');
  }
  return '';
}

async function findContactByPhone(db, phone) {
  const norm = normalizePhone(phone);
  if (!norm) return null;
  const { rows } = await db.query('SELECT * FROM contacts WHERE deleted_at IS NULL AND phone IS NOT NULL');
  const matches = rows.filter((c) => normalizePhone(c.phone) === norm);
  return matches.length === 1 ? matches[0] : null;
}

async function resolvePropertyForCall(db, { contactId, runId, explicitPropertyId }) {
  if (explicitPropertyId) return explicitPropertyId;
  if (runId) {
    const r = (await db.query('SELECT property_id FROM recipe_runs WHERE id = $1', [runId])).rows[0];
    if (r?.property_id) return r.property_id;
  }
  if (!contactId) return null;

  // A shared agent's phone number alone cannot identify a property.
  const { rows } = await db.query(`
    SELECT id FROM properties WHERE letting_agent_id = $1
    UNION SELECT property_id FROM tenancies WHERE agent_contact_id = $1
    UNION SELECT record_id FROM record_links WHERE contact_id = $1 AND record_type = 'property'
    LIMIT 2`, [contactId]);
  return rows.length === 1 ? rows[0].id : null;
}

function ruleMatches(rule, { triage, inPropertyFile }) {
  if (!rule || rule.enabled === false) return false;
  const m = rule.match || {};
  if (m.always) return true;
  if (m.urgency && triage?.urgency !== m.urgency) return false;
  if (m.inPropertyFile && !inPropertyFile) return false;
  if (Array.isArray(m.categories) && !m.categories.includes(triage?.category)) return false;
  return Boolean(m.urgency || m.inPropertyFile || (Array.isArray(m.categories) && m.categories.length));
}

// Queue acceptance is not an outcome. Correlate even when the final webhook omits metadata.
export async function queueCall(db,result,{phone,contactId,propertyId,runId,stepRunId,now}) {
  if (!result.providerCallId) throw badRequest('The provider returned no call ID.');
  const {rows}=await db.query(`INSERT INTO call_records
    (id,direction,provider,provider_call_id,to_number,contact_id,property_id,run_id,step_run_id,started_at,status,summary,inbox_state)
    VALUES ($1,'outbound',$2,$3,$4,$5,$6,$7,$8,$9,'queued','Awaiting call report','read')
    ON CONFLICT (provider,provider_call_id) DO UPDATE SET
      run_id=coalesce(call_records.run_id,excluded.run_id),step_run_id=coalesce(call_records.step_run_id,excluded.step_run_id),
      contact_id=coalesce(call_records.contact_id,excluded.contact_id),property_id=coalesce(call_records.property_id,excluded.property_id)
    RETURNING *`,[newId(),result.provider || 'vapi',result.providerCallId,phone,contactId || null,
      propertyId || null,runId || null,stepRunId || null,now]);
  return rows[0];
}

export async function processCallEvent(
  db,
  event = {},
  { providers = null, notify = null, onStepWake = null, onInboundTrigger = null, now = new Date() } = {},
) {
  const provider = event.provider || 'mock';
  const providerCallId = event.providerCallId || event.provider_call_id || `call-${newId().slice(0, 10)}`;
  let queued;
  if (provider === 'vapi') {
    const seen = await db.query('SELECT * FROM call_records WHERE provider=$1 AND provider_call_id=$2',[provider,providerCallId]);
    queued = seen.rows[0];
    if (queued && queued.status!=='queued') return {...queued,duplicate:true};
    if (queued) event = {...event,direction:'outbound',toNumber:queued.to_number || event.toNumber,
      contactId:queued.contact_id || event.contactId,propertyId:queued.property_id || event.propertyId,
      runId:queued.run_id || event.runId,stepRunId:queued.step_run_id || event.stepRunId};
  }
  const direction = event.direction === 'outbound' ? 'outbound' : 'inbound';
  const fromNumber = event.fromNumber || event.from_number || null;
  const toNumber = event.toNumber || event.to_number || null;
  const runId = event.runId || event.run_id || event.metadata?.runId || null;
  const stepRunId = event.stepRunId || event.step_run_id || event.metadata?.stepRunId || null;

  const targetPhone = direction === 'inbound' ? fromNumber : toNumber;
  const contact = event.contactId
    ? (await db.query('SELECT * FROM contacts WHERE id = $1', [event.contactId])).rows[0] || null
    : await findContactByPhone(db, targetPhone);
  const propertyId = await resolvePropertyForCall(db, {
    contactId: contact?.id || null,
    runId,
    explicitPropertyId: event.propertyId || event.property_id || null,
  });
  const property = propertyId
    ? (await db.query('SELECT id, name, address FROM properties WHERE id = $1', [propertyId])).rows[0] || null
    : null;

  const transcript = Array.isArray(event.transcript)
    ? event.transcript
    : (event.transcript ? [{ speaker: 'transcript', text: String(event.transcript), atSec: 0 }] : []);

  let summary = event.summary || '';
  let triage = event.triage || null;
  let actionItems = Array.isArray(event.actionItems) ? event.actionItems : null;
  let extracted = event.extracted && typeof event.extracted === 'object' ? { ...event.extracted } : null;

  if ((!summary || !triage || !actionItems || !extracted) && providers?.llm) {
    const ai = await providers.llm.summariseAndTriageCall({
      transcript,
      summary,
      direction,
      fromNumber,
      contact,
      property,
    });
    if (!summary) summary = ai.summary || '';
    if (!triage) triage = ai.triage || { urgency: 'normal', category: 'other', reasons: [] };
    if (!actionItems) actionItems = ai.actionItems || [];
    extracted = { ...(ai.extracted || {}), ...(extracted || {}) };
  }

  if (!triage) {
    triage = {
      urgency: extracted?.urgency || 'normal',
      category: extracted?.category || 'other',
      reasons: [],
    };
  }
  if (!actionItems) actionItems = [];
  if (!summary) summary = `${direction === 'inbound' ? 'Inbound' : 'Outbound'} call (${event.status || 'completed'}).`;

  // Do-not-call enforcement
  const transcriptText = transcriptToText(transcript);
  const requestedDnc = Boolean(extracted?.doNotCall) || DNC_TRANSCRIPT_REGEX.test(transcriptText);
  if (requestedDnc) {
    extracted = { ...(extracted || {}), doNotCall: true };
    if (contact?.id) {
      const changed = await db.query('UPDATE contacts SET do_not_call = true, updated_at = now() WHERE id = $1 AND NOT do_not_call RETURNING id', [contact.id]);
      if (changed.rows.length) await audit(db,{actor:'calls',action:'update',recordType:'contacts',recordId:contact.id,
        before:{do_not_call:false},after:{do_not_call:true}});
      await writeRecipeAudit(db, {
        runId,
        stepRunId,
        actor: 'calls',
        type: 'contact.do_not_call',
        detail: { contactId: contact.id, providerCallId, phone: targetPhone },
      });
    }
    if (runId) {
      await db.query(
        `UPDATE recipe_runs SET status = 'cancelled', finished_at = $2, updated_at = $2
         WHERE id = $1 AND status IN ('running', 'waiting', 'awaiting_approval', 'paused')`,
        [runId, now.toISOString()],
      );
      await db.query(
        `UPDATE recipe_step_runs SET status = 'skipped', finished_at = $2, updated_at = $2
         WHERE run_id = $1 AND status IN ('pending', 'waiting', 'running')`,
        [runId, now.toISOString()],
      );
      await writeRecipeAudit(db, {
        runId,
        stepRunId,
        actor: 'calls',
        type: 'run.cancelled_dnc',
        detail: { providerCallId, contactId: contact?.id || null },
      });
    }
  }

  const limitsCfg = (await setting(db, 'recipe_limits')) || {};
  const triageCfg = (await setting(db, 'recipe_triage')) || { rules: [] };
  const retentionDays = Number(limitsCfg.recordingRetentionDays ?? 90) || 90;
  const recordingUrl = event.recordingUrl || event.recording_url || null;
  const recordingExpiresAt = recordingUrl
    ? new Date(now.getTime() + retentionDays * 86400000).toISOString()
    : null;

  const callId = newId();

  // Evaluate triage rules (first match wins)
  const inPropertyFile = Boolean(
    contact && (
      propertyId
      || ['agent', 'tenant', 'trade', 'tradesperson', 'landlord'].includes(contact.kind)
      || (Array.isArray(contact.trades) && contact.trades.length > 0)
    ),
  );
  const matchedRule = (triageCfg.rules || []).find((r) => ruleMatches(r, { triage, inPropertyFile })) || null;
  const actions = matchedRule?.actions || [];

  let inboxState = 'new';
  let forwardedTo = null;
  let retainUntil = null;
  const forwardEmail = limitsCfg.forwardEmail || null;

  if (actions.includes('forward') && forwardEmail && providers?.email?.forward) forwardedTo = forwardEmail;
  if (actions.includes('archiveSilent')) {
    inboxState = 'archived';
    const retainDays = Number(matchedRule?.retainDays ?? 7) || 7;
    retainUntil = new Date(now.getTime() + retainDays * 86400000).toISOString();
  }

  // Urgent calls always stay pinned in 'new' inbox state
  if (triage.urgency === 'urgent') {
    inboxState = 'new';
  }

  const startedAt = event.startedAt || event.started_at || now.toISOString();
  const durationSec = Math.max(0, Math.round(Number(event.durationSec ?? event.duration_sec ?? 0) || 0));
  const status = ['completed', 'no_answer', 'voicemail', 'busy', 'failed'].includes(event.status)
    ? event.status
    : 'completed';

  const { rows } = await db.query(
    `INSERT INTO call_records (
       id, direction, provider, provider_call_id, from_number, to_number,
       contact_id, property_id, run_id, step_run_id, started_at, duration_sec,
       status, recording_url, recording_expires_at, transcript, summary,
       action_items, extracted, triage, inbox_state, forwarded_to, retain_until
     ) VALUES (
       $1, $2, $3, $4, $5, $6,
       $7, $8, $9, $10, $11, $12,
       $13, $14, $15, $16, $17,
       $18, $19, $20, $21, $22, $23
     )
     ON CONFLICT (provider, provider_call_id) DO UPDATE SET
       status=excluded.status,duration_sec=excluded.duration_sec,started_at=excluded.started_at,
       from_number=excluded.from_number,to_number=coalesce(excluded.to_number,call_records.to_number),
       recording_url=excluded.recording_url,recording_expires_at=excluded.recording_expires_at,
       transcript=excluded.transcript,summary=excluded.summary,action_items=excluded.action_items,
       extracted=excluded.extracted,triage=excluded.triage,inbox_state=excluded.inbox_state,
       forwarded_to=excluded.forwarded_to,retain_until=excluded.retain_until,updated_at=now(),
       contact_id=coalesce(call_records.contact_id,excluded.contact_id),
       property_id=coalesce(call_records.property_id,excluded.property_id)
     WHERE call_records.status='queued'
     RETURNING *`,
    [
      callId, direction, provider, providerCallId, fromNumber, toNumber,
      contact?.id || null, propertyId, runId, stepRunId, startedAt, durationSec,
      status, recordingUrl, recordingExpiresAt, JSON.stringify(transcript), summary,
      JSON.stringify(actionItems), extracted ? JSON.stringify(extracted) : null,
      JSON.stringify(triage), inboxState, forwardedTo, retainUntil,
    ],
  );
  const savedCall = rows[0];
  if (!savedCall) {
    const existing = await db.query('SELECT * FROM call_records WHERE provider=$1 AND provider_call_id=$2', [provider, providerCallId]);
    return { ...existing.rows[0], duplicate: true };
  }

  if (actions.includes('push')) {
    const pushPayload = {
      title: triage.urgency === 'urgent' ? 'Urgent call received' : 'Call update',
      message: `${contact?.name || targetPhone || 'Unknown caller'}: ${summary}`,
      priority: triage.urgency === 'urgent' ? 'high' : 'default',
      runId,
      stepRunId,
    };
    if (providers?.notify) {
      await providers.notify.push(pushPayload).catch(() => {});
    } else if (typeof notify === 'function') {
      await notify(pushPayload).catch(() => {});
    }
  }

  if (actions.includes('forward') && forwardEmail && providers?.email?.forward) {
    await providers.email.forward({
      to: forwardEmail,
      subject: `[${triage.urgency.toUpperCase()}] Call from ${contact?.name || targetPhone || 'Unknown'}`,
      body: `${summary}\n\nCategory: ${triage.category}\nFrom: ${fromNumber || 'n/a'}\nTo: ${toNumber || 'n/a'}\n\nTranscript:\n${transcript.map((t) => `[${t.speaker}] ${t.text}`).join('\n')}`,
      runId,
      idempotencyKey: `call-forward:${provider}:${providerCallId}:${matchedRule?.id || 'rule'}`,
    }).catch(() => {});
  }

  if (actions.includes('logProperty') && propertyId) {
    const alreadyLogged = (await db.query(
      'SELECT id FROM property_log_entries WHERE call_id = $1 LIMIT 1',
      [savedCall.id],
    )).rows[0];
    if (!alreadyLogged) {
      await db.query(
        `INSERT INTO property_log_entries (id, property_id, run_id, call_id, entry_type, text, created_by)
         VALUES ($1, $2, $3, $4, 'call', $5, 'triage')`,
        [newId(), propertyId, runId, savedCall.id, `${contact?.name || targetPhone || 'Caller'}: ${summary}`],
      );
    }
  }



  await writeRecipeAudit(db, {
    runId,
    stepRunId,
    actor: 'calls',
    type: `call.${direction}.${status}`,
    detail: {
      callId: savedCall.id,
      provider,
      providerCallId,
      urgency: triage.urgency,
      category: triage.category,
      matchedRule: matchedRule?.id || null,
      inboxState: savedCall.inbox_state,
    },
  });

  if (direction === 'inbound' && typeof onInboundTrigger === 'function') {
    await onInboundTrigger(savedCall);
  }
  if ((savedCall.step_run_id || savedCall.run_id) && typeof onStepWake === 'function') {
    await onStepWake(savedCall);
  }

  return savedCall;
}

export async function listCalls(db, { inbox = null, urgency = null, category = null, direction = null, runId = null, limit = 100 } = {}) {
  const where = [];
  const params = [];
  const add = (val) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (inbox) {
    const list = String(inbox).split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length === 1) where.push(`c.inbox_state = ${add(list[0])}`);
    else if (list.length > 1) where.push(`c.inbox_state = ANY(${add(list)})`);
  }
  if (urgency) where.push(`c.triage->>'urgency' = ${add(urgency)}`);
  if (category) where.push(`c.triage->>'category' = ${add(category)}`);
  if (direction) where.push(`c.direction = ${add(direction)}`);
  if (runId) where.push(`c.run_id = ${add(runId)}`);

  const cap = Math.min(500, Math.max(1, Number(limit) || 100));
  const { rows } = await db.query(
    `SELECT c.*,
       ct.name AS contact_name, ct.company AS contact_company, ct.do_not_call AS contact_do_not_call,
       p.name AS property_name, p.address AS property_address,
       r.status AS run_status, rec.name AS recipe_name
     FROM call_records c
     LEFT JOIN contacts ct ON ct.id = c.contact_id
     LEFT JOIN properties p ON p.id = c.property_id
     LEFT JOIN recipe_runs r ON r.id = c.run_id
     LEFT JOIN recipes rec ON rec.id = r.recipe_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY (CASE WHEN c.triage->>'urgency' = 'urgent' THEN 0 ELSE 1 END) ASC, c.started_at DESC
     LIMIT ${cap}`,
    params,
  );
  return rows;
}

export async function getCall(db, id) {
  const { rows } = await db.query(
    `SELECT c.*,
       ct.name AS contact_name, ct.company AS contact_company, ct.email AS contact_email, ct.phone AS contact_phone, ct.do_not_call AS contact_do_not_call,
       p.name AS property_name, p.address AS property_address,
       r.status AS run_status, rec.name AS recipe_name
     FROM call_records c
     LEFT JOIN contacts ct ON ct.id = c.contact_id
     LEFT JOIN properties p ON p.id = c.property_id
     LEFT JOIN recipe_runs r ON r.id = c.run_id
     LEFT JOIN recipes rec ON rec.id = r.recipe_id
     WHERE c.id = $1`,
    [id],
  );
  if (!rows[0]) throw notFound(`Call ${id} not found`);
  const call = rows[0];
  const auditEvents = (await db.query(
    `SELECT * FROM recipe_audit_events
     WHERE detail->>'callId' = $1 OR ($2::text IS NOT NULL AND run_id = $2)
     ORDER BY at DESC LIMIT 100`,
    [id, call.run_id || null],
  )).rows;
  return { ...call, auditEvents };
}

export async function markCallRead(db, id, actor = 'owner') {
  const { rows } = await db.query(
    `UPDATE call_records SET inbox_state = CASE WHEN inbox_state = 'new' THEN 'read' ELSE inbox_state END, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [id],
  );
  if (!rows[0]) throw notFound(`Call ${id} not found`);
  await writeRecipeAudit(db, {
    runId: rows[0].run_id,
    actor,
    type: 'call.read',
    detail: { callId: id },
  });
  return rows[0];
}

export async function forwardCall(db, id, { to = null, providers = null, actor = 'owner' } = {}) {
  const call = await getCall(db, id);
  const limitsCfg = (await setting(db, 'recipe_limits')) || {};
  const target = to || limitsCfg.forwardEmail;
  if (!target) throw badRequest('Destination email is required to forward call');
  if (providers?.email?.forward) {
    await providers.email.forward({
      to: target,
      subject: `Forwarded call: ${call.contact_name || call.from_number || call.to_number || call.id}`,
      body: `${call.summary}\n\nTranscript:\n${(call.transcript || []).map((t) => `[${t.speaker}] ${t.text}`).join('\n')}`,
      runId: call.run_id,
      idempotencyKey: `call-manual-forward:${id}:${target}`,
    });
  }
  const { rows } = await db.query(
    `UPDATE call_records SET inbox_state = 'forwarded', forwarded_to = $2, updated_at = now() WHERE id = $1 RETURNING *`,
    [id, target],
  );
  await writeRecipeAudit(db, {
    runId: call.run_id,
    actor,
    type: 'call.forwarded',
    detail: { callId: id, to: target },
  });
  return rows[0];
}

export async function archiveCall(db, id, actor = 'owner') {
  const { rows } = await db.query(
    `UPDATE call_records SET inbox_state = 'archived', updated_at = now() WHERE id = $1 RETURNING *`,
    [id],
  );
  if (!rows[0]) throw notFound(`Call ${id} not found`);
  await writeRecipeAudit(db, {
    runId: rows[0].run_id,
    actor,
    type: 'call.archived',
    detail: { callId: id },
  });
  return rows[0];
}

export async function createTaskFromCall(db, id, { project_id, name, due_on = null, access = FULL_ACCESS } = {}) {
  const call = await getCall(db, id);
  if (!project_id || !name?.trim()) throw badRequest('Choose a project and enter a task name.');
  await db.query('SELECT id FROM call_records WHERE id=$1 FOR UPDATE',[id]);
  const prior = (await db.query(`SELECT * FROM tasks WHERE data ? 'callId' AND data->>'callId'=$1
    AND lower(name)=lower($2) AND done_at IS NULL`,[id,name.trim()])).rows[0];
  if (prior) return prior;
  if (project_id === 'new-maintenance') {
    if (!call.property_id) throw badRequest('Choose a project to identify the property first.');
    const tpl = await templateOfType(db, 'maintenance');
    if (!tpl) throw badRequest('Add a Maintenance project template in Settings.');
    const existing = (await db.query("SELECT id FROM projects WHERE property_id=$1 AND data->>'callId'=$2",[call.property_id,id])).rows[0];
    project_id = existing?.id || (await projectFromTemplate(db,{
      template_id:tpl.id, property_id:call.property_id, name:name.trim(),
      entity_id:await ownerOn(db,call.property_id,new Date().toISOString().slice(0,10)), data:{callId:id},
    },{access})).project.id;
  }
  const project = (await db.query('SELECT property_id FROM projects WHERE id=$1',[project_id])).rows[0];
  if (!project || (call.property_id && project.property_id !== call.property_id))
    throw badRequest('Choose a project at the same property.');
  const task = await createRecord(db, 'tasks', {
    project_id,
    name,
    due_on,
    owner_contact_id: call.contact_id || null,
    data: { callId: id },
  }, { access });
  await db.query(`UPDATE call_records SET inbox_state = 'actioned', property_id=coalesce(property_id,$2), updated_at = now() WHERE id = $1`, [id,project.property_id]);
  await writeRecipeAudit(db, {
    runId: call.run_id,
    actor: access?.actor || 'owner',
    type: 'call.task_created',
    detail: { callId: id, taskId: task.id, projectId: project_id },
  });
  return task;
}

export async function callbackFromCall(db, id, { providers, actor = 'owner', now = new Date(), brief = null } = {}) {
  const call = await getCall(db, id);
  const to = call.direction === 'inbound' ? call.from_number : call.to_number;
  if (!to) throw badRequest('No phone number available on call record');
  const contact = call.contact_id
    ? (await db.query('SELECT * FROM contacts WHERE id = $1', [call.contact_id])).rows[0] || null
    : null;
  const gate = await checkSafetyGate(db, {
    run: { id: call.run_id, inputs: { to }, limits: {} },
    action: 'call.place',
    recipient: to,
    contact,
    now,
    dryRun: Boolean(providers?.dryRun),
  });
  if (!gate.allowed) {
    throw badRequest(gate.reason, { code: gate.code, deferUntil: gate.deferUntil || null });
  }
  const ownerName = await resolveOwnerName(db);
  const disclosure = buildDisclosure(ownerName);
  const res = await providers.calls.placeCall({
    to,
    contactName: call.contact_name || undefined,
    disclosure,
    brief: brief || `Follow-up callback regarding: ${call.summary}`,
    limits: { mayCommit: false, maxCallMinutes: 8 },
    ownerName,
    idempotencyKey: `callback:${id}:${now.toISOString().slice(0, 16)}`,
  });
  if (!res.immediateResult) await queueCall(db,res,{phone:to,contactId:contact?.id,propertyId:call.property_id,now});
  else await processCallEvent(db,{...res.immediateResult,contactId:contact?.id,propertyId:call.property_id},{providers,now});
  await db.query(`UPDATE call_records SET inbox_state = 'actioned', updated_at = now() WHERE id = $1`, [id]);
  await writeRecipeAudit(db, {
    runId: call.run_id,
    actor,
    type: 'call.callback_placed',
    detail: { callId: id, to, providerCallId: res.providerCallId },
  });
  return res;
}

export async function purgeExpiredRecordings(db, now = new Date()) {
  const iso = (now instanceof Date ? now : new Date(now)).toISOString();
  const cleared = await db.query(
    `UPDATE call_records SET recording_url = NULL, updated_at = now()
     WHERE recording_url IS NOT NULL AND recording_expires_at IS NOT NULL AND recording_expires_at <= $1
     RETURNING id`,
    [iso],
  );
  const purged = await db.query(
    `DELETE FROM call_records
     WHERE inbox_state = 'archived' AND retain_until IS NOT NULL AND retain_until <= $1
     RETURNING id`,
    [iso],
  );
  return {
    clearedRecordings: cleared.rows.length,
    purgedArchived: purged.rows.length,
  };
}

export async function draftCallScript(
  db,
  { goal = '', contactName = '', company = '', propertyContext = '' } = {},
  { askAi = null, fetchImpl = fetch, actor = 'owner' } = {},
) {
  const cleanGoal = String(goal || '').trim() || 'Follow up on property enquiry and check availability';
  const ownerName = await resolveOwnerName(db);
  const disclosure = buildDisclosure(ownerName);

  const fallbackScript = [
    `Hello${contactName ? ` ${contactName}` : ''}${company ? ` (${company})` : ''}.`,
    `I'm calling regarding: ${cleanGoal}${propertyContext ? ` for ${propertyContext}` : ''}.`,
    'Could you share your availability and any relevant pricing or next steps?',
    `I'll pass the details back to ${ownerName} so they can confirm directly.`,
  ].join(' ');

  const fallback = {
    script: fallbackScript,
    disclosure,
    suggestedGuardrails: {
      maxMinutes: 6,
      maxSpend: 250,
      mayCommit: false,
    },
  };

  if (!askAi?.url || !askAi?.model) return fallback;

  try {
    const aiRes = await chatJson({
      db,
      ai: askAi,
      fetchImpl,
      job: 'call_draft_script',
      actor,
      system: 'Draft a concise, polite UK English phone call script for an AI property assistant. Return strict JSON: {"script":string,"suggestedGuardrails":{"maxMinutes":number,"maxSpend":number,"mayCommit":boolean}}. Never request card/bank details or omit AI disclosure.',
      user: JSON.stringify({ goal: cleanGoal, contactName, company, propertyContext, ownerName }),
    });
    if (aiRes && typeof aiRes.script === 'string' && aiRes.script.trim()) {
      return {
        script: aiRes.script.trim(),
        disclosure,
        suggestedGuardrails: {
          maxMinutes: Number(aiRes.suggestedGuardrails?.maxMinutes) || 6,
          maxSpend: Number(aiRes.suggestedGuardrails?.maxSpend) ?? 250,
          mayCommit: Boolean(aiRes.suggestedGuardrails?.mayCommit),
        },
      };
    }
  } catch {
    // Fall back deterministically when AI is unavailable
  }
  return fallback;
}

export async function placeOneShotCall(
  db,
  body = {},
  { providers, actor = 'owner', now = new Date() } = {},
) {
  const {
    contactId = null,
    newContact = null,
    propertyId = null,
    dealId = null,
    goal = '',
    script = '',
    guardrails = {},
    scheduledFor = null,
    retries = 0,
    retryIntervalMins = 30,
    mockScenario = null,
  } = body || {};

  let contact = null;
  if (contactId) {
    contact = (await db.query('SELECT * FROM contacts WHERE id = $1 AND deleted_at IS NULL', [contactId])).rows[0] || null;
    if (!contact) throw notFound(`Contact ${contactId} not found`);
  } else if (newContact && (newContact.name || newContact.phone)) {
    const norm = normalizePhone(newContact.phone);
    if (!norm) throw badRequest('Phone number is required for new contact');
    const existing = await findContactByPhone(db, norm);
    if (existing) {
      contact = existing;
    } else {
      const id = newId();
      const { rows } = await db.query(
        `INSERT INTO contacts (id, name, phone, email, company, kind)
         VALUES ($1, $2, $3, $4, $5, 'other') RETURNING *`,
        [
          id,
          String(newContact.name || newContact.phone).trim(),
          norm,
          newContact.email ? String(newContact.email).trim() : null,
          newContact.company ? String(newContact.company).trim() : null,
        ],
      );
      contact = rows[0];
      await audit(db, {
        actor,
        action: 'create',
        recordType: 'contacts',
        recordId: contact.id,
        after: contact,
      });
    }
  }

  const phone = normalizePhone(contact?.phone || body.phone || newContact?.phone);
  if (!phone) throw badRequest('A valid phone number or contact with a phone number is required');

  const maxMinutes = Number(guardrails?.maxMinutes || 6);
  const maxSpend = guardrails?.maxSpend !== undefined && guardrails?.maxSpend !== null && guardrails?.maxSpend !== ''
    ? Number(guardrails.maxSpend)
    : null;
  const mayCommit = Boolean(guardrails?.mayCommit);
  const autoBookCalendar = Boolean(guardrails?.autoBookCalendar);
  const limits = {
    maxCallMinutes: maxMinutes,
    ...(maxSpend != null && Number.isFinite(maxSpend) ? { maxSpendGBP: maxSpend } : {}),
    mayCommit,
  };

  const isMock = Boolean(providers?.dryRun || providers?.calls?.name === 'mock');
  const gate = await checkSafetyGate(db, {
    run: { id: null, dry_run: isMock, inputs: { to: phone, contactId: contact?.id || null }, limits },
    step: { config: { brief: script || goal, goal } },
    action: 'call.place',
    recipient: phone,
    contact,
    now,
    dryRun: isMock,
  });
  if (!gate.allowed) {
    throw badRequest(gate.reason, { code: gate.code, deferUntil: gate.deferUntil || null });
  }

  const ownerName = await resolveOwnerName(db);
  const disclosure = buildDisclosure(ownerName);
  const brief = [goal, script].filter(Boolean).join('\n\n') || 'Follow up on property enquiry.';
  const scenario = mockScenario || (autoBookCalendar || mayCommit ? 'booked' : 'quote_given');

  const providerResult = await providers.calls.placeCall({
    to: phone,
    contactName: contact?.name || newContact?.name || undefined,
    disclosure,
    brief,
    limits,
    ownerName,
    scenario,
    idempotencyKey: `one-shot-call:${contact?.id || phone}:${now.toISOString().slice(0, 16)}:${newId().slice(0, 6)}`,
  });

  let callRecord = null;
  if (providerResult.immediateResult) {
    callRecord = await processCallEvent(
      db,
      {
        ...providerResult.immediateResult,
        contactId: contact?.id || gate.contact?.id || null,
        propertyId: propertyId || null,
      },
      { providers, now },
    );
  } else {
    callRecord = await queueCall(db,providerResult,{phone,contactId:contact?.id,propertyId,now});
  }

  const actionsTaken = [];
  const transcriptText = transcriptToText(callRecord?.transcript);
  const combinedText = `${callRecord?.summary || ''} ${transcriptText}`.toLowerCase();
  const agreedViewing = Boolean(
    callRecord?.extracted?.booked
    || /\b(pencil you in|booked|viewing|meeting|appointment|confirmed slot|thursday|tuesday)\b/i.test(combinedText),
  );

  if (callRecord?.status==='completed' && (autoBookCalendar || mayCommit) && agreedViewing) {
    const startAt = callRecord?.extracted?.startAt
      || scheduledFor
      || new Date(now.getTime() + 48 * 3600000).toISOString();
    const title = `Viewing / Meeting: ${contact?.name || phone}${goal ? ` — ${goal.slice(0, 50)}` : ''}`;
    const calId = newId();
    await db.query(
      `INSERT INTO recipe_calendar_events (id, run_id, property_id, calendar, title, start_at, tentative)
       VALUES ($1, NULL, $2, 'work', $3, $4, $5)`,
      [calId, propertyId || null, title, startAt, !mayCommit],
    );
    let viewingId = null;
    try {
      viewingId = newId();
      await db.query(
        `INSERT INTO viewings (id, deal_id, property_id, title, scheduled_for, status, event_type, source, notes, contact_id)
         VALUES ($1, $2, $3, $4, $5, 'scheduled', 'viewing', 'nectaros', $6, $7)`,
        [
          viewingId,
          dealId || null,
          propertyId || null,
          title,
          startAt,
          callRecord?.summary || goal || null,
          contact?.id || null,
        ],
      );
    } catch {
      viewingId = null;
    }
    const act = {
      type: 'calendar_viewing_booked',
      calendarEventId: calId,
      viewingId,
      title,
      startAt,
      tentative: !mayCommit,
    };
    actionsTaken.push(act);
    await writeRecipeAudit(db, {
      actor,
      type: 'call.one_shot_calendar_booked',
      detail: { callId: callRecord?.id, ...act },
    });
  }

  await writeRecipeAudit(db, {
    actor,
    type: 'call.one_shot_placed',
    detail: {
      callId: callRecord?.id || null,
      providerCallId: providerResult.providerCallId,
      contactId: contact?.id || null,
      propertyId: propertyId || null,
      dealId: dealId || null,
      retries: Number(retries) || 0,
      retryIntervalMins: Number(retryIntervalMins) || 30,
      actionsTaken,
    },
  });

  return {
    call: callRecord,
    providerResult,
    contact,
    actionsTaken,
  };
}
