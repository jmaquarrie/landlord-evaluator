import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { createRecipe, emitRecipeEvent, getRun, startRun, tickScheduler } from '../src/domain/recipes/engine.js';
import { previewEnrolment } from '../src/domain/recipes/enrol.js';
import { validateRecipe } from '../src/domain/recipes/validation.js';
import { createRecord, updateRecord } from '../src/domain/records.js';

const NOW = new Date('2026-12-26T09:00:00Z');
const flush = () => new Promise((r) => setTimeout(r, 40));
const runsOf = async (db, recipeId) => (await db.query('SELECT * FROM recipe_runs WHERE recipe_id = $1 ORDER BY started_at', [recipeId])).rows;
async function go(db, at = NOW) {
  for (let i = 0; i < 6; i += 1) await tickScheduler(db, { now: new Date(at.getTime() + i * 61000) });
}

describe('HubSpot-style event enrolment and multi-property updates', () => {
  let db;

  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent-1', 'Nectar Ltd', 'ltd_company')");
    await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status) VALUES ('prop-1', 'ent-1', '12 High St', '12 High St', 'LS1 1AA', 'let')");
  });

  afterAll(async () => {
    await db?.close();
  });

  it('validates enrolment conditions and exclusions in validateRecipe', () => {
    const ok = validateRecipe({
      name: 'Joe rule',
      trigger: {
        kind: 'event',
        event: 'record.updated',
        recordType: 'contact',
        enrolment: {
          match: 'all',
          conditions: [{ field: 'name', op: 'eq', value: 'Joe' }],
          exclusions: [{ field: 'do_not_call', op: 'eq', value: 'true' }],
          reEnrol: false,
        },
      },
      steps: [{ id: 's1', type: 'log', name: 'Note' }],
    });
    expect(ok.errors).toEqual([]);

    const bad = validateRecipe({
      name: 'Bad rule',
      trigger: {
        kind: 'event',
        event: 'record.updated',
        enrolment: { conditions: [{ field: '', op: 'made_up' }] },
      },
      steps: [{ id: 's1', type: 'log', name: 'Note' }],
    });
    expect(bad.errors.some((e) => e.code === 'invalid_enrolment')).toBe(true);
  });

  it('auto-enrols contacts matching name = Joe and excludes matching exclusion rules', async () => {
    const recipe = await createRecipe(db, {
      name: 'Enrol Joe only',
      trigger: {
        kind: 'event',
        event: 'record.created',
        recordType: 'contact',
        enrolment: {
          match: 'all',
          conditions: [{ field: 'name', op: 'eq', value: 'Joe' }],
          exclusionMatch: 'any',
          exclusions: [{ field: 'tags', op: 'contains', value: 'vip' }],
          reEnrol: false,
        },
      },
      steps: [{ id: 's1', type: 'log', config: { text: 'Hi Joe' } }],
    });

    await createRecord(db, 'contacts', { id: 'c-joe', name: 'Joe', kind: 'Lead', tags: [] });
    await createRecord(db, 'contacts', { id: 'c-sam', name: 'Sam', kind: 'Lead', tags: [] });
    await createRecord(db, 'contacts', { id: 'c-joe-vip', name: 'Joe', kind: 'Lead', tags: ['VIP'] });
    await flush();

    const runs = await runsOf(db, recipe.id);
    expect(runs.map((r) => [r.record_type, r.record_id])).toEqual([['contact', 'c-joe']]);

    const preview = await previewEnrolment(db, {
      recordType: 'contact',
      enrolment: recipe.trigger.enrolment,
    });
    expect(preview).toMatchObject({ total: 3, matched: 1, excluded: 1, matched_ids: ['c-joe'] });
  });

  it('fires deal.stage_progressed only when moving forward, not backwards or Dropped', async () => {
    const recipe = await createRecipe(db, {
      name: 'Deal progressed',
      trigger: { kind: 'event', event: 'deal.stage_progressed' },
      steps: [{ id: 's1', type: 'log', config: { text: 'Moved forward' } }],
    });

    await createRecord(db, 'deals', { id: 'deal-1', entity_id: 'ent-1', stage: 'Lead', data: { address: '1 Main St' } });
    await updateRecord(db, 'deals', 'deal-1', { stage: 'Offered' });
    await flush();
    expect((await runsOf(db, recipe.id)).map((r) => r.record_id)).toEqual(['deal-1']);

    // Moving backwards must not enrol
    await updateRecord(db, 'deals', 'deal-1', { stage: 'Viewed' });
    await flush();
    expect(await runsOf(db, recipe.id)).toHaveLength(1);

    // Moving to Dropped must not enrol
    await updateRecord(db, 'deals', 'deal-1', { stage: 'Dropped' });
    await flush();
    expect(await runsOf(db, recipe.id)).toHaveLength(1);
  });

  it('respects reEnrol = false vs true and prevents self-trigger loops', async () => {
    const once = await createRecipe(db, {
      name: 'Once only',
      trigger: {
        kind: 'event',
        event: 'record.updated',
        recordType: 'contact',
        enrolment: { conditions: [{ field: 'notes', op: 'contains', value: 'ping' }], reEnrol: false },
      },
      steps: [{ id: 's1', type: 'log', config: { text: 'Once' } }],
    });
    const repeat = await createRecipe(db, {
      name: 'Can re-enrol',
      trigger: {
        kind: 'event',
        event: 'record.updated',
        recordType: 'contact',
        enrolment: { conditions: [{ field: 'notes', op: 'contains', value: 'ping' }], reEnrol: true, skipIfRunning: true },
      },
      steps: [{ id: 's1', type: 'log', config: { text: 'Repeat' } }],
    });

    const first = await emitRecipeEvent(db, 'record.updated', {
      recordType: 'contact', recordId: 'c-sam', record: { id: 'c-sam', name: 'Sam', notes: 'ping 1' },
    }, { dedupeKey: 'upd:1', now: NOW });
    expect(first.triggered).toBe(2);
    await go(db); // Finish both runs so skipIfRunning permits re-enrolment.

    const second = await emitRecipeEvent(db, 'record.updated', {
      recordType: 'contact', recordId: 'c-sam', record: { id: 'c-sam', name: 'Sam', notes: 'ping 2' },
    }, { dedupeKey: 'upd:2', now: new Date(NOW.getTime() + 600000) });
    expect(second.triggered).toBe(1);
    expect(await runsOf(db, once.id)).toHaveLength(1);
    expect(await runsOf(db, repeat.id)).toHaveLength(2);

    // Self-trigger guard skips the recipe that issued the update.
    const self = await emitRecipeEvent(db, 'record.updated', {
      recordType: 'contact', recordId: 'c-sam', record: { id: 'c-sam', name: 'Sam', notes: 'ping 3' }, sourceRecipeId: repeat.id,
    }, { dedupeKey: 'upd:3', now: new Date(NOW.getTime() + 900000) });
    expect(self.triggered).toBe(0);
  });

  it('updates multiple properties and clears a property in one record.update step', async () => {
    const recipe = await createRecipe(db, {
      name: 'Update contact',
      steps: [{
        id: 'upd',
        type: 'record.update',
        config: {
          updates: [
            { field: 'follow_up_days', value: '14' },
            { field: 'tags', value: 'warm, follow-up' },
            { field: 'core_team', value: 'true' },
            { field: 'notes', clear: true },
          ],
        },
      }],
    });
    const run = await startRun(db, recipe.id, { recordType: 'contact', recordId: 'c-sam', now: NOW });
    await go(db);
    const done = await getRun(db, run.id);
    expect(done.status).toBe('completed');
    const row = (await db.query("SELECT follow_up_days, tags, core_team, notes FROM contacts WHERE id = 'c-sam'")).rows[0];
    expect(row).toEqual({
      follow_up_days: 14,
      tags: ['warm', 'follow-up'],
      core_team: true,
      notes: null,
    });
  });

  it('updates a linked company only through the current association',async()=>{
    const {changeRecord}=await import('../src/domain/recipes/recordSteps.js');
    const company=await createRecord(db,'companies',{name:'Example Company'});
    const c=await createRecord(db,'contacts',{name:'Example',company_id:company.id});
    const run={record_type:'contact',record_id:c.id};
    const cfg={related:'company',updates:[{field:'kind',value:'Agent'},{field:'notes',value:'Discussed'}]};
    await changeRecord(db,{run:{...run,dry_run:true},cfg});
    const read=async()=>(await db.query('SELECT * FROM companies WHERE id=$1',[company.id])).rows[0];
    expect((await read()).kind).not.toBe('Agent');
    await changeRecord(db,{run,cfg});
    expect(await read()).toMatchObject({kind:'Agent',notes:'Discussed'});
    await updateRecord(db,'contacts',c.id,{company_id:null});
    await expect(changeRecord(db,{run,cfg})).rejects.toThrow('no linked');
    await expect(changeRecord(db,{run,cfg:{...cfg,related:'property'}})).rejects.toThrow('linked record');
  });
});
