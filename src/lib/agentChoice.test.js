import { expect, it } from 'vitest';
import { agentChoice } from './agentChoice.js';

it('uses specific assignments before inherited and general defaults', () => {
  const settings = {
    agent_defaults: { chat: 'main', recipes: 'flows', recipes_builder: 'builder', recipe_email: 'writer' },
    email: { agent: 'mail' },
  };
  expect(agentChoice(settings, 'recipe_email')).toBe('writer');
  delete settings.agent_defaults.recipe_email;
  expect(agentChoice(settings, 'recipe_email')).toBe('builder');
  expect(agentChoice(settings, 'call_next')).toBe('flows');
  expect(agentChoice(settings, 'email_sync')).toBe('mail');
  expect(agentChoice(settings, 'finance')).toBe('main');
  expect(agentChoice({ hermes_chat: { agent: 'default' } }, 'finance')).toBe('default');
  expect(agentChoice({}, 'finance')).toBeNull();
});

import { maestroRole } from './agentChoice.js';
it('routes clear requests but keeps multi-purpose questions with Maestro', () => {
  expect(maestroRole('Create a recipe for my tenant')).toBe('recipes_builder');
  expect(maestroRole('What is my net yield?')).toBe('finance');
  expect(maestroRole('Draft an email about net yield')).toBeNull();
  expect(maestroRole('What is happening today?')).toBeNull();
});
