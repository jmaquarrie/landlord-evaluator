import { describe, expect, it } from 'vitest';
import { SETTINGS_GROUPS, settingsGroups, settingsSection } from './settingsMenu.js';

describe('the settings menu', () => {
  it('lists each page once', () => {
    const ids = SETTINGS_GROUPS.flatMap((g) => g.items.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(25);
    expect(SETTINGS_GROUPS).toHaveLength(6);
  });
  it('opens old addresses, and the server page for anything unknown', () => {
    expect(['appearance', 'hermes', 'assistant', 'import', 'automations', 'property-data', 'workshop', 'n8n', undefined, 'nope'].map((id) => settingsSection(id))).toEqual(['appearance', 'ai', 'ai', 'server', 'autopilot', 'deals', 'agents', 'workflows', 'account', 'account']);
  });
  it('opens the page a rule moved to from its old address (decision 215)', () => {
    expect(['rules', 'research', 'freeagent'].map((id) => settingsSection(id))).toEqual(['portfolio', 'deals', 'finance']);
  });
  it('shows anyone but an owner only the pages about them', () => {
    expect(settingsGroups(false).flatMap((g) => g.items.map((s) => s.id))).toEqual(['account', 'appearance', 'notifications']);
    expect(['appearance', 'users', 'ai', undefined].map((id) => settingsSection(id, false))).toEqual(['appearance', 'account', 'account', 'account']);
  });
});
