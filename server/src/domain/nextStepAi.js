// AI Next-Step planner for Calls & Urgent Emails in the Today view.
// Resolves the user's configured Workshop AI agent via resolveAiForFunction
// ('calls' / 'email') and falls back to a deterministic smart suggestion when AI
// is unconfigured or unavailable.
import { linkEmail } from './recordEmails.js';
import { chatJson } from './ai.js';
import { resolveAiForFunction } from './hermes.js';
import { FULL_ACCESS } from './access.js';
import { badRequest } from './errors.js';
import { getCall } from './recipes/calls.js';
import { getEmail, maintenanceFromEmail, updateEmail } from './email.js';
import { createRecord } from './records.js';

const VALID_ACTIONS = new Set(['one_shot_recipe', 'email_reply', 'create_task', 'callback']);

function firstActionText(items) {
  if (!Array.isArray(items) || !items.length) return '';
  const first = items[0];
  if (typeof first === 'string') return first.trim();
  if (first && typeof first === 'object') {
    return String(first.title || first.text || first.name || '').trim();
  }
  return '';
}

function cleanStr(val, fallback, maxLen = 4000) {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function cleanRecipeActions(rawActions, fallbackActions, { email, phone, contactName }) {
  if (!Array.isArray(rawActions) || !rawActions.length) return fallbackActions;
  const out = [];
  for (const a of rawActions.slice(0, 5)) {
    if (!a || typeof a !== 'object') continue;
    if (a.type === 'email.send') {
      const subject = cleanStr(a.subject, '', 240);
      const body = cleanStr(a.body, '', 4000);
      const to = cleanStr(a.to, email || '', 240);
      if (subject && body) out.push({ type: 'email.send', to, subject, body });
    } else if (a.type === 'wait.duration') {
      const days = Math.min(30, Math.max(1, Math.round(Number(a.days) || 2)));
      out.push({ type: 'wait.duration', days, stopOnReply: a.stopOnReply !== false });
    } else if (a.type === 'call.place') {
      const brief = cleanStr(a.brief || a.body, '', 2000);
      const to = cleanStr(a.to, phone || '', 60);
      if (brief && to) out.push({ type: 'call.place', to, contactName: contactName || '', brief });
    }
  }
  return out.length ? out : fallbackActions;
}

function mergePlan(fallback, aiOut, ctx) {
  if (!aiOut || typeof aiOut !== 'object') return fallback;
  const recommendedAction = VALID_ACTIONS.has(aiOut.recommendedAction)
    ? aiOut.recommendedAction
    : fallback.recommendedAction;

  const taskDue = Number(aiOut.task?.dueDays);
  const plan = {
    recommendedAction,
    rationale: cleanStr(aiOut.rationale, fallback.rationale, 400),
    emailReply: {
      to: cleanStr(aiOut.emailReply?.to, fallback.emailReply.to, 240),
      subject: cleanStr(aiOut.emailReply?.subject, fallback.emailReply.subject, 240),
      body: cleanStr(aiOut.emailReply?.body, fallback.emailReply.body, 4000),
    },
    task: {
      name: cleanStr(aiOut.task?.name, fallback.task.name, 200),
      dueDays: Number.isFinite(taskDue) && taskDue >= 0 && taskDue <= 60 ? Math.round(taskDue) : fallback.task.dueDays,
    },
    callback: {
      goal: cleanStr(aiOut.callback?.goal, fallback.callback.goal, 800),
      script: cleanStr(aiOut.callback?.script, fallback.callback.script, 2500),
    },
    oneShotRecipe: {
      name: cleanStr(aiOut.oneShotRecipe?.name, fallback.oneShotRecipe.name, 120),
      description: cleanStr(aiOut.oneShotRecipe?.description, fallback.oneShotRecipe.description, 400),
      actions: cleanRecipeActions(aiOut.oneShotRecipe?.actions, fallback.oneShotRecipe.actions, ctx),
    },
  };
  return plan;
}

function buildCallFallback({ call, contact, property, phone, instruction }) {
  const urgency = call.triage?.urgency || 'normal';
  const who = contact?.name || call.contact_name || phone || 'caller';
  const propLabel = property?.name || call.property_name || '';
  const summary = String(call.summary || '').trim();
  const topAction = firstActionText(call.action_items);
  const hasEmail = Boolean(contact?.email);
  const hasPhone = Boolean(phone) && !contact?.do_not_call;
  const note = instruction ? `\n\nOwner note: ${instruction}` : '';

  const recommendedAction = (hasEmail || hasPhone) && (topAction || urgency === 'urgent')
    ? 'one_shot_recipe'
    : hasPhone
      ? 'callback'
      : 'create_task';

  const taskName = (instruction
    ? `${who}: ${instruction}`
    : topAction || (summary ? `${who}: ${summary}` : `Follow up call with ${who}`)).slice(0, 200);

  const emailSubject = propLabel ? `Following up on our call — ${propLabel}` : 'Following up on our call';
  const emailBody = [
    `Hi ${who},`,
    '',
    `Thanks for the call${propLabel ? ` regarding ${propLabel}` : ''}.`,
    summary ? `Just to recap: ${summary}` : 'Following up on our conversation with next steps.',
    instruction ? `Note: ${instruction}` : (topAction ? `Next step: ${topAction}` : ''),
    '',
    'Please reply to confirm timing or any updated details.',
    '',
    'Kind regards,',
  ].filter((line, i, arr) => !(line === '' && arr[i - 1] === '')).join('\n');

  const callbackGoal = instruction || topAction || `Follow up with ${who}${propLabel ? ` about ${propLabel}` : ''} and confirm next steps.`;
  const callbackScript = [
    `Hello ${who},`,
    `I'm calling back regarding our recent call${propLabel ? ` for ${propLabel}` : ''}.`,
    callbackGoal,
    'Could you confirm availability and any costs or updates so I can report back?',
  ].join(' ');

  const actions = [];
  if (hasEmail) {
    actions.push({ type: 'email.send', to: contact.email, subject: emailSubject, body: emailBody });
    actions.push({ type: 'wait.duration', days: urgency === 'urgent' ? 1 : 2, stopOnReply: true });
    if (hasPhone) {
      actions.push({ type: 'call.place', to: phone, contactName: who, brief: callbackGoal });
    } else {
      actions.push({
        type: 'email.send',
        to: contact.email,
        subject: `Re: ${emailSubject}`,
        body: `Hi ${who},\n\nJust checking in on my earlier message${propLabel ? ` regarding ${propLabel}` : ''}. Please let me know when you have a moment.\n\nKind regards,`,
      });
    }
  } else if (hasPhone) {
    actions.push({ type: 'call.place', to: phone, contactName: who, brief: `${callbackGoal}\n${callbackScript}` });
  }

  return {
    recommendedAction,
    rationale: urgency === 'urgent'
      ? `Urgent call from ${who}${propLabel ? ` (${propLabel})` : ''} — automating a safety-gated follow-up keeps things moving quickly.`
      : topAction
        ? `Suggested next step based on call action item: "${topAction}".`
        : `Prepare a quick follow-up for ${who}${note ? ' using your instruction' : ''}.`,
    emailReply: {
      to: contact?.email || '',
      subject: emailSubject,
      body: emailBody,
    },
    task: {
      name: taskName,
      dueDays: urgency === 'urgent' ? 1 : 3,
    },
    callback: {
      goal: callbackGoal,
      script: callbackScript,
    },
    oneShotRecipe: {
      name: `Follow up: ${who}${propLabel ? ` · ${propLabel}` : ''}`.slice(0, 120),
      description: summary ? summary.slice(0, 280) : `Automated follow-up from call with ${who}.`,
      actions: actions.length ? actions : [{ type: 'email.send', to: '', subject: emailSubject, body: emailBody }],
    },
  };
}

function buildEmailFallback({ email, contact, property, replyTo, instruction }) {
  const isUrgent = email.attention_level === 'urgent';
  const who = email.from_name || contact?.name || email.from_address || 'sender';
  const propLabel = property?.name || email.property_name || '';
  const baseSubject = String(email.subject || '').trim() || 'Your email';
  const reSubject = /^re:/i.test(baseSubject) ? baseSubject : `Re: ${baseSubject}`;
  const reason = String(email.attention_reason || '').trim();
  const hasPhone = Boolean(contact?.phone) && !contact?.do_not_call;

  const taskName = (instruction
    ? `${who}: ${instruction}`
    : `${baseSubject}${propLabel ? ` · ${propLabel}` : ''}`).slice(0, 200);

  const replyBody = [
    `Hi ${who},`,
    '',
    instruction
      ? `Thanks for your email. ${instruction}`
      : `Thanks for getting in touch${propLabel ? ` regarding ${propLabel}` : ''}. I've reviewed your message and will follow up shortly.`,
    '',
    'Please let me know if there is anything urgent in the meantime.',
    '',
    'Kind regards,',
  ].join('\n');

  const callbackGoal = instruction || `Follow up by phone with ${who} regarding "${baseSubject}"${propLabel ? ` (${propLabel})` : ''}.`;
  const callbackScript = [
    `Hello ${who},`,
    `I'm calling to follow up on your email "${baseSubject}"${propLabel ? ` regarding ${propLabel}` : ''}.`,
    callbackGoal,
    'Could you confirm the key details and timing so I can update the owner?',
  ].join(' ');

  const actions = [
    { type: 'email.send', to: replyTo, subject: reSubject, body: replyBody },
    { type: 'wait.duration', days: isUrgent ? 1 : 2, stopOnReply: true },
  ];
  if (hasPhone) {
    actions.push({ type: 'call.place', to: contact.phone, contactName: who, brief: callbackGoal });
  } else {
    actions.push({
      type: 'email.send',
      to: replyTo,
      subject: reSubject,
      body: `Hi ${who},\n\nJust following up on my previous email regarding "${baseSubject}". Please let me know your update when convenient.\n\nKind regards,`,
    });
  }

  return {
    recommendedAction: 'email_reply',
    rationale: isUrgent
      ? `Urgent email from ${who}${reason ? ` — ${reason}` : ''}. Draft a quick reply or queue a chase sequence.`
      : reason
        ? `Flagged for attention: ${reason}.`
        : `Prepare a reply or follow-up automation for ${who}.`,
    emailReply: {
      to: replyTo,
      subject: reSubject,
      body: replyBody,
    },
    task: {
      name: taskName,
      dueDays: isUrgent ? 1 : 3,
    },
    callback: {
      goal: callbackGoal,
      script: callbackScript,
    },
    oneShotRecipe: {
      name: `Reply & chase: ${who}`.slice(0, 120),
      description: `Follow-up sequence for "${baseSubject}".`.slice(0, 280),
      actions,
    },
  };
}

export async function planCallNextStep(
  db,
  callId,
  { instruction = null, askAi = null, env = process.env, fetchImpl = fetch, actor = 'owner' } = {},
) {
  const call = await getCall(db, callId);
  const contact = call.contact_id
    ? (await db.query('SELECT id, name, email, phone, company, do_not_call FROM contacts WHERE id = $1', [call.contact_id])).rows[0] || null
    : null;
  const property = call.property_id
    ? (await db.query('SELECT id, name, address, postcode FROM properties WHERE id = $1', [call.property_id])).rows[0] || null
    : null;
  const phone = (call.direction === 'outbound' ? call.to_number : call.from_number) || contact?.phone || null;

  const fallback = buildCallFallback({ call, contact, property, phone, instruction });
  const ai = await resolveAiForFunction(db, 'call_next', { fallbackAi: askAi, env });
  let plan = fallback;
  let aiPowered = false;

  if (ai?.url && ai?.model) {
    try {
      const transcriptSnippet = Array.isArray(call.transcript)
        ? call.transcript.slice(0, 20).map((t) => `${t.speaker || 'Speaker'}: ${t.text || ''}`).join('\n').slice(0, 3000)
        : '';
      const aiOut = await chatJson({
        db,
        ai,
        fetchImpl,
        job: 'call_next_step',
        actor,
        system: `You are NectarOS's UK property operations assistant. Recommend the best next step after a phone call and return ONLY strict JSON with these keys:
{
  "recommendedAction": "one_shot_recipe" | "email_reply" | "create_task" | "callback",
  "rationale": "1 short sentence",
  "emailReply": { "to": "email or empty", "subject": "...", "body": "polite UK English message" },
  "task": { "name": "short actionable task title", "dueDays": 1 },
  "callback": { "goal": "concise call goal", "script": "natural UK English opening script" },
  "oneShotRecipe": {
    "name": "short recipe title",
    "description": "1 sentence",
    "actions": [
      { "type": "email.send", "to": "email or empty", "subject": "...", "body": "..." },
      { "type": "wait.duration", "days": 2, "stopOnReply": true },
      { "type": "call.place", "to": "phone or empty", "brief": "..." }
    ]
  }
}
Never invent prices, dates, commitments, or contact details. Never commit to spend or bookings.`,
        user: JSON.stringify({
          direction: call.direction,
          status: call.status,
          summary: call.summary,
          triage: call.triage,
          actionItems: call.action_items,
          extracted: call.extracted,
          contact: contact ? { name: contact.name, email: contact.email, phone: contact.phone, company: contact.company, doNotCall: contact.do_not_call } : null,
          phone,
          property: property ? { name: property.name, address: property.address, postcode: property.postcode } : null,
          transcriptSnippet,
          ownerInstruction: instruction || undefined,
        }),
      });
      plan = mergePlan(fallback, aiOut, { email: contact?.email || '', phone: phone || '', contactName: contact?.name || call.contact_name || '' });
      aiPowered = true;
    } catch {
      plan = fallback;
      aiPowered = false;
    }
  }

  return {
    kind: 'call',
    sourceId: callId,
    title: contact?.name || call.contact_name || phone || 'Unknown caller',
    summary: call.summary || '',
    contact,
    property,
    phone,
    email: contact?.email || null,
    plan,
    aiPowered,
  };
}

export async function planEmailNextStep(
  db,
  emailId,
  { instruction = null, askAi = null, env = process.env, fetchImpl = fetch, actor = 'owner' } = {},
) {
  const { email, drafts = [], thread = [] } = await getEmail(db, emailId);
  const contact = email.contact_id
    ? (await db.query('SELECT id, name, email, phone, company, do_not_call FROM contacts WHERE id = $1', [email.contact_id])).rows[0] || null
    : null;
  const property = email.property_id
    ? (await db.query('SELECT id, name, address, postcode FROM properties WHERE id = $1', [email.property_id])).rows[0] || null
    : null;
  const replyTo = email.from_address || contact?.email || '';

  const fallback = buildEmailFallback({ email, contact, property, replyTo, instruction });
  const ai = await resolveAiForFunction(db, 'email', { fallbackAi: askAi, env });
  let plan = fallback;
  let aiPowered = false;

  if (ai?.url && ai?.model) {
    try {
      const aiOut = await chatJson({
        db,
        ai,
        fetchImpl,
        job: 'email_next_step',
        actor,
        system: `You are NectarOS's UK property operations assistant. Recommend the best next step for an urgent email and return ONLY strict JSON with these keys:
{
  "recommendedAction": "email_reply" | "one_shot_recipe" | "create_task" | "callback",
  "rationale": "1 short sentence",
  "emailReply": { "to": "email", "subject": "Re: ...", "body": "concise UK English reply" },
  "task": { "name": "short actionable task title", "dueDays": 1 },
  "callback": { "goal": "concise call goal", "script": "natural UK English opening script" },
  "oneShotRecipe": {
    "name": "short recipe title",
    "description": "1 sentence",
    "actions": [
      { "type": "email.send", "to": "email", "subject": "...", "body": "..." },
      { "type": "wait.duration", "days": 2, "stopOnReply": true }
    ]
  }
}
Never invent prices, dates, commitments, or contact details. Never commit to spend or bookings.`,
        user: JSON.stringify({
          subject: email.subject,
          fromName: email.from_name,
          fromAddress: email.from_address,
          attentionLevel: email.attention_level,
          attentionReason: email.attention_reason,
          body: String(email.body_text || '').slice(0, 3500),
          existingDraftCount: drafts.length,
          recentThread: thread.slice(0, 5).map((t) => ({ from: t.from_name || t.from_address, subject: t.subject, snippet: t.snippet })),
          contact: contact ? { name: contact.name, email: contact.email, phone: contact.phone, company: contact.company, doNotCall: contact.do_not_call } : null,
          property: property ? { name: property.name, address: property.address, postcode: property.postcode } : null,
          ownerInstruction: instruction || undefined,
        }),
      });
      plan = mergePlan(fallback, aiOut, { email: replyTo, phone: contact?.phone || '', contactName: contact?.name || email.from_name || '' });
      aiPowered = true;
    } catch {
      plan = fallback;
      aiPowered = false;
    }
  }

  return {
    kind: 'email',
    sourceId: emailId,
    title: email.subject || '(no subject)',
    summary: email.attention_reason || String(email.body_text || '').slice(0, 180),
    contact,
    property,
    phone: contact?.phone || null,
    email: replyTo || null,
    plan,
    aiPowered,
  };
}

export async function createTaskFromEmail(
  db,
  emailId,
  { project_id, name, due_on = null, mark_done = false, access = FULL_ACCESS } = {},
) {
  const { email } = await getEmail(db, emailId);
  const cleanName = String(name || '').trim();
  if (!project_id || !cleanName) throw badRequest('Choose a project and enter a task name.');

  if (project_id === 'new-maintenance') {
    if (!email.property_id) throw badRequest('Link the email to a property first to start a maintenance project.');
    const created = await maintenanceFromEmail(db, emailId, { property_id: email.property_id, name: cleanName }, { access });
    if (mark_done) {
      await updateEmail(db, emailId, { status: 'done', resolved: true, needs_attention: false }, { actor: access?.actor || 'owner' });
    }
    return created;
  }

  const project = (await db.query('SELECT id, property_id FROM projects WHERE id = $1', [project_id])).rows[0];
  if (!project) throw badRequest('Project not found.');
  if (email.property_id && project.property_id && project.property_id !== email.property_id) {
    throw badRequest('Choose a project at the same property.');
  }

  const task = await createRecord(db, 'tasks', {
    project_id,
    name: cleanName.slice(0, 200),
    due_on: due_on || null,
    owner_contact_id: email.contact_id || null,
    data: { emailId, emails: [{ id: emailId, subject: email.subject || '(no subject)', from: email.from_name || email.from_address || '', at: email.received_at }] },
  }, { access });
  await linkEmail(db, { type: 'tasks', id: task.id, emailId });

  if (mark_done) {
    await updateEmail(db, emailId, { status: 'done', resolved: true, needs_attention: false }, { actor: access?.actor || 'owner' });
  } else if (email.status === 'new') {
    await updateEmail(db, emailId, { status: 'read' }, { actor: access?.actor || 'owner' });
  }

  return task;
}
