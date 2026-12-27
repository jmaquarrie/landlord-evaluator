// Building a list by adding steps one after another, without having to know how the steps point at each other.
import { describe, expect, it } from 'vitest';
import { STEP_TYPES } from '../os/components/recipe/stepCatalogue.jsx';
import { STEP_TYPES as KNOWN } from '../../server/src/domain/recipes/validation.js';
import { validateRecipeLocally } from './recipeCheck.js';
import { detailGroups } from './recipeDetails.js';
import { afterList, listAround, listProblems, placeStep } from './recipeLists.js';
import { firstChoice, peopleChoices, withPerson } from './recipePeople.js';
import { routesForCard } from './recipeRoutes.js';
import { summariseStep } from './recipeSteps.js';
import { describeStepRun } from './stepSummary.js';

const inputs = [{ key: 'people', label: 'Trades', type: 'contacts' }];
const each = { id: 'each', type: 'for_each', name: 'For each person', config: { items: '{{inputs.people}}', start: '' } };
const mail = { id: 'mail', type: 'email.send', name: 'Ask', config: { subject: 'Hello', body: 'Hello there' } };
const note = { id: 'note', type: 'log', name: 'Note', config: { text: 'x' } };
const wait = { id: 'all', type: 'wait.all', name: 'Wait for everyone', config: { for: '', until: 'replied', timeoutDays: 5 } };
const pick = { id: 'pick', type: 'ask.choice', name: 'Who won?', config: { title: 'Who won?', options: '{{steps.all.output.items}}' } };
const add = (steps, step, at = steps.length) => placeStep(steps, at, step);

describe('a list, one step at a time', () => {
  const list = [mail, note].reduce((s, x) => add(s, x), [each]);
  it('puts the steps added after it into the list', () => {
    expect(list.map((s) => [s.id, s.next, s.config.start])).toEqual([['each', '__end__', 'mail'], ['mail', undefined, undefined], ['note', '__end__', undefined]]);
    expect(listProblems(list)).toEqual([]);
    expect(listAround(list, 'note')?.id).toBe('each');
  });
  it('carries on after the list with Wait for everyone, or with one step taken out', () => {
    const waited = add(add(list, wait), pick);
    expect(listProblems(waited)).toEqual([]);
    expect(waited.find((s) => s.id === 'each')).toMatchObject({ next: 'all', config: { waitForAll: false } });
    expect(listAround(waited, 'pick')).toBeNull();
    expect(validateRecipeLocally({ steps: waited }).valid).toBe(true);
    const out = afterList(list, 'note');
    expect(listProblems(out)).toEqual([]);
    expect(listAround(out, 'note')).toBeNull();
    expect(afterList(list, 'mail')).toBeNull();
  });
  it('writes to each person inside it, and to the one you picked after it', () => {
    expect(withPerson(mail, firstChoice(mail, [each], inputs, null, list)).config.to).toBe('{{item.email}}');
    const waited = add(add(add(list, wait), pick), { ...mail, id: 'job' });
    expect(peopleChoices(waited.at(-1), waited.slice(0, -1), inputs, null, waited).find((c) => c.key === 'picked:pick')).toMatchObject({ to: '{{steps.pick.output.choice.email}}' });
    const labels = detailGroups({ step: list[1], earlier: [each], inputs, steps: list }).flatMap((g) => g.options.map((o) => o.label));
    expect(labels).toContain('Their name');
  });
  it('is in the builder, in words, for every step the server knows', () => {
    expect([...new Set(STEP_TYPES.map((s) => s.type))].sort()).toEqual(Object.keys(KNOWN).sort());
    const waited = add(add(list, wait), pick);
    const words = [...waited.map((s) => summariseStep(s, waited, { inputs })), ...waited.flatMap((s) => routesForCard(s, waited).map((r) => r.text)),
      describeStepRun({ status: 'succeeded', output: { which: 'timeout', count: 3, finished: 1, replied: 2 } }, { stepType: 'wait.all' }),
      describeStepRun({ status: 'succeeded', output: { approved: true, label: 'Ann' } }, { stepType: 'ask.choice' })];
    for (const w of words) expect(w).not.toMatch(/\{\{|\bsteps\.|undefined|\[object/);
    expect(words).toContain('Everyone in “Trades”');
    expect(words.at(-2)).toBe('Time ran out. 1 of 3 finished, 2 replied.');
  });
});
