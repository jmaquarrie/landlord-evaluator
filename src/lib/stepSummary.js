// Turns one step of a recipe run into a sentence that says what happened.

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

export function callLength(seconds) {
  const s = Number(seconds);
  if (seconds == null || !Number.isFinite(s)) return '';
  return s < 60 ? `${s} second${s === 1 ? '' : 's'}` : `${Math.round(s / 60)} minute${Math.round(s / 60) === 1 ? '' : 's'}`;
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
 * @param {(id: string) => string} [opts.nameOf] the name of another step, for "went on to"
 * @returns {string}
 */
export function describeStepRun(sr, { stepType = '', stepName = '', emails = [], calls = [], dryRun = false, nameOf = null } = {}) {
  if (!sr) return 'No step details recorded yet.';

  const out = sr.output && typeof sr.output === 'object' ? sr.output : null;
  const cfg = sr.resolved_config && typeof sr.resolved_config === 'object' ? sr.resolved_config : null;
  const status = String(sr.status || '').toLowerCase();
  const type = String(stepType || '').toLowerCase();
  const channel = String(out?.channel || '').toLowerCase();
  const wakeLabel = fmtTime(sr.wake_at);
  const test = Boolean(dryRun || out?.dryRun || out?.simulated);
  const next = (id) => (id && id !== '__end__' ? `“${nameOf ? nameOf(id) : String(id).replaceAll('_', ' ')}”` : '');
  const until = wakeLabel ? `, until ${wakeLabel} at the latest` : '';

  if (status === 'failed') {
    const err = truncate(sr.error, 140);
    return err ? `This didn’t work: ${err}` : 'This didn’t work, and it didn’t say why.';
  }
  if (status === 'cancelled_by_dnc') {
    return 'Nobody was contacted, because this person is marked “do not call”.';
  }
  if (status === 'cancelled') {
    return 'Stopped before it finished.';
  }
  if (status === 'skipped') return 'This step was skipped.';
  if (status === 'deferred') {
    const reason = truncate(sr.error, 110);
    if (wakeLabel && reason) return `Paused until ${wakeLabel} (${reason}).`;
    if (wakeLabel) return `Paused and rescheduled to run at ${wakeLabel}.`;
    return reason ? `Paused: ${reason}.` : 'Paused and will retry later.';
  }
  if (status === 'running') {
    return stepName ? `Doing “${stepName}” now.` : 'Doing this now.';
  }
  if (status === 'pending' && sr.defer_reason === 'delivery') return truncate(sr.error, 140);
  if (status === 'pending' && wakeLabel) {
    return `${sr.defer_reason ? 'Waits until' : 'Starts'} ${wakeLabel}.`;
  }
  if (status === 'waiting' || status === 'pending') {
    const wf = sr.waiting_for && typeof sr.waiting_for === 'object' ? sr.waiting_for : null;
    if (wf?.branchesOf) return `Waiting for everyone in the list to ${wf.until === 'replied' ? 'reply' : 'finish'}${until}.`;
    if (type === 'ask.choice') return 'Waiting for you to answer.';
    if (type === 'approval.ask' || wf?.approvalId) {
      return 'Waiting for your answer before it carries on.';
    }
    if (type === 'wait.event' && wf?.eventKind === 'call.completed') {
      return `Waiting for a call to finish${until}.`;
    }
    if (type === 'call.place' || wf?.eventKind === 'call.completed') {
      return 'On the phone. What was said shows here once the call ends.';
    }
    if (type === 'wait.event' || wf?.eventKind) {
      const result = { 'result.certificate': 'a new certificate to be filed', 'result.rent': 'the rent to reach your books' }[wf?.eventKind];
      if (result) return `Waiting for ${result}${until}.`;
      const what = { 'email.reply': 'a reply to the email', 'email.inbound': 'an email', 'sms.inbound': 'a text back', 'call.inbound': 'a call back' }[wf?.eventKind || cfg?.kind] || 'an answer';
      return `Waiting for ${what}${until}.`;
    }
    if (type === 'wait.duration' || wf?.timer) {
      return wakeLabel ? `Waiting until ${wakeLabel}, then it carries on.` : 'Waiting before it carries on.';
    }
    return wakeLabel ? `Starts ${wakeLabel}.` : 'Starts in a moment.';
  }

  // Completed / succeeded / post_call_approval
  const postCallNote = status === 'post_call_approval' ? ' It needs your answer before anything is agreed.' : '';

  if (type === 'research.find' || out?.source === 'research.find') {
    const count = Number.isFinite(Number(out?.count)) ? Number(out.count) : Array.isArray(out?.items) ? out.items.length : 0;
    const sample = Array.isArray(out?.items)
      ? out.items.slice(0, 2).map((it) => it?.name || it?.title || it?.address || it?.email).filter(Boolean)
      : [];
    if (count === 0) return 'Looked for a match and found nobody.';
    const extra = sample.length ? `: ${sample.join(', ')}${count > sample.length ? ` and ${count - sample.length} more` : ''}` : '';
    return `Found ${count}${extra}.`;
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
    return `${test ? 'Test only, not sent: an email' : 'Emailed'}${to ? `${test ? ' to' : ''} ${to}` : test ? '' : ' them'}${subject ? ` about “${subject}”` : ''}.`;
  }

  if (type === 'sms.send' || channel === 'sms') {
    const to = firstList(out?.to || cfg?.to);
    const body = truncate(out?.body || out?.message || cfg?.body || cfg?.message, 90);
    return `${test ? 'Test only, not sent: a text' : 'Texted'}${to ? `${test ? ' to' : ''} ${to}` : test ? '' : ' them'}${body ? `: “${body}”` : ''}.`;
  }

  if (type === 'call.place' || channel === 'call' || calls.length > 0) {
    const c = calls[0];
    const to = firstList(out?.to || c?.to_number || cfg?.to || cfg?.phone);
    const answered = { no_answer: 'nobody answered', voicemail: 'it went to voicemail', busy: 'the line was busy', failed: 'the call didn’t go through' }[out?.status || c?.status];
    const length = !answered && callLength(c?.duration_sec);
    const summary = truncate(out?.summary || c?.summary, 130);
    const who = test ? `Test only, nobody was called${to ? `: a call to ${to}` : ''}` : `Called ${to || 'them'}`;
    return `${who}${length ? ` for ${length}` : ''}${answered ? `, but ${answered}` : ''}.${summary ? ` ${summary}${/[.!?…]$/.test(summary) ? '' : '.'}` : ''}${postCallNote}`;
  }

  if (type === 'if') {
    const matched = Boolean(out?.matched);
    const rules = Array.isArray(out?.matchedRules) ? out.matchedRules.filter(Boolean) : [];
    const goto = next(out?.goto);
    return `${matched ? `Yes: ${rules.length ? `“${rules.join('”, “')}”` : 'it matched'}` : 'Nothing matched'}${goto ? `, so it went on to ${goto}` : ''}.`;
  }

  if (type === 'branch') {
    const matched = out?.matched;
    const goto = next(out?.goto);
    if (matched && matched !== 'else') return `Yes: “${truncate(matched, 80)}”${goto ? `, so it went on to ${goto}` : ''}.`;
    return `Nothing matched${goto ? `, so it went on to ${goto}` : ''}.`;
  }

  if (type === 'approval.ask' && out?.saved) return 'You approved this email before, so it was not asked about again.';
  if (type === 'approval.ask' && out?.decision === 'left_out') return 'You left this person out.';
  if (type === 'approval.ask') {
    const decision = String(out?.decision || out?.status || '');
    const note = truncate(out?.note || out?.comment, 100);
    const answer = /^(approve|yes)/.test(decision) ? 'You said yes' : /^(reject|no$|declin)/.test(decision) ? 'You said no' : /expir/.test(decision) ? 'You didn’t answer in time' : 'You answered';
    return `${answer}${note ? `: “${note}”` : ''}.`;
  }

  if (type === 'ai.decide') {
    const msg = truncate(out?.summary || out?.decision || out?.choice || out?.reason || out?.text, 140);
    const rules = Array.isArray(out?.matchedRules) && out.matchedRules.length
      ? ` It matched ${out.matchedRules.join(', ')}.`
      : '';
    if (msg) return `AI decided: ${msg}${rules}`;
    return `AI has read it.${rules}`;
  }

  if (type.startsWith('calendar.')) {
    const ev = out?.event || {};
    const title = truncate(ev.title || cfg?.title || stepName || 'Calendar event', 80);
    const cal = ev.calendar || cfg?.calendar || 'personal';
    const tentative = out?.tentative ?? ev.tentative;
    const when = fmtTime(ev.start_at || cfg?.startAt);
    return `${tentative === false ? 'Booked' : 'Pencilled in'} “${title}” on your ${cal} calendar${when ? ` for ${when}` : ''}.`;
  }

  if (type === 'notify') {
    const title = truncate(out?.title || cfg?.title || stepName || 'Notification', 80);
    const msg = truncate(out?.message || cfg?.message, 100);
    if (cfg?.where === 'today') return msg ? `Put “${title}” on Today: ${msg}` : `Put “${title}” on Today.`;
    return `${test ? 'Test only: an alert' : 'Sent you an alert'}, “${title}”${msg ? `: ${msg}` : '.'}`;
  }

  if (type === 'log') {
    const kind = cfg?.entryType || 'note';
    const text = truncate(out?.text || cfg?.text, 120);
    return text ? `Saved a ${kind}: “${text}”.` : `Saved a ${kind}.`;
  }

  if (type === 'wait.duration') {
    return 'Finished waiting and carried on.';
  }

  if (type === 'wait.event') {
    if (out?.certificateId) return `The new certificate is on file${out.expires ? `, valid until ${out.expires}` : ''}.`;
    if (out?.on && out?.amount) return `Rent of £${Number(out.amount).toLocaleString('en-GB')} is in the books, dated ${out.on}.`;
    const replyText = truncate(out?.summary || out?.reply?.body || out?.body, 110);
    return replyText ? `They answered: “${replyText}”` : /timeout|expired/.test(String(out?.which || out?.status || '')) ? 'Nobody answered in time.' : 'It arrived, so the recipe carried on.';
  }

  if (type === 'table.add') return `${dryRun ? 'Would add' : 'Added'} a row to “${truncate(out?.table, 80)}”${out?.unread ? ', but AI couldn’t read the text' : ''}.`;
  if (type === 'task.add') return `Added the task “${truncate(out?.name || cfg?.name, 80)}”.`;
  if (type === 'record.update') return `Changed ${out?.field || 'the record'} to “${truncate(out?.value, 80)}”.`;
  if (type === 'file.save') return out?.saved ? `Saved ${out.saved} file${out.saved === 1 ? '' : 's'} to the property: ${truncate(firstList(out.files), 100)}.` : 'There were no new files to save.';
  if (type === 'recipe.start' && out?.already) return `Already in “${truncate(out.recipe, 80)}”, so it wasn’t added again.`;
  if (type === 'recipe.start') return `Added to “${truncate(out?.recipe, 80)}”.`;

  const generic = summariseGeneric(out);
  if (generic) return generic;
  return status === 'succeeded' ? 'Done.' : 'Nothing to show yet.';
}
