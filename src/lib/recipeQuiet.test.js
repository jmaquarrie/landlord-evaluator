import { describe, expect, it } from 'vitest';
import { isExternalCommsStep, isStepQuiet } from './recipeQuiet.js';

describe('recipeQuiet helpers (F-636, F-648)', () => {
  it('treats calls, emails, SMS, and WhatsApp as external comms', () => {
    expect(isExternalCommsStep('email.send')).toBe(true);
    expect(isExternalCommsStep('email.reply')).toBe(true);
    expect(isExternalCommsStep('sms.send')).toBe(true);
    expect(isExternalCommsStep('call.place')).toBe(true);
    expect(isExternalCommsStep('whatsapp.send')).toBe(true);
    expect(isExternalCommsStep('log')).toBe(false);
    expect(isExternalCommsStep('ai.decide')).toBe(false);
    expect(isExternalCommsStep('task.add')).toBe(false);
  });

  it('auto-enables quiet for non-comms steps and respects explicit overrides', () => {
    expect(isStepQuiet({ type: 'log' })).toBe(true);
    expect(isStepQuiet({ type: 'ai.decide' })).toBe(true);
    expect(isStepQuiet({ type: 'email.send' })).toBe(false);
    expect(isStepQuiet({ type: 'call.place' })).toBe(false);
    expect(isStepQuiet({ type: 'whatsapp.send' })).toBe(false);
    expect(isStepQuiet({ type: 'log', quiet: false })).toBe(false);
    expect(isStepQuiet({ type: 'email.send', quiet: true })).toBe(true);
    expect(isStepQuiet({ type: 'email.send', config: { quiet: true } })).toBe(true);
  });
});
