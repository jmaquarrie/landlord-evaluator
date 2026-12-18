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
      if (features?.run_submission && features?.run_status) return { stop: features.run_stop === true };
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
    polls = 0;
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
        throw new HttpError(
          502,
          'Hermes reported “' + state.status + '”. Check the gateway run ' + id + ' before retrying.',
        );
      }
      if (
        state.pending_controls?.length ||
        ['awaiting_approval', 'awaiting_clarification', 'waiting_for_approval'].includes(state.status)
      )
        throw new HttpError(
          502,
          'Hermes needs manual input. Check the selected agent’s tools and permissions. Nothing was approved.',
        );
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
