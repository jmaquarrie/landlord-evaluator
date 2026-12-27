import { describe, expect, it } from 'vitest';
import { RUN_FILTERS, explainProblem, isRetrying, runHeadline, runState, stepState, stepsToCome } from './runWords.js';

const recipe = { steps: [
  { id: 'ask', type: 'approval.ask', name: 'Check the email' },
  { id: 'mail', type: 'email.send', name: 'Ask for a quote' },
  { id: 'reply', type: 'wait.event', name: 'Wait for the reply' },
  { id: 'tell', type: 'notify', name: 'Tell me the price' },
] };
const at = (id, status, more) => ({ id: `r-${id}`, step_id: id, status, ...more });

describe('a run in words', () => {
  it('has words for every status, and a filter that finds it', () => {
    const all = ['running', 'waiting', 'awaiting_approval', 'paused', 'completed', 'failed', 'cancelled', 'expired'];
    for (const status of all) {
      expect(runState(status).label).not.toMatch(/_|approval|cancel|expire|fail/i);
      expect(RUN_FILTERS.filter((f) => f.value.split(',').includes(status))).toHaveLength(1);
    }
    expect(stepState(at('ask', 'waiting', { waiting_for: { approvalId: 'a' } })).label).toBe('Needs you');
    expect(stepState(at('reply', 'waiting', { waiting_for: { eventKind: 'email.reply' } })).label).toBe('Waiting');
  });

  it('says where it is by the name of the step, never its code', () => {
    expect(runHeadline({ run: { status: 'failed' }, recipe, stepRuns: [at('ask', 'succeeded'), at('mail', 'failed')] })).toBe('It stopped at “Ask for a quote” because something went wrong.');
    expect(runHeadline({ run: { status: 'running' }, recipe, stepRuns: [at('mail', 'pending')] })).toBe('Next: “Ask for a quote”, in a moment.');
    expect(runHeadline({ run: { status: 'waiting' }, recipe, stepRuns: [at('reply', 'waiting', { waiting_for: { eventKind: 'email.reply' } })] })).toBe('Waiting for a reply to the email.');
    expect(runHeadline({ run: { status: 'completed', dry_run: true }, recipe })).toMatch(/Nothing was really sent/);
  });

  it('lists what is still to come, and says when some may be left out', () => {
    const run = { status: 'waiting' };
    expect(stepsToCome({ run, recipe, stepRuns: [at('ask', 'succeeded'), at('mail', 'waiting')] })).toMatchObject({ steps: [{ id: 'reply' }, { id: 'tell' }], sure: true });
    const forked = { steps: [{ id: 'if', type: 'if', name: 'Is it cheap?', config: { rules: [{ condition: 'cheap', goto: 'c' }] } }, { id: 'b', type: 'notify' }, { id: 'c', type: 'notify' }] };
    expect(stepsToCome({ run, recipe: forked, stepRuns: [at('if', 'waiting')] })).toMatchObject({ steps: [{ id: 'b' }, { id: 'c' }], sure: false });
    expect(stepsToCome({ run: { status: 'completed' }, recipe, stepRuns: [at('ask', 'succeeded')] }).steps).toEqual([]);
  });

  it('says what went wrong and what to do, and keeps the exact message', () => {
    expect(explainProblem('Contact "Ann" is marked do_not_call.')).toMatchObject({ what: expect.stringContaining('do not call'), more: 'Contact "Ann" is marked do_not_call.' });
    expect(explainProblem('Vapi API key is not configured').link.href).toBe('#/settings/recipes');
    expect(explainProblem('fetch failed').fix).toMatch(/try again/);
    expect(explainProblem('Something odd')).toMatchObject({ what: 'Something odd', more: null });
    expect(explainProblem(null).what).not.toBe('');
  });

  it('a wait with a reason is not a problem, a second try is', () => {
    expect(isRetrying(at('mail', 'pending', { error: 'Outside the call hours', defer_reason: 'call_hours' }))).toBe(false);
    expect(isRetrying(at('mail', 'pending', { error: 'fetch failed' }))).toBe(true);
  });
});
