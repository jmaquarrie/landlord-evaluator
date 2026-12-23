import { describe, expect, it } from 'vitest';
import { otherAmounts, replyTemplate, startingOffer } from './agentReply.js';

describe('replying to the agent after a viewing', () => {
  it('starts the offer at the max after renovation, never above asking', () => {
    expect(startingOffer(99431, 120000)).toBe(99000);
    expect(startingOffer(150000, 120000)).toBe(120000);
    expect(startingOffer(0, 120000)).toBe(null);
    expect(startingOffer(-5, null)).toBe(null);
  });
  it('writes an offer with the figure given and the work seen', () => {
    const r = replyTemplate({ kind: 'offer', name: 'Sam', address: '12 Sample Street', offer: 95000, repairs: ['Walls and pointing: cracks, bulges', 'EPC and insulation'] });
    expect(r.subject).toBe('Offer for 12 Sample Street');
    expect(r.body).toContain('Hi Sam,');
    expect(r.body).toContain('£95,000');
    expect(r.body).toContain('needed:\n- Walls and pointing\n- EPC and insulation\n\n');
    expect(otherAmounts(r.body, [95000])).toEqual([]);
  });
  it('mentions no money when declining', () => {
    expect(otherAmounts(replyTemplate({ kind: 'decline', offer: 95000 }).body)).toEqual([]);
  });
  it('spots a figure the AI changed or added', () => {
    expect(otherAmounts('I offer £95,000. My top figure is £99,000, or 101k.', [95000])).toEqual(['£99,000', '101k']);
    expect(otherAmounts('I offer £95k for the 3 bed at 12 Sample Street', [95000])).toEqual([]);
  });
});
