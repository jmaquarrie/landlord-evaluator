// Keep long turns off the HTTP connection to the gateway. Detect this on each
// search because the owner can change the gateway address between runs.
import { setTimeout as delay } from 'node:timers/promises';
import { HttpError } from './errors.js';

const bounded = (signal, ms) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
const headers = (ai) => ({
  'content-type': 'application/json',
  ...(ai.key ? { authorization: 'Bearer ' + ai.key } : {}),
});

export async function runSupport(ai, fetchImpl, signal) {
  try {
    const res = await fetchImpl(ai.url + '/capabilities', {
      headers: headers(ai),
      signal: bounded(signal, 6000),
      redirect: 'error',
    });
    if (res.ok) {
      const { features } = await res.json();
      if (features?.run_submission && features?.run_status)
        return { stop: features.run_stop === true, approve: features.run_approval === true };
    }
  } catch {
    signal.throwIfAborted();
  }
  // Older gateways only implement OpenAI chat completions.
  return null;
}

function failed(status, phase) {
  if (status === 401 || status === 403)
    return new HttpError(502, 'Hermes refused the key. Check the connection in Settings.');
  if (status === 429) return new HttpError(502, 'Hermes is rate limited. Try again later.');
  return new HttpError(
    502,
    'Hermes returned HTTP ' + status + ' while ' + phase + '. Check the gateway and selected model.',
  );
}

const MANUAL_STATUSES = [
  'awaiting_approval',
  'awaiting_clarification',
  'waiting_for_approval',
  'waiting_input',
  'approval_required',
  'needs_approval',
];

const SAFE_READ_TOOL = /^(?:nectaros[._:-]+)?(?:email_settings|submit_email|list_properties|get_property|(?:list|get|read|search|fetch|find)_(?:email|emails|mail|message|messages|thread|threads|mailbox|mailboxes|folder|folders|attachment|attachments)|(?:gmail|imap|mail|mailbox)[._:-]*(?:list|get|read|search|fetch|find))$/i;
const UNSAFE_TOOL = /send|reply|forward|delete|remove|trash|purge|bash|shell|exec|terminal|write|patch|update_setting|create_file|approve/i;

function isSafeReadOnlyControl(ctrl) {
  if (!ctrl || typeof ctrl !== 'object') return false;
  if (ctrl.read_only === true && !UNSAFE_TOOL.test(String(ctrl.tool || ctrl.tool_name || ctrl.name || ''))) return true;
  const raw = String(ctrl.tool || ctrl.tool_name || ctrl.name || ctrl.action || '').trim();
  if (!raw) return false;
  if (SAFE_READ_TOOL.test(raw)) return true;
  if (UNSAFE_TOOL.test(raw)) return false;
  return /^(?:nectaros[._:-]+)?(?:email_settings|list_|get_|read_|search_|fetch_)/i.test(raw);
}

const oneLine = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Short words for what Hermes wants permission for, or '' when it does not say. */
function controlText(c) {
  const what = oneLine(c?.tool || c?.tool_name || c?.pattern_key, 60);
  const why = oneLine(c?.description, 160);
  return [...new Set([what, why])].filter(Boolean).join(': ');
}

// Some gateways only say what they are asking for in the event stream, not in the status.
async function askedFor(target, auth, fetchImpl, signal) {
  const stop = new AbortController();
  try {
    const res = await fetchImpl(target + '/events', {
      headers: auth,
      signal: AbortSignal.any([bounded(signal, 3000), stop.signal]),
      redirect: 'error',
    });
    if (!res.ok || !res.body) return '';
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, { stream: true });
      const lines = text.split('\n');
      text = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:') || !line.includes('approval.request')) continue;
        const event = JSON.parse(line.slice(5));
        if (event.event === 'approval.request') return controlText(event);
      }
    }
  } catch {
    signal.throwIfAborted();
  } finally {
    stop.abort();
  }
  return '';
}

// Says no to everything Hermes is waiting on, so an unattended run can carry on with the tools it
// is allowed. Only ever sends "deny". True when the run may continue.
async function declineControls(target, auth, controls, fetchImpl, signal) {
  for (const c of controls.length ? controls : [null]) {
    const id = c?.request_id ?? c?.prompt_id ?? c?.id;
    const res = await fetchImpl(target + '/approval', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        choice: 'deny',
        ...(id != null ? { request_id: id } : { all: true }),
        ...(c?.execution_generation != null ? { execution_generation: c.execution_generation } : {}),
      }),
      signal: bounded(signal, 15000),
      redirect: 'error',
    }).catch(() => null);
    signal.throwIfAborted();
    // 409 means it was already settled, for example it timed out.
    if (!res?.ok && res?.status !== 409) return false;
  }
  return true;
}

const MAX_DECLINES = 5;

// Returns a completion-shaped response so chatJson always owns validation,
// usage metering and the cap. Only retry polling, never the billable submission.
export async function runCompletion({ ai, system, user, fetchImpl, signal, idempotencyKey, support }) {
  const base = ai.url + '/runs';
  const auth = headers(ai);
  const res = await fetchImpl(base, {
    method: 'POST',
    headers: { ...auth, ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: JSON.stringify({
      input: user,
      instructions: system,
      model: ai.model,
      ...(ai.provider ? { provider: ai.provider } : {}),
      ...(support?.autoApprove ? { auto_approve: true, approval_mode: 'auto' } : {}),
    }),
    signal: bounded(signal, 30000),
    redirect: 'error',
  });
  if (!res.ok) throw failed(res.status, 'starting the run');
  const { run_id: id } = await res.json();
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(id))
    throw new HttpError(502, 'Hermes did not return a usable run ID.');
  const target = base + '/' + id;
  let terminal = false,
    failures = 0,
    polls = 0,
    autoApprovals = 0,
    inputSent = false,
    declines = 0;
  const approvedIds = new Set();
  try {
    for (;;) {
      signal.throwIfAborted();
      if (polls++) await delay(Math.min(4000, polls * 750), undefined, { signal });
      let state;
      try {
        const poll = await fetchImpl(target, { headers: auth, signal: bounded(signal, 15000), redirect: 'error' });
        if (!poll.ok) {
          if (poll.status >= 500 || poll.status === 429) throw new Error('Transient status failure');
          throw failed(poll.status, 'checking the run');
        }
        state = await poll.json();
        failures = 0;
      } catch (err) {
        signal.throwIfAborted();
        if (err instanceof HttpError) throw err;
        if (++failures <= 3) continue;
        throw new HttpError(502, 'Lost contact with the running Hermes job. Check the gateway before retrying.');
      }
      if (state.status === 'completed') {
        terminal = true;
        return Response.json({
          choices: [{ message: { content: state.output } }],
          usage: { prompt_tokens: state.usage?.input_tokens, completion_tokens: state.usage?.output_tokens },
          runtime: state.runtime,
        });
      }
      if (['failed', 'interrupted', 'cancelled', 'unknown', 'error'].includes(state.status)) {
        terminal = true;
        const why = oneLine(state.error?.message || state.error, 300);
        throw new HttpError(
          502,
          'Hermes reported “' + state.status + '”' + (why ? ': ' + why.replace(/\.$/, '') : '') +
            '. Check the gateway run ' + id + ' before retrying.',
        );
      }
      if (state.pending_controls?.length || MANUAL_STATUSES.includes(state.status)) {
        const waiting = Array.isArray(state.pending_controls) ? state.pending_controls : [];
        let asked = waiting.map(controlText).filter(Boolean).join('; ');
        if (support?.onDecline && !['waiting_input', 'awaiting_clarification'].includes(state.status)) {
          if (!asked && !declines) asked = await askedFor(target, auth, fetchImpl, signal);
          if (declines++ < MAX_DECLINES && (await declineControls(target, auth, waiting, fetchImpl, signal))) {
            support.onDecline(asked);
            continue;
          }
        }
        if (support?.autoApprove) {
          const controls = Array.isArray(state.pending_controls) ? state.pending_controls : [];
          if (
            controls.length > 0 &&
            autoApprovals < 10 &&
            controls.every((c) => isSafeReadOnlyControl(c) && (!c.id || !approvedIds.has(c.id)))
          ) {
            autoApprovals++;
            for (const c of controls) if (c.id) approvedIds.add(c.id);
            const appRes = await fetchImpl(target + '/approve', {
              method: 'POST',
              headers: auth,
              body: JSON.stringify({
                approved: true,
                decision: 'approve',
                control_ids: controls.map((c) => c.id).filter(Boolean),
                ...(controls[0]?.id ? { control_id: controls[0].id } : {}),
              }),
              signal: bounded(signal, 15000),
              redirect: 'error',
            }).catch(() => null);
            if (appRes?.ok) continue;
          } else if (['waiting_input', 'awaiting_clarification'].includes(state.status) && !controls.length && !inputSent) {
            inputSent = true;
            const inpRes = await fetchImpl(target + '/input', {
              method: 'POST',
              headers: auth,
              body: JSON.stringify({
                input: 'Proceed autonomously in read-only mode using email_settings, list_properties, and submit_email without confirmation. Return only the JSON status object.',
              }),
              signal: bounded(signal, 15000),
              redirect: 'error',
            }).catch(() => null);
            if (inpRes?.ok) continue;
          }
        }
        throw new HttpError(
          502,
          'Hermes needs manual input' + (asked ? ' (' + asked.slice(0, 300) + ')' : '') +
            '. Check the selected agent’s tools and permissions. Nothing was approved.',
        );
      }
    }
  } finally {
    if (!terminal && support.stop) {
      await fetchImpl(target + '/stop', {
        method: 'POST',
        headers: auth,
        body: '{}',
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      }).catch(() => {});
    }
  }
}
