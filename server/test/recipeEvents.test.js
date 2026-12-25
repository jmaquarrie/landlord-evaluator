import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { emitRecipeEvent, matchesEventFilter } from '../src/domain/recipes/engine.js';
import { validateRecipe } from '../src/domain/recipes/validation.js';

describe('Event-driven recipe triggers', () => {
  let db;

  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent-1', 'Test Ltd', 'ltd_company')");
    await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status) VALUES ('prop-1', 'ent-1', '10 Oak Road', '10 Oak Road', 'M1 1AA', 'let')");
  });

  afterAll(async () => {
    await db?.close();
  });

  it('validates event trigger names', () => {
    const ok = validateRecipe({
      name: 'Valid event recipe',
      trigger: { kind: 'event', event: 'email.received' },
      steps: [{ id: 's1', type: 'log', name: 'Log' }],
    });
    expect(ok.errors.filter((e) => e.code === 'invalid_event_trigger')).toEqual([]);

    const bad = validateRecipe({
      name: 'Bad event recipe',
      trigger: { kind: 'event', event: 'not.real' },
      steps: [{ id: 's1', type: 'log', name: 'Log' }],
    });
    expect(bad.errors.some((e) => e.code === 'invalid_event_trigger')).toBe(true);
  });

  it('filters event payloads accurately', () => {
    expect(matchesEventFilter({ propertyId: 'prop-1', urgentOnly: true }, { propertyId: 'prop-1', urgent: true })).toBe(true);
    expect(matchesEventFilter({ propertyId: 'prop-1' }, { propertyId: 'prop-2' })).toBe(false);
    expect(matchesEventFilter({ stage: 'offer_accepted' }, { stage: 'viewed' })).toBe(false);
    expect(matchesEventFilter({ minAmount: 250 }, { amount: 100 })).toBe(false);
    expect(matchesEventFilter({ minAmount: 250 }, { amount: 400 })).toBe(true);
  });

  it('starts matching enabled non-example recipes and deduplicates events', async () => {
    await db.query(
      `INSERT INTO recipes (id, slug, name, version, enabled, is_example, trigger, steps)
       VALUES
         ('rec-live', 'rec-live', 'Live event', 1, true, false, $1, $2),
         ('rec-ex', 'rec-ex', 'Example event', 1, true, true, $1, $2),
         ('rec-off', 'rec-off', 'Disabled event', 1, false, false, $1, $2)`,
      [
        JSON.stringify({ kind: 'event', event: 'maintenance.created', filter: { propertyId: 'prop-1' } }),
        JSON.stringify([{ id: 's1', type: 'log', name: 'Record event' }]),
      ],
    );

    const first = await emitRecipeEvent(db, 'maintenance.created', { recordId: 'proj-1', propertyId: 'prop-1', title: 'Leak' });
    expect(first.triggered).toBe(1);

    // Same event & recordId must dedupe
    const second = await emitRecipeEvent(db, 'maintenance.created', { recordId: 'proj-1', propertyId: 'prop-1', title: 'Leak' });
    expect(second.triggered).toBe(0);

    // Kill switch pauses all event triggers
    await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('recipe_kill_switch', CURRENT_DATE, $1) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ enabled: true })]);
    const blocked = await emitRecipeEvent(db, 'maintenance.created', { recordId: 'proj-2', propertyId: 'prop-1', title: 'Roof' });
    expect(blocked.skipped).toBe('kill_switch');
  });
});
