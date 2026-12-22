import { describe, expect, it } from 'vitest';
import { promptProblem } from './ConfirmDialog.jsx';

describe('asking for a value', () => {
  it('needs an answer unless blank is allowed', () => {
    expect(promptProblem({ type: 'text' }, '')).toBe('Enter a value first.');
    expect(promptProblem({ type: 'date' }, '')).toBe('Enter a date first.');
    expect(promptProblem({ type: 'date', optional: true }, '')).toBeNull();
  });
  it('refuses a part date and passes a whole one', () => {
    expect(promptProblem({ type: 'date' }, '2026-12')).toBe('Enter a full date.');
    expect(promptProblem({ type: 'date' }, '2026-12-22')).toBeNull();
  });
  it("shows the caller's own reason", () => {
    const validate = (v) => v === 'Lead' && 'There is already a stage with that name.';
    expect(promptProblem({ type: 'text', validate }, 'Lead')).toBe('There is already a stage with that name.');
    expect(promptProblem({ type: 'text', validate }, 'Survey')).toBeNull();
  });
});
