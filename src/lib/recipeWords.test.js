// The builder shows everyday words, but what is saved must stay exactly what the engine reads.
import { describe, expect, it } from 'vitest';
import { EXAMPLE_RECIPES } from '../../server/src/domain/recipes/seeds.js';
import { WORKFLOWS } from '../../server/src/domain/recipes/marketplace.js';
import { validateRecipe } from '../../server/src/domain/recipes/validation.js';
import { resolveNextStepId } from '../../server/src/domain/recipes/engine.js';
import { describeDetail, detailGroups, plainCheck, plainDetails } from './recipeDetails.js';
import { chosenPerson, firstChoice, peopleChoices, peopleText, withPerson } from './recipePeople.js';
import { END, routeOf, routeOptions, routesForCard, withRoute } from './recipeRoutes.js';
import { ruleAction, ruleWords, summariseStep } from './recipeSteps.js';
import { summariseTrigger } from './recipeStartText.js';
import { deadline, readTimetable, timetableText, waitLength, withDeadline, withWaitLength, writeTimetable } from './recipeTiming.js';

const find = { id: 'find', type: 'research.find', name: 'Find roofers', config: { trade: 'roofer' } };
const mail = { id: 'mail', type: 'email.send', name: 'Ask for quotes', config: {} };
const wait = { id: 'wait', type: 'wait.event', name: 'Wait for quotes', config: { kind: 'email.reply', timeout: '2d' } };
const all = [...EXAMPLE_RECIPES, ...WORKFLOWS];
const code = /\{\{|\}\}|\bsteps\.|\binputs\.|\bitem\.|\.output|==|&&|\|\||undefined|\[object/;

describe('details', () => {
  it('names a detail the way a person would', () => {
    const recipe = { steps: [mail, wait], inputs: [{ key: 'job', label: 'What needs fixing?' }, { key: 'who', label: 'Tenant', type: 'contact' }] };
    expect(['contact.email', 'item.name', 'inputs.job', 'inputs.who.phone', 'steps.wait.output.reply.body', 'owner.name', 'deal.agentEmail', 'record_address', 'custom_max_rent'].map((p) => describeDetail(p, recipe))).toEqual([
      'Contact’s email', 'Their name', 'What needs fixing?', 'Tenant: phone number', 'Wait for quotes: their reply', 'My name', 'Deal’s agent’s email', 'Address', 'Max rent']);
    expect(plainDetails('Hi {{ contact.name }}, about {{inputs.job}}', recipe)).toBe('Hi Contact’s name, about What needs fixing?');
    expect(plainDetails('{{record.name}}', recipe, '12 Sample Street')).toBe('12 Sample Street');
  });
  it('offers only what a step can use', () => {
    const labels = (o) => detailGroups(o).flatMap((g) => g.options.map((x) => x.label));
    expect(labels({ step: { type: 'email.send', config: { forEach: '{{steps.find.output.items}}' } }, earlier: [find] })).toContain('Their name');
    expect(labels({ step: { type: 'notify', config: {} }, recordType: 'contact' })).not.toContain('Their name');
    expect(labels({ step: mail, earlier: [wait] })).toContain('Wait for quotes: their reply');
  });
  it('reads exact checks as sentences', () => {
    const recipe = { steps: [wait], inputs: [] };
    expect(plainCheck("steps.wait.output.which == 'timeout'", recipe)).toBe('“Wait for quotes” ran out of time');
    expect(plainCheck('steps.result.output.count > 0', recipe)).toBe('“Result: how many were found” is more than 0');
    expect(plainCheck('record.property_id', recipe)).toBe('there is the record’s property');
  });
});

describe('who gets it', () => {
  const list = '{{steps.find.output.items}}';
  it('sets the address and the list together', () => {
    const choices = peopleChoices(mail, [find, wait], [{ key: 'people', type: 'contacts', label: 'Trades' }], 'contact');
    expect(choices.map((c) => c.label)).toEqual(['The contact this is for', 'Everyone found by “Find roofers”', 'Everyone who hasn’t replied (Wait for quotes)', 'Me', 'Everyone in “Trades”']);
    const step = withPerson(mail, choices[1]);
    expect(step.config).toEqual({ to: '{{item.email}}', forEach: list });
    expect(chosenPerson(step, choices, [find])).toBe('found:find');
    expect(withPerson(step, choices[0]).config).toEqual({ to: '{{contact.email}}' });
    expect(withPerson({ type: 'call.place', config: {} }, peopleChoices({ type: 'call.place' }, [find])[0]).config).toEqual({ to: '{{item.phone}}', contactName: '{{item.name}}', forEach: list });
  });
  it('starts with whoever was just found', () => {
    expect(firstChoice(mail, [find], [], 'contact').key).toBe('found:find');
    expect(firstChoice(mail, [], [], 'deal').to).toBe('{{deal.agentEmail}}');
  });
  it('keeps an address set by hand', () => {
    const typed = { ...mail, config: { to: 'sam@example.com' } };
    expect(chosenPerson(typed, peopleChoices(typed, [], [], 'contact'))).toBe('other');
    expect(peopleText(typed, [typed])).toBe('sam@example.com');
  });
});

describe('what happens next', () => {
  const steps = [mail, wait, { id: 'last', type: 'notify', name: 'Tell me' }];
  it('says what the engine will do when nothing is chosen', () => {
    for (const next of [undefined, null, 'last', {}, { onSuccess: 'last' }, { onSuccess: null }, { onTimeout: 'last' }, { onFailure: 'last' }, { onTimeout: null, onFailure: 'last' }]) {
      const step = { ...wait, ...(next === undefined ? {} : { next }) };
      for (const outcome of ['onSuccess', 'onTimeout', 'onFailure', 'onExpired']) {
        const shown = routeOf(step, outcome);
        expect(shown === END ? null : shown || 'last', `${JSON.stringify(next)} ${outcome}`).toBe(resolveNextStepId(step, outcome, steps));
      }
    }
  });
  it('changes one way out and leaves the other', () => {
    const step = withRoute({ ...wait, next: 'last' }, 'onTimeout', 'mail');
    expect(step.next).toEqual({ onSuccess: 'last', onTimeout: 'mail' });
    expect(withRoute(step, 'onTimeout', END).next).toEqual({ onSuccess: 'last', onTimeout: null });
    expect(withRoute(mail, 'onSuccess', END).next).toBe(END);
    expect(withRoute({ ...mail, next: 'wait' }, 'onSuccess', '').next).toBeUndefined();
    expect(routeOptions(wait, steps, { carryOn: false }).map((o) => o.label)).toEqual(['Stop here', 'Go to “Ask for quotes”', 'Carry on to “Tell me”']);
  });
});

describe('times', () => {
  it('reads and writes waits', () => {
    expect(waitLength({ days: 2, hours: 5 })).toEqual({ amount: 2, unit: 'days' });
    expect(withWaitLength({ days: 2, note: 'x' }, { amount: 3, unit: 'hours' })).toEqual({ note: 'x', hours: 3 });
    expect([{ timeout: '48h' }, { timeout: '1w' }, { timeoutDays: 3 }].map(deadline)).toEqual([{ amount: 48, unit: 'hours' }, { amount: 7, unit: 'days' }, { amount: 3, unit: 'days' }]);
    expect(withDeadline({ timeoutDays: 3, kind: 'email.reply' }, { amount: 5, unit: 'days' })).toEqual({ kind: 'email.reply', timeout: '5d' });
  });
  it('writes timetables the scheduler understands', () => {
    for (const cron of ['0 9 * * *', '30 8 * * 1,2,3,4,5', '0 9 1 * *', '15 17 * * 7']) expect(writeTimetable(readTimetable(cron))).toBe(cron);
    expect(readTimetable('*/5 * * * *').often).toBe('other');
    expect(['0 9 * * *', '30 8 * * 1,2,3,4,5', '0 9 1 * *', '0 9 * * 1,4'].map(timetableText)).toEqual(['every day at 09:00', 'every weekday at 08:30', 'on the 1st of each month at 09:00', 'every Monday and Thursday at 09:00']);
  });
});

describe('every example recipe', () => {
  it('reads without any code in it', () => {
    expect(all.length).toBeGreaterThan(70);
    const shown = all.flatMap((r) => {
      const words = { steps: r.steps, inputs: r.inputs || [], recordType: r.target || r.attached_record_type };
      return [summariseTrigger(r.trigger), ...r.steps.flatMap((s) => [summariseStep(s, r.steps, words), ...routesForCard(s, r.steps, { check: (x) => ruleWords(x, words), action: ruleAction }).map((x) => x.text)])];
    });
    expect(shown.filter((t) => !t || code.test(t))).toEqual([]);
  });
  it('is still valid, and choosing who gets it again changes nothing', () => {
    for (const r of all) {
      r.steps.forEach((s, i) => {
        const earlier = r.steps.slice(0, i);
        const choices = peopleChoices(s, earlier, r.inputs || [], r.target);
        const key = choices.length ? chosenPerson(s, choices, earlier) : 'other';
        if (key === 'other') return;
        const again = withPerson(s, choices.find((c) => c.key === key)).config;
        const tidy = (v) => String(v || '').trim();
        expect([again.to, tidy(again.forEach)], `${r.name}: ${s.id}`).toEqual([tidy(s.config.to) || again.to, tidy(s.config.forEach || s.forEach) || tidy(again.forEach)]);
      });
      expect(validateRecipe(r).errors, r.name).toEqual([]);
    }
  });
});
