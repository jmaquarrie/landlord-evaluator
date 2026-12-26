import { describe, expect, it } from 'vitest';
import { cannotCall, outcomeOf } from './browserPhone.js';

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
