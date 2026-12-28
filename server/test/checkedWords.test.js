import { expect, it } from 'vitest';
import { checkedWords } from '../src/domain/checkedWords.js';

it('uses the AI’s words only when every figure was given to it', () => {
  const facts = { profit: '£1,200', viewings: 2 };
  expect(checkedWords('Profit is £1,200 after 2 viewings.', facts, 170)).toBe('Profit is £1,200 after 2 viewings.');
  for (const bad of ['Profit is £1,300.', 'word '.repeat(60), '', null, { words: 'x' }]) expect(checkedWords(bad, facts, 170)).toBeNull();
});
