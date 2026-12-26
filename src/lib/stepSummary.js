// Pure helper that turns a recipe step run record into a short, human-readable
// "Simplified Output" sentence for the Step timeline.

function truncate(text, max = 140) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function firstList(val) {
  if (Array.isArray(val)) return val.filter(Boolean).join(', ');
  return val ? String(val) : '';
}

function summariseGeneric(output) {
  if (output == null) return '';
  if (typeof output === 'string' || typeof output === 'number' || typeof output === 'boolean') {
    return truncate(output, 160);
  }
  if (typeof output !== 'object') return '';

  const skip = new Set([
    'id', 'runId', 'stepRunId', 'providerCallId', 'provider_call_id',
    'messageId', 'message_id', 'threadId', 'thread_id', 'eventId', 'event_id',
    'callId', 'call_id', 'raw', 'items', 'threads', 'expectedThreads', 'event',
  ]);
  const parts = [];
  for (const [k, v] of Object.entries(output)) {
    if (skip.has(k) || v == null || v === '') continue;
    if (typeof v === 'object') {
      if (Array.isArray(v)) {
        if (v.length === 0) continue;
        parts.push(`${k}: ${v.length} item${v.length === 1 ? '' : 's'}`);
      }
      continue;
    }
    const label = k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
    parts.push(`${label}: ${truncate(v, 60)}`);
    if (parts.length >= 3) break;
  }
  return parts.join(' · ');
}

/**
 * Produce a concise, plain-English description of what happened in a step run.
 * @param {object} sr step_run row from /api/recipes/runs/:id
 * @param {object} [opts]
 * @param {string} [opts.stepType] recipe step definition type (e.g. 'email.send')
 * @param {string} [opts.stepName] human label for the step
 * @param {Array}  [opts.emails] mock/outbound emails linked to this step_run
 * @param {Array}  [opts.calls] calls linked to this step_run
 * @param {boolean}[opts.dryRun] whether the parent run is a dry run
 * @returns {string}
 */
export function describeStepRun(sr, { stepType = '', stepName = '', emails = [], calls = [], dryRun = false } = {}) {
  if (!sr) return 'No step details recorded yet.';

  const out = sr.output && typeof sr.output === 'object' ? sr.output : null;
  const cfg = sr.resolved_config && typeof sr.resolved_config === 'object' ? sr.resolved_config : null;
  const status = String(sr.status || '').toLowerCase();
  const type = String(stepType || '').toLowerCase();
  const channel = String(out?.channel || '').toLowerCase();
  const wakeLabel = fmtTime(sr.wake_at);
  const dryPrefix = dryRun || out?.dryRun || out?.simulated ? 'dry-run ' : '';

  if (status === 'failed') {
    const err = truncate(sr.error, 140);
    return err ? `This step failed: ${err}` : 'This step failed without an error message.';
  }
  if (status === 'cancelled_by_dnc') {
    return 'Stopped before contacting because this person is marked Do Not Call.';
  }
  if (status === 'cancelled') {
    return 'This step was cancelled before completing.';
  }
  if (status === 'deferred') {
    const reason = truncate(sr.error, 110);
    if (wakeLabel && reason) return `Paused until ${wakeLabel} (${reason}).`;
    if (wakeLabel) return `Paused and rescheduled to run at ${wakeLabel}.`;
    return reason ? `Paused: ${reason}.` : 'Paused and will retry later.';
  }
  if (status === 'running') {
    return stepName ? `Currently running “${stepName}”…` : 'Currently running this step…';
  }
  if (status === 'pending' && sr.defer_reason === 'delivery') return truncate(sr.error, 140);
  if (status === 'pending' && wakeLabel) {
    return `${sr.defer_reason ? 'Held until' : 'Queued to run at'} ${wakeLabel}.`;
  }
  if (status === 'waiting' || status === 'pending') {
    const wf = sr.waiting_for && typeof sr.waiting_for === 'object' ? sr.waiting_for : null;
    if (wf?.branchesOf) return `Waiting for everyone in the list to ${wf.until === 'replied' ? 'reply' : 'finish'}${wakeLabel ? ` (carries on ${wakeLabel})` : ''}.`;
    if (type === 'ask.choice') return 'Waiting for you to answer.';
    if (type === 'approval.ask' || wf?.approvalId) {
      return 'Waiting for your approval before the recipe continues.';
    }
    if (type === 'wait.event' && wf?.eventKind === 'call.completed') {
      return `Waiting for a call in this recipe to finish${wakeLabel ? ` (times out ${wakeLabel})` : ''}.`;
    }
    if (type === 'call.place' || wf?.eventKind === 'call.completed') {
      return 'Call placed — waiting for it to finish and send back the transcript.';
    }
    if (type === 'wait.event' || wf?.eventKind) {
      const result = { 'result.certificate': 'a new certificate to be filed', 'result.rent': 'the rent to reach your books' }[wf?.eventKind];
      if (result) return `Waiting for ${result}${wakeLabel ? ` (times out ${wakeLabel})` : ''}.`;
      const ev = String(wf?.eventKind || cfg?.kind || 'an event').replace(/[._]/g, ' ');
      return wakeLabel ? `Waiting for ${ev} (times out ${wakeLabel}).` : `Waiting for ${ev}.`;
    }
    if (type === 'wait.duration' || wf?.timer) {
      return wakeLabel ? `Paused until ${wakeLabel} before moving to the next step.` : 'Waiting for the timer to expire.';
    }
    return wakeLabel ? `Queued to run at ${wakeLabel}.` : 'Waiting to start this step.';
  }

  // Completed / succeeded / post_call_approval
  const postCallNote = status === 'post_call_approval' ? ' Needs your approval before acting on what was promised.' : '';

  if (type === 'research.find' || out?.source === 'research.find') {
    const count = Number.isFinite(Number(out?.count)) ? Number(out.count) : Array.isArray(out?.items) ? out.items.length : 0;
    const sample = Array.isArray(out?.items)
      ? out.items.slice(0, 2).map((it) => it?.name || it?.title || it?.address || it?.email).filter(Boolean)
      : [];
    if (count === 0) return 'Searched for matching items, but found none.';
    const extra = sample.length ? ` (e.g. ${sample.join(', ')})` : '';
    return `Found ${count} matching item${count === 1 ? '' : 's'}${extra}.`;
  }

  if (type === 'research.web') return `Found ${out?.count || 0} online${out?.items?.length ? `: ${truncate(out.items.map((i) => i.name).join(', '), 120)}` : ''}.${out?.dropped?.length ? ` Left out ${out.dropped.length} that did not pass the checks.` : ''}`;
  if (type === 'for_each' || type === 'wait.all') {
    if (out?.started) return `Started for ${out.count}. The recipe carries on meanwhile.`;
    return `${out?.which === 'timeout' ? 'Time ran out. ' : ''}${out?.finished ?? 0} of ${out?.count ?? 0} finished, ${out?.replied ?? 0} replied.`;
  }
  if (type === 'ask.choice') return out?.approved ? `You chose “${truncate(out.label, 120)}”.` : 'You chose none of them.';
  if (type === 'table.write') return `${dryRun ? 'Would fill in' : 'Filled in'} a row in “${truncate(out?.table, 80)}”.${out?.didNotFit?.length ? ` Left empty because it did not fit: ${out.didNotFit.join(', ')}.` : ''}`;

  if (type === 'email.send' || channel === 'email') {
    const em = emails[0];
    const to = firstList(out?.to || em?.to_addresses || cfg?.to);
    const subject = truncate(out?.subject || em?.subject || cfg?.subject, 80);
    if (to && subject) return `Sent ${dryPrefix}email to ${to} with subject “${subject}”.`;
    if (to) return `Sent ${dryPrefix}email to ${to}.`;
    if (subject) return `Sent ${dryPrefix}email with subject “${subject}”.`;
    return `Sent ${dryPrefix}email.`;
  }

  if (type === 'sms.send' || channel === 'sms') {
    const to = firstList(out?.to || cfg?.to);
    const body = truncate(out?.body || out?.message || cfg?.body || cfg?.message, 90);
    if (to && body) return `Sent ${dryPrefix}text to ${to}: “${body}”.`;
    if (to) return `Sent ${dryPrefix}text message to ${to}.`;
    return `Sent ${dryPrefix}text message.`;
  }

  if (type === 'call.place' || channel === 'call' || calls.length > 0) {
    const c = calls[0];
    const to = firstList(out?.to || c?.to_number || cfg?.to || cfg?.phone);
    const callStatus = out?.status || c?.status || '';
    const dur = c?.duration_sec != null ? `${c.duration_sec}s` : '';
    const summary = truncate(out?.summary || c?.summary, 130);
    const meta = [callStatus, dur].filter(Boolean).join(', ');
    const target = to ? ` to ${to}` : '';
    const metaStr = meta ? ` (${meta})` : '';
    if (summary) return `Completed ${dryPrefix}call${target}${metaStr}: ${summary}${postCallNote}`;
    return `Completed ${dryPrefix}call${target}${metaStr}.${postCallNote}`;
  }

  if (type === 'if') {
    const matched = Boolean(out?.matched);
    const rules = Array.isArray(out?.matchedRules) ? out.matchedRules.filter(Boolean) : [];
    const actions = Array.isArray(out?.actionsTaken) ? out.actionsTaken.length : 0;
    const goto = out?.goto;
    const rulePart = matched
      ? `matched ${rules.length ? `“${rules.join(', ')}”` : 'a condition'}`
      : 'no conditions matched';
    const nextPart = goto ? `, then moved to ${goto}` : '';
    const actPart = actions ? ` (${actions} action${actions === 1 ? '' : 's'} taken)` : '';
    return `Checked conditions: ${rulePart}${nextPart}${actPart}.`;
  }

  if (type === 'branch') {
    const matched = out?.matched;
    const goto = out?.goto;
    if (matched === 'else') return `No branch condition matched, so followed the default path${goto ? ` to ${goto}` : ''}.`;
    if (matched) return `Matched “${truncate(matched, 80)}”${goto ? ` and moved to ${goto}` : ''}.`;
    return 'Evaluated branch conditions.';
  }

  if (type === 'approval.ask' && out?.saved) return 'You approved this email before, so it was not asked about again.';
  if (type === 'approval.ask' && out?.decision === 'left_out') return 'You left this person out.';
  if (type === 'approval.ask') {
    const decision = out?.decision || out?.status || 'completed';
    const note = truncate(out?.note || out?.comment, 100);
    return `Approval ${decision}${note ? ` — “${note}”` : ''}.`;
  }

  if (type === 'ai.decide') {
    const msg = truncate(out?.summary || out?.decision || out?.choice || out?.reason || out?.text, 140);
    const rules = Array.isArray(out?.matchedRules) && out.matchedRules.length
      ? ` Matched: ${out.matchedRules.join(', ')}.`
      : '';
    if (msg) return `AI decided: ${msg}${rules}`;
    return `AI finished reviewing this step.${rules}`;
  }

  if (type.startsWith('calendar.')) {
    const ev = out?.event || {};
    const title = truncate(ev.title || cfg?.title || stepName || 'Calendar event', 80);
    const cal = ev.calendar || cfg?.calendar || 'personal';
    const tentative = out?.tentative ?? ev.tentative;
    const when = fmtTime(ev.start_at || cfg?.startAt);
    return `${tentative === false ? 'Confirmed' : 'Added tentative'} event “${title}” on your ${cal} calendar${when ? ` for ${when}` : ''}.`;
  }

  if (type === 'notify') {
    const title = truncate(out?.title || cfg?.title || stepName || 'Notification', 80);
    const msg = truncate(out?.message || cfg?.message, 100);
    if (cfg?.where === 'today') return msg ? `Put “${title}” on Today: ${msg}` : `Put “${title}” on Today.`;
    return msg ? `Sent notification “${title}”: ${msg}` : `Sent notification “${title}”.`;
  }

  if (type === 'log') {
    const kind = cfg?.entryType || 'note';
    const text = truncate(out?.text || cfg?.text, 120);
    return text ? `Logged a ${kind}: “${text}”.` : `Logged a ${kind} entry.`;
  }

  if (type === 'wait.duration') {
    return 'Wait finished — moved on to the next step.';
  }

  if (type === 'wait.event') {
    if (out?.certificateId) return `The new certificate is on file${out.expires ? `, valid until ${out.expires}` : ''}.`;
    if (out?.on && out?.amount) return `Rent of £${Number(out.amount).toLocaleString('en-GB')} is in the books, dated ${out.on}.`;
    const replyText = truncate(out?.summary || out?.reply?.body || out?.body, 110);
    return replyText ? `Received the expected event: “${replyText}”.` : 'Expected event arrived — moved on to the next step.';
  }

  if (type === 'table.add') return `${dryRun ? 'Would add' : 'Added'} a row to “${truncate(out?.table, 80)}”${out?.unread ? ', but AI couldn’t read the text' : ''}.`;
  if (type === 'task.add') return `Added the task “${truncate(out?.name || cfg?.name, 80)}”.`;
  if (type === 'record.update') return `Changed ${out?.field || 'the record'} to “${truncate(out?.value, 80)}”.`;
  if (type === 'file.save') return out?.saved ? `Saved ${out.saved} file${out.saved === 1 ? '' : 's'} to the property: ${truncate(firstList(out.files), 100)}.` : 'There were no new files to save.';
  if (type === 'recipe.start' && out?.already) return `Already in “${truncate(out.recipe, 80)}”, so it wasn’t added again.`;
  if (type === 'recipe.start') return `Added to “${truncate(out?.recipe, 80)}”.`;

  const generic = summariseGeneric(out);
  if (generic) return generic;
  return status === 'succeeded' ? 'Step completed.' : status ? `Step status: ${status}.` : 'No output recorded.';
}
