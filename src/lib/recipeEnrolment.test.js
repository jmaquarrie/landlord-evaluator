import { describe, expect, it } from 'vitest';
import {
  ENROL_FIELDS,
  evaluateEnrolment,
  getFieldValue,
  isStageProgression,
  matchesCondition,
  summariseEnrolment,
  validateEnrolment,
} from './recipeEnrolment.js';

describe('recipeEnrolment helpers', () => {
  it('detects forward deal stage progression and ignores backwards or Dropped moves', () => {
    expect(isStageProgression('Lead', 'Viewed')).toBe(true);
    expect(isStageProgression('Viewed', 'Accepted')).toBe(true);
    expect(isStageProgression('Offered', 'Viewed')).toBe(false);
    expect(isStageProgression('Offered', 'Offered')).toBe(false);
    expect(isStageProgression('Offered', 'Dropped')).toBe(false);
    expect(isStageProgression('Lead', 'Custom Stage', ['Lead', 'Custom Stage', 'Refinanced', 'Dropped'])).toBe(true);
  });

  it('safely reads dot paths and blocks prototype keys', () => {
    expect(getFieldValue({ data: { postcode: 'LS1 1AA' } }, 'data.postcode')).toBe('LS1 1AA');
    expect(getFieldValue({}, '__proto__.polluted')).toBeUndefined();
    expect(getFieldValue({}, 'constructor.prototype')).toBeUndefined();
  });

  it('evaluates HubSpot-style condition operators across text, numbers, arrays, booleans, and diffs', () => {
    expect(matchesCondition({ field: 'name', op: 'eq', value: 'joe' }, { record: { name: 'Joe' } })).toBe(true);
    expect(matchesCondition({ field: 'name', op: 'neq', value: 'Sam' }, { record: { name: 'Joe' } })).toBe(true);
    expect(matchesCondition({ field: 'notes', op: 'contains', value: 'urgent' }, { record: { notes: 'Very urgent call' } })).toBe(true);
    expect(matchesCondition({ field: 'tags', op: 'in', value: 'vip, landlord' }, { record: { tags: ['Landlord', 'North'] } })).toBe(true);
    expect(matchesCondition({ field: 'tags', op: 'not_in', value: 'blocked, spam' }, { record: { tags: ['vip'] } })).toBe(true);
    expect(matchesCondition({ field: 'do_not_call', op: 'eq', value: 'true' }, { record: { do_not_call: true } })).toBe(true);
    expect(matchesCondition({ field: 'rent', op: 'gte', value: '900' }, { record: { rent: 950 } })).toBe(true);
    expect(matchesCondition({ field: 'phone', op: 'is_unknown' }, { record: { phone: '' } })).toBe(true);
    expect(matchesCondition({ field: 'phone', op: 'is_known' }, { record: { phone: '07700900111' } })).toBe(true);
    expect(matchesCondition({ field: 'stage', op: 'changed_to', value: 'Accepted' }, { before: { stage: 'Offered' }, record: { stage: 'Accepted' } })).toBe(true);
    expect(matchesCondition({ field: 'stage', op: 'changed_from', value: 'Lead' }, { before: { stage: 'Lead' }, record: { stage: 'Viewed' } })).toBe(true);
    expect(matchesCondition({ field: 'stage', op: 'progressed' }, { before: { stage: 'Lead' }, record: { stage: 'Offered' } })).toBe(true);
    expect(matchesCondition({ field: 'stage', op: 'progressed' }, { before: { stage: 'Offered' }, record: { stage: 'Lead' } })).toBe(false);
  });

  it('applies inclusion AND/OR rules and exclusion overrides', () => {
    const enrolment = {
      match: 'all',
      conditions: [{ field: 'name', op: 'eq', value: 'Joe' }],
      exclusionMatch: 'any',
      exclusions: [
        { field: 'do_not_call', op: 'eq', value: 'true' },
        { field: 'tags', op: 'contains', value: 'vip' },
      ],
    };
    expect(evaluateEnrolment(enrolment, { record: { name: 'Joe', do_not_call: false, tags: [] } })).toMatchObject({ matched: true, excluded: false });
    expect(evaluateEnrolment(enrolment, { record: { name: 'Sam', do_not_call: false, tags: [] } })).toMatchObject({ matched: false, excluded: false });
    expect(evaluateEnrolment(enrolment, { record: { name: 'Joe', do_not_call: true, tags: [] } })).toMatchObject({ matched: false, excluded: true });
    expect(evaluateEnrolment(enrolment, { record: { name: 'Joe', do_not_call: false, tags: ['VIP'] } })).toMatchObject({ matched: false, excluded: true });
  });

  it('validates and summarises enrolment rules cleanly', () => {
    expect(validateEnrolment({ conditions: [{ field: 'name', op: 'eq', value: 'Joe' }] })).toEqual([]);
    expect(validateEnrolment({ conditions: [{ field: '', op: 'bogus' }] })).toHaveLength(2);
    expect(summariseEnrolment({
      match: 'all',
      conditions: [{ field: 'name', op: 'eq', value: 'Joe' }],
      exclusions: [{ field: 'do_not_call', op: 'eq', value: 'true' }],
    })).toBe('if name equals “Joe” · excluding 1 rule');
    expect(ENROL_FIELDS.contact.some((f) => f.key === 'name')).toBe(true);
    expect(ENROL_FIELDS.deal.some((f) => f.key === 'stage' && f.ordered)).toBe(true);
  });
});
