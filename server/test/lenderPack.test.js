// Lender pack: the checklist, what is missing, and the download.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { pickFiles } from '../src/domain/lenderPack.js';
import { packCsv, packPdf } from '../src/domain/lenderPdf.js';
import { crc32, zip } from '../src/domain/zip.js';
import { TOOLS } from '../src/domain/assistant.js';
import { dueItems } from '../src/domain/attention.js';

let db; let app; let dir; let co; let other; let person; let house; let flat; let loan; let gas;
const inDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const call = async (method, url, payload, token = 'tok') => {
  const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: /json/.test(r.headers['content-type']) ? r.json() : r.rawPayload, headers: r.headers };
};
const made = async (url, body) => { const r = await call('POST', url, body); expect([url, r.status, r.body.error]).toEqual([url, 201, undefined]); return r.body; };
const attach = async (to, filename, tags = '') => {
  const payload = `--b\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: text/plain\r\n\r\nSample ${filename}\r\n--b--\r\n`;
  const r = await app.inject({ method: 'POST', url: `/api/attachments/${to}?tags=${tags}`, payload, headers: { authorization: 'Bearer tok', 'content-type': 'multipart/form-data; boundary=b' } });
  expect(r.statusCode).toBe(201);
  return r.json()[0];
};
const checklist = async (q = '') => (await call('GET', `/api/lender-pack?entity_id=${co.id}${q}`)).body;
const find = (p, item, who) => p.documents.find((d) => d.item === item && (!who || d.who === who));

/** Reads a stored zip through its directory, as an unzip program would. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  const out = {};
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < buf.readUInt16LE(end + 10); i++) {
    const [crc, size, , nameLength, start] = [buf.readUInt32LE(at + 16), buf.readUInt32LE(at + 24), 0, buf.readUInt16LE(at + 28), buf.readUInt32LE(at + 42)];
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const data = buf.subarray(start + 30 + buf.readUInt16LE(start + 26), start + 30 + buf.readUInt16LE(start + 26) + size);
    expect([name, crc32(data)]).toEqual([name, crc]);
    out[name] = data;
    at += 46 + nameLength;
  }
  return out;
}

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  dir = await mkdtemp(path.join(tmpdir(), 'att-'));
  app = await buildApp({ db, apiToken: 'tok', attachmentsDir: dir, statementAi: null, agent: { notify: null, env: {} } });
  person = await made('/api/people', { name: 'Person A' });
  co = await made('/api/entities', { name: 'Sample Lettings Ltd', kind: 'ltd_company' });
  other = await made('/api/entities', { name: 'Person A alone', kind: 'sole' });
  await made('/api/entity-shares', { entity_id: co.id, person_id: person.id, share: 0.5, kind: 'shareholding', effective_from: '2020-01-01' });
  house = await made('/api/properties', { entity_id: co.id, name: '12 Sample Street', address: '12 Sample Street', postcode: 'AB1 2CD', acquired_on: '2024-01-01', purchase_price: 100000 });
  flat = await made('/api/properties', { entity_id: co.id, name: '7 Example Road' });
  loan = await made('/api/loans', { entity_id: co.id, property_id: house.id, lender: 'Sample Bank', balance: 80000, rate: 5, term_end: '2045-01-01', fixed_until: inDays(60) });
  await made('/api/tenancies', { property_id: house.id, rent: 300, start_on: '2025-01-01', status: 'current', tenants: ['Tenant A'] });
  gas = await made('/api/compliance', { property_id: house.id, rule_key: 'gas_safety', last_done: inDays(-400), next_due: inDays(-35) });
  await made('/api/compliance', { property_id: house.id, rule_key: 'eicr', status: 'not_needed' });
}, 60000);
afterAll(async () => { await app.close(); await db.close(); });

describe('finding the documents', () => {
  const item = { key: 'tenancy', place: 'tenancy', words: ['tenancy agreement', 'ast'], count: 1 };
  const f = (id, filename, tags = []) => ({ id, filename, tags });
  it('takes the owner\'s choice first, then the name, then the newest on the record', () => {
    expect(pickFiles(item, [f(1, 'scan.pdf'), f(2, 'AST_2025.pdf')], [])).toMatchObject([{ id: 2, how: 'name' }]);
    expect(pickFiles(item, [f(1, 'scan.pdf'), f(3, 'older.pdf')], [])).toMatchObject([{ id: 1, how: 'record' }]);
    expect(pickFiles(item, [f(2, 'ast.pdf')], [f(4, 'x.pdf', ['pack:tenancy'])])).toMatchObject([{ id: 4, how: 'chosen' }]);
  });
  it('matches whole words, and never guesses from files filed loosely', () => {
    expect(pickFiles(item, [], [f(1, 'past-repairs.pdf'), f(2, 'photo.jpg')])).toEqual([]);
  });
  it('does not take a company\'s accounts for its bank statements', () => {
    expect(pickFiles({ key: 'company-bank', place: 'company', words: ['bank statement'], count: 3 }, [f(1, 'Accounts 2025.pdf')], [])).toEqual([]);
  });
  it('leaves out a file the owner chose for something else', () => {
    expect(pickFiles(item, [f(1, 'ast.pdf', ['pack:id'])], [])).toEqual([]);
  });
});

describe('the checklist', () => {
  it('lists what is missing, in the documents and in the figures', async () => {
    const p = await checklist();
    expect(find(p, 'accounts')).toMatchObject({ who: 'Sample Lettings Ltd', need: 2, missing: 2 });
    expect(find(p, 'id')).toMatchObject({ who: 'Person A', missing: 1 });
    expect(find(p, 'gas', '12 Sample Street').problem).toMatch(/^Ran out /);
    expect(find(p, 'eicr', '12 Sample Street')).toBeUndefined(); // marked as not needed
    expect(find(p, 'eicr', '7 Example Road')).toBeTruthy();
    expect(find(p, 'mortgage')).toMatchObject({ who: '12 Sample Street', note: 'Sample Bank' });
    const said = (who) => p.gaps.filter((g) => g.who === who).map((g) => g.text);
    expect(said('Sample Lettings Ltd')).toEqual(expect.arrayContaining(['Shares add up to 50%, not 100%.', 'Cash is not recorded, so it is left out of net assets.', 'No company number.']));
    expect(said('12 Sample Street')).toEqual(expect.arrayContaining(['The value is what you paid. Add a valuation.', 'No insurance recorded.', 'Rent covers 82% of the interest at 5.5%. Your lender test is 125%.']));
    expect(said('7 Example Road')).toEqual(expect.arrayContaining(['No value. Add a valuation.', 'No postcode.', 'No rent from a current tenancy.']));
    expect(p.gaps.map((g) => g.must)).toEqual([...p.gaps.map((g) => g.must)].sort((a, b) => b - a));
  });

  it('keeps every property in the schedule when the documents are for one', async () => {
    const p = await checklist(`&property_id=${house.id}`);
    expect(p.figures.entities[0].schedule).toHaveLength(2);
    expect(p.documents.some((d) => d.who === '7 Example Road')).toBe(false);
    expect(p.property.fix).toMatchObject({ lender: 'Sample Bank', until: inDays(60) });
  });

  it('never mixes owners, and asks a personal owner for no company papers', async () => {
    expect((await call('GET', `/api/lender-pack?entity_id=${other.id}&property_id=${house.id}`)).status).toBe(404);
    const p = (await call('GET', `/api/lender-pack?entity_id=${other.id}`)).body;
    expect(p.documents.filter((d) => d.item === 'accounts')).toEqual([]);
    expect(p.figures.entities.map((e) => e.name)).toEqual(['Person A alone']);
  });

  it('uses another saved file when asked, and undoes it', async () => {
    const file = await attach(`property/${house.id}`, 'scan-004.txt');
    const at = async () => find(await checklist(), 'mortgage');
    const x = await at();
    expect(x.files).toEqual([]);
    expect(x.others.map((f) => f.id)).toEqual([file.id]);
    const body = { entity_id: co.id, key: x.key, file_id: file.id };
    expect((await call('POST', '/api/lender-pack/files', body)).status).toBe(200);
    expect((await at()).files).toMatchObject([{ id: file.id, how: 'chosen' }]);
    expect((await call('POST', '/api/lender-pack/files', { ...body, remove: true })).status).toBe(200);
    expect((await at()).files).toEqual([]);
    expect((await call('POST', '/api/lender-pack/files', { ...body, file_id: 'nope' })).status).toBe(404);
    expect((await db.query("SELECT count(*)::int AS n FROM audit_log WHERE record_type = 'attachment' AND record_id = $1", [file.id])).rows[0].n).toBe(2);
  });

  it('is for the owner only, and checks what it is given', async () => {
    const url = `/api/lender-pack?entity_id=${co.id}`;
    expect((await call('GET', url, undefined, 'someone')).status).toBe(401);
    expect((await call('GET', '/api/lender-pack')).status).toBe(400);
    expect((await call('GET', `${url}&at=2026-02-31`)).status).toBe(400);
    expect((await call('GET', '/api/lender-pack?entity_id=nope')).status).toBe(404);
  });
});

describe('the download', () => {
  it('holds the schedule, the ticked documents in folders, and the gap list', async () => {
    const statement = await attach(`loan/${loan.id}`, 'Mortgage statement 2026.txt');
    const certificate = await attach(`compliance/${gas.id}`, 'CP12.txt');
    await attach(`entity/${co.id}`, 'Accounts 2025.txt');
    const r = await call('POST', '/api/lender-pack/download', { entity_id: co.id, files: [statement.id, certificate.id] });
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/Lender pack - Sample Lettings Ltd - \d{4}-\d\d-\d\d\.zip/);
    const files = unzip(r.body);
    expect(Object.keys(files)).toEqual(['Portfolio schedule.pdf', 'Portfolio schedule.csv', 'Documents/12 Sample Street/Mortgage statement - Mortgage statement 2026.txt',
      'Documents/12 Sample Street/Gas safety certificate - CP12.txt', 'FOR YOU ONLY - still to sort.txt']);
    expect(files['Documents/12 Sample Street/Gas safety certificate - CP12.txt'].toString()).toBe('Sample CP12.txt');
    const gaps = files['FOR YOU ONLY - still to sort.txt'].toString();
    expect(gaps).toMatch(/Company accounts: 0 of 2/); // found, but not ticked
    expect(gaps).toMatch(/12 Sample Street: Gas safety certificate: ran out/);
    expect(gaps).not.toMatch(/Mortgage statement/);
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(files['Portfolio schedule.pdf'])), { mergePages: true });
    expect(text).toMatch(/Sample Lettings Ltd/);
    expect(text).toMatch(/Cash\s+Not recorded/);
    expect(text).toMatch(/£80,000/);
    const { rows } = await db.query("SELECT after FROM audit_log WHERE action = 'download' AND record_id = $1", [co.id]);
    expect(rows[0].after.files).toHaveLength(2);
  });

  it('stops rather than leave out a ticked file it cannot read', async () => {
    const id = find(await checklist(), 'mortgage').files[0].id;
    const row = (await db.query('SELECT storage_key FROM attachments WHERE id = $1', [id])).rows[0];
    await rm(path.join(dir, row.storage_key));
    const r = await call('POST', '/api/lender-pack/download', { entity_id: co.id, files: [id] });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatch(/Could not read Mortgage statement 2026\.txt/);
  });

  it('refuses a file that is not on this owner\'s list', async () => {
    const theirs = await attach(`entity/${other.id}`, 'Accounts 2025.txt');
    expect((await call('POST', '/api/lender-pack/download', { entity_id: co.id, files: [theirs.id] })).status).toBe(400);
  });
});

describe('the schedule', () => {
  it('spreads a long portfolio over pages and survives any name', async () => {
    const p = await checklist();
    const e = p.figures.entities[0];
    const row = { ...e.schedule[0], address: 'A very long address, '.repeat(6), name: 'Łódź House 東京' };
    const pdf = await packPdf({ ...p.figures, entities: [{ ...e, schedule: Array.from({ length: 40 }, () => row) }] });
    const doc = await getDocumentProxy(new Uint8Array(pdf));
    expect(doc.numPages).toBeGreaterThan(3);
    expect((await extractText(doc, { mergePages: true })).text.match(/Fixed until/g).length).toBeGreaterThan(3); // headings repeat
  });
  it('counts a property once when it has two loans, and keeps formulas out', async () => {
    const e = (await checklist()).figures.entities[0];
    const two = { ...e.schedule.find((s) => s.loans.length), name: '=1+1' };
    two.loans = [two.loans[0], two.loans[0]];
    const lines = packCsv({ entities: [{ ...e, schedule: [two] }] }).trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines.filter((l) => l.includes('100000'))).toHaveLength(1);
    expect(lines[1]).toContain(`"'=1+1"`);
  });
  it('makes a zip with a known checksum', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
    expect(unzip(zip([{ name: 'é.txt', data: 'x' }]))['é.txt'].toString()).toBe('x');
  });
});

it('Ask gets the same list, with a link, from the property alone', async () => {
  const { result } = await TOOLS.lender_pack.run(db, { property_id: house.id });
  expect(result).toMatchObject({ for: 'Sample Lettings Ltd', property: '12 Sample Street', page: `#/lender-pack?entity=${co.id}&property=${house.id}` });
  expect(result.still_to_find).toEqual(expect.arrayContaining(['Person A: Photo ID: missing']));
  await expect(TOOLS.lender_pack.run(db, {})).rejects.toThrow(/which owner or property/);
});

it('a fixed rate that is ending leads here, except for members, who can only open the loan', async () => {
  const items = async (access) => (await dueItems(db, access ? { access } : {})).find((i) => i.key === `renewal_loan:${loan.id}`);
  expect(await items()).toMatchObject({ href: `#/lender-pack?entity=${co.id}&property=${house.id}`, open: 'Prepare to refinance' });
  expect(await items({ isOwner: false, read: new Set([co.id]), write: new Set() })).toMatchObject({ href: `#/property/${house.id}/loans`, open: 'Open loan' });
});

it('keeps a confirmed vacancy on the schedule without asking for rent', async () => {
  await made('/api/tenancies', { property_id: flat.id, rent: 650, start_on: '2023-01-01', ended_on: '2024-01-01', status: 'ended', tenants: ['Former tenant'] });
  const pack = await checklist();
  expect(pack.gaps.filter(g => g.who === flat.name).map(g => g.text)).not.toContain('No rent from a current tenancy.');
  expect(pack.figures.entities[0].schedule).toHaveLength(2);
});
