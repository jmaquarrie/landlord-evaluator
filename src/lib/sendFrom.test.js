import { describe, expect, it } from 'vitest';
import { sendFromChoices } from './sendFrom.js';
import { readActions, sequenceRecipe } from './sequence.js';

const accounts = [{ address: 'one@example.test', label: '' }, { address: 'two@example.test', label: 'Work' }];

describe('send from', () => {
  it('offers the real accounts and understands older recipes', () => {
    expect(sendFromChoices(accounts, undefined)).toMatchObject({ selected: '', options: [{ label: 'Default · one@example.test' }, { value: 'one@example.test' }, { label: 'Work · two@example.test' }] });
    expect(sendFromChoices(accounts, 'work').selected).toBe('two@example.test');
    expect(sendFromChoices(accounts, 'personal').selected).toBe('');
    expect(sendFromChoices(accounts, 'gone@example.test').options.at(-1).label).toBe('gone@example.test (not in Settings)');
  });

  it('is kept when a simple recipe is saved and reopened', () => {
    const recipe = sequenceRecipe('Ask', [{ type: 'email.send', subject: 'Hi', body: 'Hello', account: 'two@example.test' }]);
    expect(recipe.steps.at(-1).config.account).toBe('two@example.test');
    expect(readActions(recipe)[0].account).toBe('two@example.test');
  });
});
