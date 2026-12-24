import { describe, expect, it } from 'vitest';
import { describeStepRun } from './stepSummary.js';

describe('describeStepRun', () => {
  it('explains failed, cancelled, and DNC outcomes in plain English', () => {
    expect(describeStepRun({ status: 'failed', error: 'SMTP timeout' })).toBe('This step failed: SMTP timeout');
    expect(describeStepRun({ status: 'cancelled_by_dnc' })).toContain('Do Not Call');
    expect(describeStepRun({ status: 'cancelled' })).toContain('cancelled');
  });

  it('explains waiting and approval states', () => {
    expect(describeStepRun({ status: 'waiting', waiting_for: { approvalId: 'a1' } }, { stepType: 'approval.ask' }))
      .toBe('Waiting for your approval before the recipe continues.');
    expect(describeStepRun({ status: 'waiting', wake_at: '2026-12-22T09:00:00Z' }, { stepType: 'wait.duration' }))
      .toContain('Paused until');
    expect(describeStepRun({ status: 'waiting', waiting_for: { eventKind: 'call.completed' } }, { stepType: 'wait.event' }))
      .toBe('Waiting for a call in this recipe to finish.');
    expect(describeStepRun({ status: 'waiting', waiting_for: { eventKind: 'email.reply' } }, { stepType: 'wait.event' }))
      .toContain('Waiting for email reply');
  });

  it('summarises email, SMS, and call steps clearly', () => {
    expect(describeStepRun(
      { status: 'succeeded', output: { channel: 'email', to: 'agent@example.com', subject: 'Viewing request' } },
      { stepType: 'email.send', dryRun: true },
    )).toBe('Sent dry-run email to agent@example.com with subject “Viewing request”.');

    expect(describeStepRun(
      { status: 'succeeded', output: { channel: 'sms', to: '+447700900001', body: 'Can you do Tuesday?' } },
      { stepType: 'sms.send' },
    )).toBe('Sent text to +447700900001: “Can you do Tuesday?”.');

    expect(describeStepRun(
      { status: 'post_call_approval', output: { channel: 'call', status: 'completed', summary: 'Quoted £450 for boiler check' } },
      { stepType: 'call.place', calls: [{ to_number: '+447700900002', duration_sec: 95 }] },
    )).toBe('Completed call to +447700900002 (completed, 95s): Quoted £450 for boiler check Needs your approval before acting on what was promised.');
  });

  it('summarises if, branch, ai.decide, research, calendar, notify, and log steps', () => {
    expect(describeStepRun(
      { status: 'succeeded', output: { matched: true, matchedRules: ['quote <= £500'], goto: 'step_book', actionsTaken: [{}] } },
      { stepType: 'if' },
    )).toBe('Checked conditions: matched “quote <= £500”, then moved to step_book (1 action taken).');

    expect(describeStepRun(
      { status: 'succeeded', output: { matched: 'else', goto: 'step_fallback' } },
      { stepType: 'branch' },
    )).toBe('No branch condition matched, so followed the default path to step_fallback.');

    expect(describeStepRun(
      { status: 'succeeded', output: { summary: 'Book Tuesday morning slot' } },
      { stepType: 'ai.decide' },
    )).toBe('AI decided: Book Tuesday morning slot');

    expect(describeStepRun(
      { status: 'succeeded', output: { source: 'research.find', count: 2, items: [{ name: 'Acme Gas' }, { name: 'North Heat' }] } },
      { stepType: 'research.find' },
    )).toBe('Found 2 matching items (e.g. Acme Gas, North Heat).');

    expect(describeStepRun(
      { status: 'succeeded', output: { tentative: false, event: { title: 'Gas check', calendar: 'work', start_at: '2026-12-22T10:00:00Z' } } },
      { stepType: 'calendar.add' },
    )).toContain('Confirmed event “Gas check” on your work calendar');

    expect(describeStepRun(
      { status: 'succeeded', output: { title: 'Quote ready', message: '£450 from Acme' } },
      { stepType: 'notify' },
    )).toBe('Sent notification “Quote ready”: £450 from Acme');

    expect(describeStepRun(
      { status: 'succeeded', resolved_config: { entryType: 'note', text: 'Called plumber' }, output: {} },
      { stepType: 'log' },
    )).toBe('Logged a note: “Called plumber”.');
  });

  it('falls back cleanly to readable key/value pairs for unknown step types', () => {
    expect(describeStepRun(
      { status: 'succeeded', output: { id: 'abc', providerCallId: 'p1', resultCode: 'ok', totalCost: 450 } },
      { stepType: 'custom.step' },
    )).toBe('result code: ok · total cost: 450');
  });
});
