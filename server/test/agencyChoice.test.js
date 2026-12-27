// A letting agent is a company: anyone saved there stands for it (F-600).
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { connectMemory, migrate } from '../src/db.js';
import { agentContact } from '../src/domain/agencies.js';

let db; let app; let house; let sam; let jo; let office;
const call = async (method, url, payload) => {
  const res = await app.inject({ method, url, payload });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const made = async (url, payload) => {
  const r = await call('POST', url, payload);
  expect([url, r.status]).toEqual([url, 201]);
  return r.body;
};
const agentsAt = async (companyId) => (await db.query("SELECT * FROM contacts WHERE company_id = $1 AND kind = 'Letting agent'", [companyId])).rows;

beforeAll(async () => {
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: await mkdtemp(path.join(tmpdir(), 'agency-')), statementAi: null, agent: { notify: null, askAi: null, env: {} } });
  const owner = await made('/api/entities', { name: 'Example Homes Ltd', kind: 'ltd_company' });
  const lets = await made('/api/companies', { name: 'Example Lets', kind: 'Letting agent' });
  office = await made('/api/companies', { name: 'Another Lettings', kind: 'Letting agent', email: 'office@another.example', phone: '01000 000000' });
  sam = await made('/api/contacts', { name: 'Sam Sample', kind: 'Letting agent', company_id: lets.id, company: lets.name, email: 'sam@lets.example', phone: '07700 900001' });
  jo = await made('/api/contacts', { name: 'Jo Example', kind: 'Letting agent', company_id: lets.id, company: lets.name, email: 'jo@lets.example', phone: '07700 900002' });
  house = await made('/api/properties', { name: '12 Sample Street', address: '12 Sample Street', entity_id: owner.id, status: 'let', letting_agent_id: sam.id });
});
afterAll(async () => { await app.close(); await db.close(); });

it('gives a company with nobody saved at it one contact for its office, once', async () => {
  const set = async () => (await call('PATCH', `/api/properties/${house.id}`, { letting_agent_id: `company:${office.id}` })).body.letting_agent_id;
  const first = await set();
  expect(await set()).toBe(first);
  const saved = await agentsAt(office.id);
  expect(saved).toHaveLength(1);
  expect(saved[0]).toMatchObject({ id: first, name: 'Another Lettings', email: 'office@another.example', phone: '01000 000000' });
  expect((await db.query("SELECT 1 FROM audit_log WHERE record_type = 'contacts' AND record_id = $1 AND action = 'create'", [first])).rows).toHaveLength(1);
  const let_ = await made('/api/tenancies', { property_id: house.id, rent: 800, start_on: '2026-01-01', status: 'current', agent_contact_id: `company:${office.id}` });
  expect(let_.agent_contact_id).toBe(first);
  await db.query('DELETE FROM tenancies');
  await call('PATCH', `/api/properties/${house.id}`, { letting_agent_id: sam.id });
});

it('refuses a company that has gone, and a new contact from someone without Contacts', async () => {
  expect((await call('PATCH', `/api/properties/${house.id}`, { letting_agent_id: 'company:gone' })).status).toBe(400);
  const empty = await made('/api/companies', { name: 'Third Lettings', kind: 'Letting agent' });
  await expect(agentContact(db, `company:${empty.id}`, { actor: 'x', areas: new Set(['properties']) })).rejects.toThrow('You need access to Contacts');
  expect(await agentsAt(empty.id)).toEqual([]);
});

it('matches an email, a call and a statement from anyone at the company', async () => {
  const s = (await call('GET', '/api/config/settings')).body.email || {};
  await call('PUT', '/api/config/settings/email', { value: { ...s, ownAddresses: ['me@home.example'], domains: [{ domain: 'lets.example', type: 'Letting agent' }] } });
  const mail = await call('POST', '/api/email/n8n-ingest', { message_id: 'm1', mailbox: 'me@home.example', from: 'Jo <jo@lets.example>', to: ['me@home.example'], subject: 'Hello', text: 'Just checking in.', date: new Date().toISOString() });
  expect(mail.body).toMatchObject({ contact_id: jo.id, property_id: house.id });
  const rang = await made('/api/calls/log-manual', { contact_id: jo.id, direction: 'inbound', summary: 'Rang about the boiler', status: 'completed', durationSec: 60 });
  const listed = (await call('GET', '/api/calls')).body;
  const mine = (Array.isArray(listed) ? listed : listed.calls || listed.items).find((c) => c.id === (rang.id || rang.call?.id));
  expect(JSON.stringify(mine)).toContain(house.id);
  await made('/api/tenancies', { property_id: house.id, rent: 800, start_on: '2026-01-01', status: 'current', rent_frequency: 'monthly' });
  for (const id of ['s1', 's2']) {
    await db.query("INSERT INTO statements (id, agent_contact_id, period_start, period_end, received_on, status) VALUES ($1, $2, '2026-11-01', '2026-11-30', '2026-12-01', 'draft')", [id, id === 's1' ? jo.id : sam.id]);
    await db.query("INSERT INTO statement_lines (id, statement_id, position, property_id, category, description, amount) VALUES ($1, $1, 0, NULL, 'Other', 'Sundry', -1)", [id]);
  }
  const { statement } = (await call('GET', '/api/statements/s1')).body;
  expect(statement.problems.map((p) => p.code)).toContain('duplicate');
  expect(JSON.stringify(statement.problems)).toContain('12 Sample Street'); // its rent is missing
  expect((await call('GET', '/api/statements')).body[0].agent_name).toBe('Example Lets');
});
