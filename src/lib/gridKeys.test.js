import { describe, expect, it } from 'vitest';
import { applyColumnOrder, isTypingTarget, nextGridIndex, reorderColumns } from './gridKeys.js';

describe('gridKeys', () => {
  it('steps row index with j/k/arrows/Home/End and ignores unrelated keys', () => {
    expect(nextGridIndex(null, 'j', 5)).toBe(0);
    expect(nextGridIndex(0, 'ArrowDown', 5)).toBe(1);
    expect(nextGridIndex(4, 'j', 5)).toBe(4);
    expect(nextGridIndex(null, 'k', 5)).toBe(4);
    expect(nextGridIndex(2, 'ArrowUp', 5)).toBe(1);
    expect(nextGridIndex(0, 'k', 5)).toBe(0);
    expect(nextGridIndex(2, 'Home', 5)).toBe(0);
    expect(nextGridIndex(2, 'End', 5)).toBe(4);
    expect(nextGridIndex(1, 'x', 5)).toBe(null);
    expect(nextGridIndex(0, 'j', 0)).toBe(null);
  });

  it('reorders movable columns while keeping select, pinned name, and actions in place', () => {
    expect(reorderColumns(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(reorderColumns(['a', 'b', 'c'], 'a', 'missing')).toEqual(['a', 'b', 'c']);

    const cols = [
      { key: 'select' },
      { key: 'name' },
      { key: 'email' },
      { key: 'phone' },
      { key: 'company' },
      { key: 'actions' },
    ];
    expect(applyColumnOrder(cols, ['company', 'phone', 'email']).map((c) => c.key)).toEqual([
      'select', 'name', 'company', 'phone', 'email', 'actions',
    ]);
    // Unknown new columns stay cleanly at the end before actions.
    expect(applyColumnOrder(cols, ['phone']).map((c) => c.key)).toEqual([
      'select', 'name', 'phone', 'email', 'company', 'actions',
    ]);
  });

  it('identifies typing targets and dialogs', () => {
    expect(isTypingTarget({ tagName: 'INPUT' })).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTypingTarget({ tagName: 'SELECT' })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', closest: () => ({}) })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', closest: () => null })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
