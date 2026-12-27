import { describe, expect, it } from 'vitest';
import { cannotCall, openPhoneLine, outcomeOf } from './browserPhone.js';

describe('calls in the browser', () => {
  it('says how a call went', () => {
    expect(outcomeOf({ answered: true, cause: 'NORMAL_CLEARING' })).toBe('completed');
    expect(outcomeOf({ answered: false, cause: 'USER_BUSY' })).toBe('busy');
    expect(outcomeOf({ answered: false, sipCode: 480 })).toBe('no_answer');
    expect(outcomeOf({ answered: false, cause: 'CANCEL' })).toBe('no_answer');
    expect(outcomeOf({ answered: false, cause: 'CALL_REJECTED' })).toBe('failed');
  });
  it('explains why a plain address on the home network can’t be used', () => {
    expect(cannotCall({ isSecureContext: false })).toMatch(/https/);
    expect(cannotCall({ isSecureContext: true, navigator: {} })).toMatch(/can’t make calls/);
    expect(cannotCall({ isSecureContext: true, RTCPeerConnection: class {}, navigator: { mediaDevices: { getUserMedia() {} } } })).toBeNull();
  });
});

describe('calls coming in', () => {
  const setUp = async ({ busy = false } = {}) => {
    const on = {};
    const rung = [];
    class TelnyxRTC {
      connected = true;
      on(name, f) { on[name] = f; }
      connect() { on['telnyx.ready'](); }
      disconnect() { this.connected = false; }
    }
    const line = openPhoneLine({ token: 't', busy: () => busy, onRing: (c) => rung.push(c), sdk: async () => ({ TelnyxRTC }) });
    await new Promise((r) => { setTimeout(r); });
    const call = { id: 'a', state: 'ringing', direction: 'inbound', options: { remoteCallerNumber: '+447700900200' }, answered: 0, hungUp: 0, answer() { this.answered += 1; }, hangup() { this.hungUp += 1; } };
    const say = (state) => { call.state = state; on['telnyx.notification']({ type: 'callUpdate', call }); };
    return { line, rung, call, say };
  };
  it('rings once, answers, and says how it ended', async () => {
    const { line, rung, call, say } = await setUp();
    expect(line.ready()).toBe(true);
    say('ringing'); say('ringing');
    expect(rung).toHaveLength(1);
    expect(rung[0].number).toBe('+447700900200');
    const states = [];
    rung[0].answer({ record: false, onState: (s, d) => states.push([s, d?.status]), onProblem: () => {} });
    say('active'); say('hangup'); say('destroy');
    await new Promise((r) => { setTimeout(r); });
    expect(call.answered).toBe(1);
    expect(states).toEqual([['connecting', undefined], ['active', undefined], ['ended', 'completed']]);
  });
  it('says when the caller has gone, and sends one straight on while busy', async () => {
    const first = await setUp();
    first.say('ringing');
    let gone = 0;
    first.rung[0].onGone = () => { gone += 1; };
    first.say('hangup'); first.say('destroy');
    expect(gone).toBe(1);
    const second = await setUp({ busy: true });
    second.say('ringing');
    expect(second.rung).toHaveLength(0);
    expect(second.call.hungUp).toBe(1);
  });
});
