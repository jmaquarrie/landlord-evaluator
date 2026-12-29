import { saveEdits, writeState } from '../src/domain/state.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { emitRecipeEvent, matchesEventFilter, tickScheduler } from '../src/domain/recipes/engine.js';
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

  it('rolls back a failed schedule claim and enqueues one run per minute', async () => {
    await db.query(`INSERT INTO recipes (id,slug,name,version,enabled,is_example,trigger,steps)
      VALUES ('timer','timer','Timer',1,true,false,$1,$2)`, [
      JSON.stringify({kind:'schedule',cron:'* * * * *'}),
      JSON.stringify([{id:'log',type:'log',name:'Log'}]),
    ]);
    const now = new Date('2026-12-01T08:00:00Z');
    const tick = (adapter) => tickScheduler(adapter, { now, maxSteps: 0, providers: { dryRun: true } });
    const broken = { ...db, transaction: (fn) => db.transaction(async (tx) => {
      await fn(tx);
      throw new Error('Simulated rollback');
    }) };
    await expect(tick(broken)).rejects.toThrow('Simulated rollback');
    await Promise.all([tick(db), tick(db)]);
    expect((await db.query("SELECT id FROM recipe_runs WHERE recipe_id='timer'")).rows).toHaveLength(1);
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

  it('fires on each board transition, including re-entry, but not a replay, rollback or import', async () => {
    await db.query("INSERT INTO deals (id,stage,data) VALUES ('sample','Lead','{}')");
    await db.query(`INSERT INTO recipes (id,slug,name,version,enabled,is_example,trigger,steps)
      VALUES ('board','board','Board',1,true,false,$1,$2)`, [
      JSON.stringify({kind:'event',event:'deal.stage_changed',filter:{stage:'Viewed'}}),
      JSON.stringify([{id:'log',type:'log',name:'Log'}]),
    ]);
    await db.query(`INSERT INTO recipes (id,name,enabled,steps) VALUES ('attached','Attached',true,'[{"id":"go","type":"log","name":"Log"}]')`);
    await db.query(`INSERT INTO settings (key,value) VALUES ('deal_stage_meta','{"Viewed":{"recipeIds":["attached","board"]}}') ON CONFLICT (key,effective_from) DO UPDATE SET value=excluded.value`);
    const count = async () => (await db.query("SELECT id FROM recipe_runs WHERE recipe_id='board'")).rows.length;
    const move = (before,after) => saveEdits(db,{values:{},deals:[{id:'sample',edits:[{key:'stage',before,after}]}]},'owner');
    const write = (tx,mode) => writeState(tx,{deals:[{id:'sample',stage:'Viewed'}]},{mode});
    await expect(db.transaction(async tx=>{await write(tx,'replace'); throw Error('abort');})).rejects.toThrow('abort');
    expect(await count()).toBe(0);
    await move('Lead','Viewed');
    await move('Lead','Viewed');
    expect(await count()).toBe(1);
    expect((await db.query("SELECT record_id FROM recipe_runs WHERE recipe_id='attached'")).rows).toEqual([{record_id:'sample'}]);
    await move('Viewed','Lead');
    await move('Lead','Viewed');
    expect(await count()).toBe(2);
    await move('Viewed','Lead');
    await db.transaction(tx=>write(tx,'merge'));
    expect(await count()).toBe(2);
  });

  it('runs the Lead attachment once for a new deal and skips imported backups', async () => {
    await db.query(`INSERT INTO recipes(id,name,enabled,steps) VALUES ('first-stage','Lead check',true,'[{"id":"log","type":"log","name":"Review"}]')`);
    await db.query(`INSERT INTO settings(key,value) VALUES ('deal_stage_meta','{"Lead":{"recipeIds":["first-stage"]}}') ON CONFLICT(key,effective_from) DO UPDATE SET value=excluded.value`);
    const create = (id,mode)=>db.transaction(tx=>writeState(tx,{deals:[{id,stage:'Lead'}]},{mode}));
    await create('new-lead','replace');
    await create('new-lead','replace');
    await create('backup','merge');
    expect((await db.query("SELECT record_id FROM recipe_runs WHERE recipe_id='first-stage'")).rows).toEqual([{record_id:'new-lead'}]);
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
