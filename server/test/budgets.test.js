// Project budget vs actual, and project tags on statement lines.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { budgetVsActual } from '../src/domain/budgets.js';

let db;
let app;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'att-')), statementAi: null });
});
afterAll(async () => {
  await app.close();
  await db.close();
});

describe('budget maths', () => {
  it('compares spend with budget per category', () => {
    const r = budgetVsActual(
      [{ category: 'Refurbishment', amount: 20000 }, { category: 'Legal and professional', amount: 1500 }],
      [{ category: 'Refurbishment', amount: -12000, capital_or_revenue: 'capital' }, { category: 'Refurbishment', amount: -9000 }, { category: 'Utilities', amount: -200 }, { category: 'Refurbishment', amount: 500 }],
      { contingencyPercent: 10 },
    );
    const refurb = r.rows.find((x) => x.category === 'Refurbishment');
    expect(refurb).toMatchObject({ budget: 20000, actual: 20500, remaining: -500, over: true, usedPercent: 103 });
    expect(r.rows.find((x) => x.category === 'Utilities')).toMatchObject({ unbudgeted: true });
    expect(r.totals).toMatchObject({ budget: 21500, actual: 20700, contingency: 2150, overBudget: false, capital: 12000 });
  });
});

describe('budget API', () => {
  it('reports budget vs actual from tagged ledger lines, including posted statements', async () => {
    const e = (await call('POST', '/api/entities', { name: 'Company B Ltd', kind: 'ltd_company' })).body;
    const p = (await call('POST', '/api/properties', { entity_id: e.id, name: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2026-01-01' })).body;
    const proj = (await call('POST', '/api/projects', { entity_id: e.id, property_id: p.id, name: 'Refurb' })).body;
    expect((await call('POST', '/api/project-budget', { project_id: proj.id, category: 'Refurbishment', amount: 15000 })).status).toBe(201);
    expect((await call('POST', '/api/project-budget', { project_id: proj.id, category: 'Refurbishment', amount: -5 })).status).toBe(400);
    await call('POST', '/api/ledger', { property_id: p.id, project_id: proj.id, date: '2026-03-01', amount: -9000, category: 'Refurbishment', capital_or_revenue: 'capital' });

    const st = (await call('POST', '/api/statements', { text: '12 Sample Street, AB1 2CD\n02/03/2026 Builder invoice 7,000.00\nTotal paid to you 0.00' })).body;
    const line = st.lines[0];
    await call('PATCH', `/api/statements/${st.statement.id}/lines/${line.id}`, { project_id: proj.id, category: 'Refurbishment', capital_or_revenue: 'capital' });
    await call('PATCH', `/api/statements/${st.statement.id}`, { stated_payout: -7000 });
    const posted = await call('POST', `/api/statements/${st.statement.id}/post`, {});
    expect(posted.status).toBe(200);

    const b = (await call('GET', `/api/projects/${proj.id}/budget`)).body;
    expect(b.rows[0]).toMatchObject({ category: 'Refurbishment', budget: 15000, actual: 16000, over: true, lines: 2 });
    expect(b.totals.capital).toBe(16000);
  });
});
