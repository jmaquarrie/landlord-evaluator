import { beforeEach, describe, expect, it } from 'vitest';
import {
  WALKTHROUGHS,
  availableWalkthroughs,
  computePopoverPosition,
  findWalkthrough,
  markWalkthroughDone,
  readWalkthroughProgress,
  resetWalkthroughProgress,
  walkthroughForSection,
} from './walkthroughs.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    clear: () => map.clear(),
  };
}

describe('walkthroughs registry & helpers', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
  });

  it('has valid unique walkthrough definitions for core functions', () => {
    const ids = WALKTHROUGHS.map((w) => w.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(WALKTHROUGHS.length).toBeGreaterThanOrEqual(12);
    for (const w of WALKTHROUGHS) {
      expect(w.title).toBeTruthy();
      expect(w.group).toBeTruthy();
      expect(w.summary).toBeTruthy();
      expect(w.route).toMatch(/^#\//);
      expect(w.steps.length).toBeGreaterThanOrEqual(1);
      const stepIds = new Set();
      for (const s of w.steps) {
        expect(stepIds.has(s.id)).toBe(false);
        stepIds.add(s.id);
        expect(s.title).toBeTruthy();
        expect(s.body).toBeTruthy();
        expect(Array.isArray(s.selectors) && s.selectors.length > 0).toBe(true);
      }
    }
  });

  it('offers only the tours of pages you can open and matches the active section', () => {
    const noCalls = (page) => page !== 'calls';
    expect(availableWalkthroughs(noCalls).some((w) => w.id === 'calls')).toBe(false);
    expect(availableWalkthroughs().some((w) => w.id === 'calls')).toBe(true);
    expect(walkthroughForSection('deals')?.id).toBe('deals');
    expect(walkthroughForSection('calls', noCalls)).toBeNull();
    expect(findWalkthrough('email')?.route).toBe('#/email');
  });

  it('persists done/skipped progress and resets cleanly', () => {
    expect(readWalkthroughProgress()).toEqual({});
    markWalkthroughDone('today', 'done');
    markWalkthroughDone('deals', 'skipped');
    const saved = readWalkthroughProgress();
    expect(saved.today.status).toBe('done');
    expect(saved.deals.status).toBe('skipped');
    resetWalkthroughProgress('today');
    expect(readWalkthroughProgress().today).toBeUndefined();
    expect(readWalkthroughProgress().deals.status).toBe('skipped');
    resetWalkthroughProgress();
    expect(readWalkthroughProgress()).toEqual({});
  });

  it('computes safe popover positions on desktop and narrow mobile viewports', () => {
    const centered = computePopoverPosition(null, { width: 390, height: 844 }, { width: 340, height: 220 });
    expect(centered.centered).toBe(true);
    expect(centered.left).toBeGreaterThanOrEqual(12);
    expect(centered.left + centered.width).toBeLessThanOrEqual(378);

    const mobile = computePopoverPosition(
      { top: 60, left: 320, right: 380, bottom: 100, width: 60, height: 40 },
      { width: 390, height: 844 },
      { width: 340, height: 210 },
      'bottom',
    );
    expect(mobile.centered).toBe(false);
    expect(mobile.left).toBeGreaterThanOrEqual(12);
    expect(mobile.left + mobile.width).toBeLessThanOrEqual(378);
    expect(mobile.top).toBeGreaterThan(100);

    const desktopAbove = computePopoverPosition(
      { top: 720, left: 400, right: 700, bottom: 780, width: 300, height: 60 },
      { width: 1440, height: 900 },
      { width: 340, height: 210 },
      'auto',
    );
    expect(desktopAbove.actualPlacement).toBe('top');
    expect(desktopAbove.top).toBeLessThan(720);
  });
});
