import { saveMessageApproval } from '../src/domain/sendGate.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { createApproval } from '../src/domain/approvals.js';
import { getAutopilotSettings, processDueUndoApprovals, runAutopilotJob, saveAutopilotSettings } from '../src/domain/autopilot.js';
import { maybeAutoFileCapture } from '../src/domain/captures.js';
import { maybeAutoPostStatement } from '../src/domain/statements.js';

describe('Autopilot, Autonomy Tiers, Auto-Filing & Auto-Posting', () => {
  let db, app, dir;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'nectar-auto-'));
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: dir, apiToken: 'tok-auto', runAutopilot: false });
    await db.query("INSERT INTO entities (id, name, kind) VALUES ('ent-1', 'Test Ltd', 'ltd_company')");
    await db.query("INSERT INTO properties (id, entity_id, name, address, postcode, status) VALUES ('prop-1', 'ent-1', '12 Test Street', '12 Test Street', 'LS1 1AA', 'let')");
    await db.query("INSERT INTO property_ownership (id, property_id, entity_id, owned_from) VALUES ('own-1', 'prop-1', 'ent-1', '2025-01-01')");
  });

  afterAll(async () => {
    await app?.close();
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('validates and persists autopilot settings via domain and API', async () => {
    const saved = await saveAutopilotSettings(db, {
      undoWindowMinutes: 15,
      autoFileCertificates: true,
      autoPostCleanStatements: true,
      maintenanceAutoApproveUnderGbp: 200,
    });
    expect(saved.undoWindowMinutes).toBe(15);
    // What goes without asking is only chosen in Message approval.
    await expect(saveAutopilotSettings(db, { tiers: { routineChasers: 'auto' } })).rejects.toThrow('Message approval');
    expect(saved.autoFileCertificates).toBe(true);

    const res = await app.inject({
      method: 'GET',
      url: '/api/autopilot',
      headers: { authorization: 'Bearer tok-auto' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings.undoWindowMinutes).toBe(15);

    const bad = await app.inject({
      method: 'PUT',
      url: '/api/autopilot',
      headers: { authorization: 'Bearer tok-auto' },
      payload: { undoWindowMinutes: 5 },
    });
    expect(bad.statusCode).toBe(403); // an automation key can't change it at all
  });

  it('handles undo-window approvals and honours kill switch', async () => {
    await saveMessageApproval(db, { ways: { auto_chasers: 'undo' } }, { actor: 'owner' });
    const a = await createApproval(db, {
      kind: 'email',
      title: 'Routine cert chase',
      summary: 'Chasing gas safety certificate',
      payload: { to: 'agent@example.com', subject: 'Gas cert', body: 'Please send' },
    }, { way: 'auto_chasers' });
    expect(a.autonomy_tier).toBe('undo');
    expect(a.auto_approve_at).toBeTruthy();

    // Force timer into the past
    await db.query("UPDATE approvals SET auto_approve_at = now() - interval '1 minute' WHERE id = $1", [a.id]);

    // Kill switch blocks auto-approval
    await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('recipe_kill_switch', CURRENT_DATE, $1) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify({ enabled: true })]);
    const blocked = await processDueUndoApprovals(db);
    expect(blocked.skipped).toBe('kill_switch');

    // Disable kill switch -> approves cleanly
    await db.query("UPDATE settings SET value = $1 WHERE key = 'recipe_kill_switch'", [JSON.stringify({ enabled: false })]);
    const done = await processDueUndoApprovals(db);
    expect(done.approved).toBe(1);
    const updated = (await db.query('SELECT status, decided_by FROM approvals WHERE id = $1', [a.id])).rows[0];
    expect(updated.status).toBe('approved');
    expect(updated.decided_by).toBe('autopilot');
  });

  it('auto-approves routineChasers when tier is auto', async () => {
    await saveMessageApproval(db, { ways: { auto_chasers: 'send' } }, { actor: 'owner' });
    const a = await createApproval(db, {
      kind: 'email',
      title: 'Auto routine chase',
      summary: 'Auto mode',
      payload: { to: 'agent@example.com', subject: 'Chase', body: 'Hi' },
    }, { way: 'auto_chasers' });
    expect(a.status).toBe('approved');
    expect(a.decided_by).toBe('autopilot');
  });

  it('enforces spend cap on repairSmallQuotes', async () => {
    await saveAutopilotSettings(db, { maintenanceAutoApproveUnderGbp: 200 });
    await saveMessageApproval(db, { ways: { auto_quotes: 'undo' } }, { actor: 'owner' });
    const under = await createApproval(db, {
      kind: 'email', title: 'Accept £150 repair', payload: {},
    }, { way: 'auto_quotes', quoteAmount: 150 });
    const over = await createApproval(db, {
      kind: 'email', title: 'Accept £350 repair', payload: {},
    }, { way: 'auto_quotes', quoteAmount: 350 });
    expect(under.autonomy_tier).toBe('undo');
    expect(over.autonomy_tier).toBe('ask');
    expect(over.auto_approve_at).toBeNull();
  });

  it('auto-files a clean future certificate scan from email', async () => {
    await db.query("INSERT INTO settings (key, effective_from, value) VALUES ('compliance_rules', CURRENT_DATE, $1) ON CONFLICT (key, effective_from) DO UPDATE SET value = EXCLUDED.value", [
      JSON.stringify([{ key: 'gas_safety', label: 'Gas Safety', intervalMonths: 12 }]),
    ]);
    await db.query(
      "INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags) VALUES ('att-gs', 'email', 'em-gs', 'cp12.pdf', 'application/pdf', 100, 'local', 'k/cp12.pdf', '{scan}')",
    );
    await db.query(
      "INSERT INTO captures (id, source, status, attachment_ids, reading) VALUES ('cap-gs', 'email', 'review', '{att-gs}', $1)",
      [JSON.stringify({ kind: 'certificate', property_id: 'prop-1', rule_key: 'gas_safety', fields: { issued_on: '2026-12-01', expires_on: '2027-12-01' } })],
    );
    const out = await maybeAutoFileCapture(db, 'cap-gs');
    expect(out.autoFiled).toBe(true);
    const cap = (await db.query('SELECT status FROM captures WHERE id = $1', ['cap-gs'])).rows[0];
    expect(cap.status).toBe('filed');
  });

  it('auto-posts a clean statement with zero errors or warnings', async () => {
    await db.query(
      "INSERT INTO statements (id, received_on, stated_payout, status, raw_text) VALUES ('st-clean', '2026-12-20', 1000, 'draft', 'Rent 1000')",
    );
    await db.query(
      "INSERT INTO statement_lines (id, statement_id, position, property_id, date, description, category, amount) VALUES ('sl-1', 'st-clean', 0, 'prop-1', '2026-12-20', 'December Rent', 'Rent', 1000)",
    );
    const res = await maybeAutoPostStatement(db, 'st-clean');
    expect(res.autoPosted).toBe(true);
    const st = (await db.query('SELECT status FROM statements WHERE id = $1', ['st-clean'])).rows[0];
    expect(st.status).toBe('posted');
  });

  it('runs daily_events autopilot job and records run status', async () => {
    const r = await runAutopilotJob(db, 'daily_events');
    expect(r).toHaveProperty('checkedCerts');
    const runs = (await app.inject({ method: 'GET', url: '/api/autopilot', headers: { authorization: 'Bearer tok-auto' } })).json().runs;
    expect(runs.daily_events.last_ok).toBe(true);
    expect(await getAutopilotSettings(db)).toBeTruthy();
  });

  it('holds a queued repair for review if the property ceiling falls',async()=>{
    await db.query("INSERT INTO projects(id,name,property_id,entity_id) VALUES ('repair-check','Repair','prop-1','ent-1')");
    await saveAutopilotSettings(db,{maintenanceAutoApproveUnderGbp:200});
    await saveMessageApproval(db,{ways:{auto_quotes:'undo'}},{actor:'owner'});
    const a=await createApproval(db,{kind:'email',title:'Check quote',summary:'Sample',
      payload:{maintenance:{step:'accept',projectId:'repair-check',total:125}}},{way:'auto_quotes',quoteAmount:125});
    expect(a.autonomy_tier).toBe('undo');
    await db.query("UPDATE approvals SET auto_approve_at=now()-interval '1 minute' WHERE id=$1",[a.id]);
    await db.query(`UPDATE settings SET value='{"property:prop-1":{"authority":100}}' WHERE key='property_operations'`);
    await processDueUndoApprovals(db);
    expect((await db.query('SELECT status,auto_approve_at FROM approvals WHERE id=$1',[a.id])).rows[0]).toEqual({status:'pending',auto_approve_at:null});
  });

  it('checks partial rent per tenancy and enrols once per period',async()=>{
    await db.query(`INSERT INTO tenancies(id,property_id,status,start_on,rent,rent_due_day) VALUES ('partial','prop-1','current','2026-05-01',850,1)`);
    await db.query(`INSERT INTO ledger_lines(id,entity_id,property_id,date,amount,category,source,external_ref,description)
      VALUES ('sample-partial','ent-1','prop-1','2026-05-02',650,'Rent','freeagent','sample-partial','Sample')`);
    await db.query(`INSERT INTO recipes(id,name,enabled,trigger,steps) VALUES ('short','Short',true,'{"kind":"event","event":"rent.shortfall"}','[{"id":"note","type":"log","name":"Log"}]')`);
    for(const day of ['04','09','10']){
      await runAutopilotJob(db,'daily_events',{now:new Date('2026-05-'+day+'T08:00:00Z')});
      expect((await db.query("SELECT id FROM recipe_runs WHERE recipe_id='short'")).rows.length).toBe(day==='04'?0:1);
    }
  });
});
