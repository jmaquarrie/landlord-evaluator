import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { createRecipe, emitRecipeEvent, getRecipe, startRun, updateRecipe } from '../src/domain/recipes/engine.js';
import {
  bulkMoveRecipes,
  checkEnrolmentCap,
  diffRecipeVersions,
  getRecipeMetrics,
  listRecipeVersions,
  restoreRecipeVersion,
  sendWebhookStep,
  unenrolFromRecipe,
} from '../src/domain/recipes/hubspotFeatures.js';
import { changeRecord, createLinkedRecord } from '../src/domain/recipes/recordSteps.js';
import { createRecord } from '../src/domain/records.js';

describe('HubSpot workflow parity features', () => {
  let db;

  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent-h', 'HubSpot Test Ltd', 'ltd_company')");
    await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status) VALUES ('prop-h', 'ent-h', '10 Market St', '10 Market St', 'M1 1AA', 'let')");
    await db.query("INSERT INTO property_ownership (id, property_id, entity_id, owned_from) VALUES ('po-h', 'prop-h', 'ent-h', '2020-01-01')");
    await db.query(
      `INSERT INTO field_definitions (id, record_type, key, label, type, position, archived)
       VALUES ('fd-1', 'contact', 'lead_source', 'Lead source', 'text', 0, false)`,
    );
  });

  afterAll(async () => {
    await db?.close();
  });

  it('tracks version history, computes diffs, and restores older versions as a new version', async () => {
    const r = await createRecipe(db, {
      name: 'Versioned recipe',
      folder: 'Renewals',
      steps: [{ id: 's1', type: 'log', name: 'Log 1', config: { text: 'v1' } }],
    });
    expect(r.folder).toBe('Renewals');
    await updateRecipe(db, r.id, {
      name: 'Versioned recipe v2',
      steps: [
        { id: 's1', type: 'log', name: 'Log 1', config: { text: 'v2' } },
        { id: 's2', type: 'task.add', name: 'Follow up', config: { name: 'Call back' } },
      ],
    });
    const versions = await listRecipeVersions(db, r.id);
    expect(versions.map((v) => v.version)).toEqual([2, 1]);

    const diff = await diffRecipeVersions(db, r.id, 1, 2);
    expect(diff.metaChanges.some((m) => m.field === 'name')).toBe(true);
    expect(diff.added.map((s) => s.id)).toEqual(['s2']);
    expect(diff.modified.map((s) => s.id)).toEqual(['s1']);

    const restored = await restoreRecipeVersion(db, r.id, 1, { updateRecipeFn: updateRecipe });
    expect(restored.version).toBe(3);
    expect(restored.name).toBe('Versioned recipe');
    expect(restored.steps.map((s) => s.id)).toEqual(['s1']);
  });

  it('supports bulk folder moves', async () => {
    const r1 = await createRecipe(db, { name: 'Move A', steps: [{ id: 's1', type: 'log', name: 'Note' }] });
    const moved = await bulkMoveRecipes(db, [r1.id], 'Onboarding');
    expect(moved.moved).toBe(1);
    const loaded = await getRecipe(db, r1.id);
    expect(loaded.folder).toBe('Onboarding');
  });

  it('updates custom properties, appends/removes tags, and applies transforms in record.update', async () => {
    const c = await createRecord(db, 'contacts', {
      name: 'alex smith',
      tags: ['existing'],
      notes: 'initial',
    });
    await changeRecord(db, {
      run: { id: 'run-u1', recipe_id: 'rec-u1', record_type: 'contact', record_id: c.id, dry_run: false, context: { contact: c } },
      cfg: {
        updates: [
          { field: 'custom.lead_source', value: '  rightmove  ', transform: 'trim' },
          { field: 'tags', value: 'hot, vip', mode: 'append' },
          { field: 'notes', sourceField: 'contact.name', transform: 'title' },
        ],
      },
      context: { contact: c },
    });
    const after = (await db.query('SELECT tags, notes, custom FROM contacts WHERE id = $1', [c.id])).rows[0];
    expect(after.custom.lead_source).toBe('rightmove');
    expect(after.tags).toEqual(expect.arrayContaining(['existing', 'hot', 'vip']));
    expect(after.notes).toBe('Alex Smith');

    await changeRecord(db, {
      run: { id: 'run-u2', recipe_id: 'rec-u1', record_type: 'contact', record_id: c.id, dry_run: false, context: { contact: after } },
      cfg: { field: 'tags', value: 'hot', mode: 'remove' },
    });
    const removed = (await db.query('SELECT tags FROM contacts WHERE id = $1', [c.id])).rows[0];
    expect(removed.tags).not.toContain('hot');
    expect(removed.tags).toContain('vip');
  });

  it('creates linked records via record.create', async () => {
    const created = await createLinkedRecord(db, {
      run: { id: 'run-c1', record_type: 'property', record_id: 'prop-h', property_id: 'prop-h', dry_run: false },
      stepRun: { id: 'sr-c1' },
      cfg: { recordType: 'project', name: 'Roof repair project' },
      now: new Date(),
    });
    expect(created.created).toBe(true);
    expect(created.recordType).toBe('project');
    const row = (await db.query('SELECT name, property_id FROM projects WHERE id = $1', [created.recordId])).rows[0];
    expect(row).toEqual({ name: 'Roof repair project', property_id: 'prop-h' });
  });

  it('rejects private/non-HTTPS webhook URLs and simulates dry-run webhooks', async () => {
    await expect(sendWebhookStep({
      run: { id: 'r-w', recipe_id: 'rec-w', dry_run: false },
      cfg: { url: 'http://127.0.0.1:8080/hook' },
    })).rejects.toThrow(/public https/i);

    const sim = await sendWebhookStep({
      run: { id: 'r-w', recipe_id: 'rec-w', record_type: 'contact', record_id: 'c1', dry_run: true },
      cfg: { url: 'https://example.com/webhook', method: 'POST', secretEnv: 'TEST_SECRET' },
      env: { TEST_SECRET: 'supersecret' },
    });
    expect(sim).toMatchObject({ sent: true, simulated: true, signed: true, status: 200 });
  });

  it('auto-unenrols active runs when goal is met, enforces maxEnrolments cap, and reports metrics', async () => {
    const recipe = await createRecipe(db, {
      name: 'Goal recipe',
      trigger: {
        kind: 'event',
        event: 'record.updated',
        recordType: 'contact',
        enrolment: { match: 'all', conditions: [{ field: 'kind', op: 'eq', value: 'Estate agent' }], maxEnrolments: 1 },
        goal: { enabled: true, match: 'all', conditions: [{ field: 'tags', op: 'contains', value: 'converted' }] },
      },
      steps: [{ id: 'w1', type: 'wait.duration', name: 'Wait', config: { days: 7 } }],
    });
    const contact = await createRecord(db, 'contacts', { name: 'Sarah', kind: 'Estate agent', tags: [] });
    const run = await startRun(db, recipe.id, { recordType: 'contact', recordId: contact.id, dryRun: false });
    expect(run.status).toBe('running');

    const capCheck = await checkEnrolmentCap(db, recipe, 'contact', contact.id);
    expect(capCheck.allowed).toBe(false);

    // Fire record.updated meeting the goal.
    await emitRecipeEvent(db, 'record.updated', {
      recordType: 'contact',
      recordId: contact.id,
      record: { ...contact, tags: ['converted'] },
      before: contact,
    });
    const updatedRun = (await db.query('SELECT status, goal_met_at FROM recipe_runs WHERE id = $1', [run.id])).rows[0];
    expect(updatedRun.status).toBe('cancelled');
    expect(updatedRun.goal_met_at).toBeTruthy();

    const metrics = await getRecipeMetrics(db, recipe.id);
    expect(metrics.total).toBe(1);
    expect(metrics.goalMet).toBe(1);
    expect(metrics.goalRatePct).toBe(100);

    // Manual unenrol returns 0 since already cancelled.
    const un = await unenrolFromRecipe(db, recipe.id, { runId: run.id });
    expect(un.unenrolled).toBe(0);
  });
});
