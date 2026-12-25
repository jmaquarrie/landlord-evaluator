import { describe, expect, it } from 'vitest';
import { SETTINGS_GROUPS, settingsSection } from './settingsMenu.js';

describe('the settings menu', () => {
  it('lists each page once', () => {
    const ids = SETTINGS_GROUPS.flatMap((g) => g.items.map((s) => s.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('opens old addresses, and the server page for anything unknown', () => {
    expect(['appearance', 'hermes', 'assistant', 'import', 'automations', 'property-data', undefined, 'nope'].map(settingsSection)).toEqual(['appearance', 'ai', 'ai', 'server', 'autopilot', 'research', 'server', 'server']);
  });
});
