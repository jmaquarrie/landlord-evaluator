import { describe, expect, it } from 'vitest';
import { buildInlinePatch, isInlineDirty, normalizeInlineValue, stepRecordId } from './inlineEdit.js';

describe('inlineEdit helpers', () => {
  it('normalises blank text, email, tel and select values to null by default', () => {
    expect(normalizeInlineValue('   ', 'text')).toBeNull();
    expect(normalizeInlineValue(null, 'email')).toBeNull();
    expect(normalizeInlineValue(undefined, 'tel')).toBeNull();
    expect(normalizeInlineValue('', 'select')).toBeNull();
    expect(normalizeInlineValue('  07700 900123  ', 'tel')).toBe('07700 900123');
    expect(normalizeInlineValue('  ', 'text', { emptyAsString: true })).toBe('');
  });

  it('validates ISO dates and rejects invalid non-empty strings', () => {
    expect(normalizeInlineValue('2026-12-27', 'date')).toBe('2026-12-27');
    expect(normalizeInlineValue('  ', 'date')).toBeNull();
    expect(() => normalizeInlineValue('27/12/2026', 'date')).toThrow('Use YYYY-MM-DD');
  });

  it('detects dirty state treating null, undefined and empty string as equal', () => {
    expect(isInlineDirty(null, '', 'text')).toBe(false);
    expect(isInlineDirty(undefined, '   ', 'email')).toBe(false);
    expect(isInlineDirty('a@b.co.uk', ' a@b.co.uk ', 'email')).toBe(false);
    expect(isInlineDirty('a@b.co.uk', 'c@d.co.uk', 'email')).toBe(true);
    expect(isInlineDirty('active', 'void', 'select')).toBe(true);
  });

  it('builds minimal patches or returns null when unchanged', () => {
    expect(buildInlinePatch('phone', null, '   ', 'tel')).toBeNull();
    expect(buildInlinePatch('phone', '0123', '0123', 'tel')).toBeNull();
    expect(buildInlinePatch('phone', '0123', ' 0456 ', 'tel')).toEqual({ phone: '0456' });
    expect(buildInlinePatch('email', 'a@b.com', '', 'email')).toEqual({ email: null });
    expect(buildInlinePatch('status', 'active', 'refurb', 'select')).toEqual({ status: 'refurb' });
  });

  it('steps through record ids and returns null at boundaries', () => {
    const ids = ['a', 'b', 'c'];
    expect(stepRecordId(ids, 'a', -1)).toBeNull();
    expect(stepRecordId(ids, 'a', 1)).toBe('b');
    expect(stepRecordId(ids, 'b', -1)).toBe('a');
    expect(stepRecordId(ids, 'b', 1)).toBe('c');
    expect(stepRecordId(ids, 'c', 1)).toBeNull();
    expect(stepRecordId(ids, 'missing', 1)).toBeNull();
    expect(stepRecordId([], 'a', 1)).toBeNull();
  });
});
