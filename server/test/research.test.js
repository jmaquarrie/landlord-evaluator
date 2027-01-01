import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { connectMemory, connectPostgres, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { followingRun, researchWorker } from '../src/domain/research.js';
import { addressKey, listingKey, listingFrom, portalDistance, portalStart, website } from '../src/domain/researchRules.js';
import { today } from '../src/domain/ids.js';

let db, app, token, answer, worker;
const calls = [];
const env = { HERMES_URL: 'https://hermes.test/v1', HERMES_KEY: 'test-key' };
const request = async (method, url, payload, code = 200) => {
  const r = await app.inject({ method, url, payload, headers: token ? { authorization: 'Bearer ' + token } : {} });
  expect(r.statusCode, method + ' ' + url + ' ' + r.body.slice(0, 260)).toBe(code);
  return r.json();
};
const config = {
  name: 'Small houses',
  postcode: 'AA1 1AA',
  websites: ['homes.test'],
  agent: 'env::scout',
  intervalMinutes: 60,
  resultsPerSite: 15,
  rules: {
    distance: { max: 2 },
    askingPrice: { max: 120000 },
    propertyType: { values: ['Terraced', 'caravan'] },
    beds: { min: 2, max: 3 },
    baths: { min: 1 },
    daysOnMarket: { max: 45 },
    epc: { values: ['A', 'B', 'C'], allowMissing: true },
  },
};
const example = {
  address: '12 Sample Street',
  url: 'https://www.homes.test/listings/123?utm_source=test#gallery',
  postcode: 'AA1 2AA',
  quote: '3 bedroom end of terrace house. £108,000. Recently listed.',
  askingPrice: 108000,
  beds: 3,
  baths: 1,
  propertyType: 'end of terrace',
  listedOn: today(),
  epc: null,
};
const results = (listings) => ({ status: 'checked', listings });
const model = async (url, options) => {
  const u = new URL(url);
  if (u.hostname === 'api.postcodes.io') {
    const key = u.pathname.split('/').at(-1);
    const lat = { AA11AA: 53, AA12AA: 53.01, AA13AA: 54, BB11BB: 53.018, AA15AA: 53.008 }[key];
    if (key === 'AA14AA') return new Response(null, { status: 503 });
    return lat
      ? Response.json({ result: { longitude: -2, latitude: lat, country: 'England' } })
      : new Response(null, { status: 404 });
  }
  if (u.pathname === '/v1/capabilities') return new Response(null, { status: 404 });
  expect(url).toBe(env.HERMES_URL + '/chat/completions');
  expect(options.headers.authorization).toBe('Bearer test-key');
  const body = JSON.parse(options.body);
  calls.push({ body, headers: options.headers });
  const data = await answer(JSON.parse(body.messages[1].content));
  return Response.json({
    choices: [{ message: { content: JSON.stringify(data) } }],
    usage: { prompt_tokens: 550, completion_tokens: 225 },
  });
};
const save = (changes = {}, opts = {}, code = 201) =>
  request('POST', '/api/research/searches', { config: { ...config, ...changes }, ...opts }, code);
const patch = (job, change, code) =>
  request('PATCH', '/api/research/searches/' + job.id, { version: job.version, ...change }, code);
const start = (job, code = 202) => request('POST', '/api/research/searches/' + job.id + '/run', {}, code);
const overview = () => request('GET', '/api/research');
const current = async (job) => (await overview()).jobs.find((j) => j.id === job.id);
const run = async (job) => {
  const result = await start(job);
  let last;
  await vi.waitFor(
    async () => {
      last = (await current(job)).runs.find((r) => r.id === result.id);
      expect(last?.status).not.toBe('running');
    },
    { timeout: 6000, interval: 30 },
  );
  return last;
};
const inbox = (job, status = 'new') => request('GET', '/api/research/inbox?status=' + status + '&search=' + job.id);
const review = (item, status, code) =>
  request('PATCH', '/api/research/inbox/' + item.id, { status, updated_at: item.updated_at }, code);
const deals = async () => (await request('GET', '/api/state')).deals;

beforeAll(async () => {
  db = process.env.TEST_DATABASE_URL ? await connectPostgres(process.env.TEST_DATABASE_URL) : await connectMemory();
  await migrate(db);
  app = await buildApp({
    db,
    attachmentsDir: await mkdtemp(path.join(tmpdir(), 'research-')),
    fetchImpl: model,
    freeagent: null,
    agent: { askAi: null, notify: null, env },
  });
  worker = researchWorker(db, { fetchImpl: model, env });
  token = (
    await request(
      'POST',
      '/api/auth/setup',
      { email: 'owner@example.test', name: 'Investor', password: randomUUID() },
      201,
    )
  ).token;
  await request('PUT', '/api/config/settings/hermes_chat', { value: { agent: 'env::big' } });
});
afterAll(async () => {
  await worker.close();
  await app.close();
  await db.close();
});

describe('source boundaries and search configuration', () => {
  it('validates sites, ranges and agents before saving', async () => {
    for (const x of [
      'https://localhost',
      'http://homes.test',
      'https://127.0.0.1/',
      'https://[::1]/',
      'file:///site',
      'javascript:alert(1)',
      'https://name:password@homes.test',
      'https://homes.test/?token=secret',
      'https://box.local',
    ])
      expect(website(x)).toBeNull();
    for (const bad of [
      { postcode: 'AA1' },
      { agent: 'fake::test' },
      { intervalMinutes: 0 },
      { websites: ['javascript:alert(1)'] },
      { rules: { distance: { max: 0 } } },
      { rules: { ...config.rules, beds: { min: 3, max: 2 } } },
      { rules: { ...config.rules, epc: { values: ['X'] } } },
    ])
      await save(bad, {}, 400);
    expect(await overview()).toMatchObject({ jobs: [], schedulerEnabled: false });
  });
  it('distinguishes missing values from ambiguous, invalid or unavailable evidence', () => {
    const read = (change) => listingFrom({ ...example, ...change }, 'homes.test', today());
    expect(read({ askingPrice: '£110,000.00', epc: 'EPC rating: D' })).toMatchObject({ askingPrice: 110000, epc: 'D' });
    expect(read({ askingPrice: 'POA', epc: 'not listed' })).toMatchObject({ askingPrice: null, epc: null });
    for (const change of [
      { askingPrice: '£180k+' },
      { beds: -1 },
      { baths: '1 or 2' },
      { epc: 'D/E' },
      { status: 'withdrawn' },
      { listedOn: '2030-02-31' },
      { status: 'sold' },
    ])
      expect(read(change)).toBeNull();
    const distance = (distanceText) => portalDistance({ distanceText, distanceFrom: 'aa11aa' }, config.postcode);
    expect(distance('0.6 miles from AA1 1AA').distance).toBe(0.6);
    for (const x of [
      '1 mi from BB1 1BB',
      '0.2 miles from a station',
      '-5 mi from AA1 1AA',
      '3 km from AA1 1AA',
      '5 miles',
    ])
      expect(distance(x)).toBeNull();
  });
  it('checks listing links, evidence and identity even for similar homes', () => {
    const listing = listingFrom(example, 'homes.test', today());
    expect(listing.url).toBe('https://www.homes.test/listings/123');
    for (const overrides of [
      { url: 'https://homes.test.invalid/123' },
      { url: 'https://homes.test' },
      { url: 'https://other.test/123' },
      { quote: ' ' },
      { status: 'Sold STC' },
      { forSale: false },
    ])
      expect(listingFrom({ ...example, ...overrides }, 'homes.test', today())).toBeNull();
    expect(addressKey({ ...listing, address: 'Sample Street' })).toBeNull();
    expect(addressKey({ ...listing, address: 'Flat 1, 12 Sample Street' })).not.toBe(
      addressKey({ ...listing, address: 'Flat 2, 12 Sample Street' }),
    );
    expect(listingKey('https://www.rightmove.co.uk/properties/12345678?ref=test')).toBe('rightmove:12345678');
    expect(listingKey('https://homes.test/home?id=1')).not.toBe(listingKey('https://homes.test/home?id=2'));
    expect(portalDistance({ distanceText: '2 miles', distanceFrom: 'BB1 1BB' }, config.postcode)).toBeNull();
  });
});

describe('Hermes research and review', () => {
  it('uses the selected agent, rejects known mismatches and separates website errors from empty results', async () => {
    const j = await save({ websites: ['homes.test', 'agent.test', 'blocked.test'] });
    expect(j.enabled).toBe(false);
    expect(j.next_run_at).toBeNull();
    const alternatives = [
      { postcode: 'AA1 3AA', distanceText: '0.2 miles', distanceFrom: config.postcode },
      { epc: 'E' },
      { baths: null },
      { beds: 1 },
      { askingPrice: 120001 },
      { postcode: 'AA1 4AA' },
      { postcode: null },
      { propertyType: 'semi-detached' },
      { url: 'https://homes.test.example/x' },
    ];
    const listings = [
      example,
      ...alternatives.map((change, i) => ({ ...example, url: 'https://homes.test/listing/' + i, ...change })),
    ];
    answer = ({ website }) =>
      website.includes('blocked')
        ? { status: 'unavailable', reason: 'Web access blocked' }
        : results(website.includes('homes') ? listings : []);
    const r = await run(j);
    expect(r.status).toBe('partial');
    expect(r.report.sites[0]).toMatchObject({
      added: 1,
      checked: 10,
      filtered: 7,
      invalid: 1,
      unlocated: 1,
      reasons: { epc: 1, 'missing:baths': 1, 'missing:distance': 1, distance: 1 },
    });
    expect(r.report.sites[1]).toMatchObject({ checked: 0, added: 0 });
    expect(r.report.sites[2].error).toContain('blocked');
    expect(calls).toHaveLength(3);
    expect(calls[0].body.model).toBe('scout');
    expect(calls[0].headers['Idempotency-Key']).toBe(r.id + '-0');
    const prompt = JSON.parse(calls[0].body.messages[1].content);
    expect(prompt).toMatchObject({ website: 'https://homes.test/', postcode: 'AA1 1AA', radiusMiles: 2 });
    expect(JSON.stringify(prompt)).not.toContain('test-key');
    expect(await deals()).toHaveLength(0);
    const [item] = (await inbox(j)).items;
    expect(item.listing.distance).toBeCloseTo(0.691, 3);
    expect(item.matches[j.id].ignored).toEqual(['epc']);
    expect(item.matches[j.id].rules.askingPrice.max).toBe(120000);
    expect(await request('GET', '/api/research?summary=true')).toMatchObject({
      newCount: 1,
      attention: 1,
      scheduled: 0,
    });
    const hit = await request('GET', '/api/investor/search?q=aa12aa');
    expect(hit[0]).toMatchObject({ kind: 'inbox', path: '/deal-inbox/' + item.id });
    expect((await request('GET', '/api/research/inbox?item=' + item.id)).items[0].id).toBe(item.id);
    expect((await request('GET', '/api/ai/budget')).byJob[0]).toMatchObject({
      job: 'deal-research',
      calls: 3,
      model: 'scout',
    });
  });

  it('deduplicates across searches and converts only on an owner click without guessing unknowns', async () => {
    const job = await save({ postcode: 'BB1 1BB', name: 'Second postcode', agent: 'env::light' });
    answer = () => results([{ ...example, askingPrice: 101000 }]);
    const r = await run(job);
    expect(r.report.sites[0]).toMatchObject({ added: 0, repeated: 1 });
    const [candidate] = (await inbox(job)).items;
    expect(Object.values(candidate.matches)).toHaveLength(2);
    expect(candidate.price_history[0]).toMatchObject({ was: 108000, price: 101000 });
    expect(calls.at(-1).body.model).toBe('light');
    await review(candidate, 'shortlisted');
    expect((await inbox(job)).items).toHaveLength(0);
    await review(candidate, 'converted', 409);
    const [item] = (await inbox(job, 'shortlisted')).items;
    const [a, b] = await Promise.all([review(item, 'converted'), review(item, 'converted')]);
    expect(a.deal_id).toBe(b.deal_id);
    const rows = await deals();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: a.deal_id,
      askingPrice: 101000,
      baths: 1,
      propertyType: 'terraced',
      stage: 'Lead',
      epc: null,
      rent: null,
      listedOn: today(),
      research: { id: item.id },
      listingUrl: item.listing.url,
    });
    const brief = await request('GET', '/api/investor');
    expect(brief.deals.find((d) => d.id === a.deal_id)).toMatchObject({
      needsAppraisal: true,
      score: null,
      monthly: null,
      maxOffer: null,
      brr: null,
      inputs: { purchasePrice: 101000, rent: null, arv: null, refurbCost: null, monthsToRefi: 24 },
    });
    const digest = await request('GET', '/api/digest?all=true');
    expect(digest.items.find((i) => i.id === a.deal_id)).toMatchObject({
      mode: 'incomplete',
      score: null,
      passes: false,
    });
    await request('POST', '/api/which-entity', { deal: { ...rows[0], arv: 140000, rent: 795 } }, 400);
    expect((await run(job)).report.sites[0].inPipeline).toBe(1);
    expect((await inbox(job, 'converted')).items[0].deal_id).toBe(a.deal_id);
    expect(
      (await db.query("SELECT * FROM audit_log WHERE record_type='deal_candidates' AND action='converted'")).rows,
    ).toHaveLength(1);
  });
});
describe('regular searches and recoverable failures', () => {
  it('keeps intervals aligned and skips older missed times', () => {
    const from = '2026-01-01T06:30:00.000Z';
    expect(followingRun(from, 60, Date.parse(from) - 500)).toBe(from);
    expect(followingRun(from, 60, Date.parse(from))).toBe('2026-01-01T07:30:00.000Z');
    expect(followingRun(from, 60, Date.parse('2026-01-02T07:39:44Z'))).toBe('2026-01-02T08:30:00.000Z');
  });
  it('runs only due searches, claims once and stops stale results after pause or edit', async () => {
    const future = await save(
      { name: 'Future' },
      { enabled: true, nextRunAt: new Date(Date.now() + 86400000).toISOString() },
    );
    const due = await save(
      { name: 'Due' },
      { enabled: true, nextRunAt: new Date(Date.now() - 86400000 * 2 - 60000).toISOString() },
    );
    const count = calls.length;
    let release;
    answer = () =>
      new Promise((done) => {
        release = done;
      });
    await Promise.all([worker.tick(), worker.tick()]);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const running = await current(due);
    expect(running.runs[0].trigger_type).toBe('scheduled');
    expect(running.running_id).toBeTruthy();
    expect(Date.parse(running.next_run_at)).toBeGreaterThan(Date.now());
    expect((await current(future)).runs).toHaveLength(0);
    await start(due, 409);
    const paused = await patch(running, { enabled: false });
    release(results([{ ...example, url: 'https://homes.test/late', address: '33 Late Street' }]));
    await worker.drain();
    await worker.tick();
    expect(calls.length).toBe(count + 1);
    expect(paused.next_run_at).toBeNull();
    expect((await current(due)).runs[0].status).toBe('cancelled');
    expect((await inbox(due)).items).toHaveLength(0);
    await patch(due, { enabled: true }, 409);
    const archived = await patch(paused, { archived: true });
    await start(archived, 404);
    await patch(archived, { archived: false });
    await patch(future, { enabled: false });
  });
  it('records postcode and agent failures without inventing listings', async () => {
    let count = calls.length;
    const job = await save({ postcode: 'AA1 4AA' });
    const r = await run(job);
    expect(r.status).toBe('failed');
    expect(r.report.error).toMatch(/Postcode/);
    expect(calls.length).toBe(count);
    answer = () => ({ listings: [example] });
    const missing = await save({ name: 'No confirmation' });
    expect((await run(missing)).status).toBe('failed');
    expect((await inbox(missing)).items).toHaveLength(0);
  });
  it('uses an explicit site distance only for this postcode, and respects a dismissal', async () => {
    const j = await save({ name: 'Public distance' });
    answer = () =>
      results([
        {
          ...example,
          address: '22 Example Avenue',
          url: 'https://homes.test/new',
          postcode: null,
          distanceText: '0.8 miles from the selected postcode',
          distanceFrom: 'AA1 1AA',
        },
      ]);
    await run(j);
    const [first] = (await inbox(j)).items;
    expect(first.listing).toMatchObject({ distance: 0.8, distanceSource: 'website', postcode: null });
    await review(first, 'dismissed');
    expect((await run(j)).report.sites[0].reviewed).toBe(1);
    const [removed] = (await inbox(j, 'dismissed')).items;
    await review(removed, 'converted', 409);
    await review(removed, 'new');
    expect((await inbox(j)).items).toHaveLength(1);
  });
  it('handles an existing deal imported while the owner is reading', async () => {
    const j = await save({ name: 'New import' });
    const item = { ...example, address: '35 Example Avenue', url: 'https://homes.test/new-import' };
    answer = () => results([item]);
    await run(j);
    const [c] = (await inbox(j)).items;
    const imported = await request('POST', '/api/intake/listings', { listings: [{ ...item, askingPrice: 111000 }] });
    const before = await deals();
    const res = await review(c, 'converted');
    expect(res.alreadyExists).toBe(true);
    expect(res.deal_id).toBe(imported.deals[0].id);
    expect(await deals()).toEqual(before);
  });
  it('starts portal homepages near the search postcode, preserving supplied results links', () => {
    const start = site => portalStart(site, 'PR4 3FL', 4);
    const rightmove = new URL(start('https://www.rightmove.co.uk/'));
    expect(rightmove.searchParams.get('searchLocation')).toBe('PR4 3FL');
    expect(rightmove.searchParams.get('radius')).toBe('5');
    expect(start('https://www.zoopla.co.uk/')).toContain('/for-sale/property/pr4-3fl/');
    expect(start('https://onthemarket.com/')).toContain('/for-sale/property/pr4-3fl/');
    for (const url of ['https://www.rightmove.co.uk/?ref=custom','https://homes.test/','https://zoopla.co.uk/saved?q=3']) {
      expect(start(url)).toBe(url);
    }
  });

  it('extends just the timed-out site on request without changing the saved time limit', async () => {
    const job = await save({websites:['rightmove.co.uk','agent.test','homes.test'],timeoutMinutes:5});
    answer = ({website}) => {
      if (website.includes('rightmove')) throw new DOMException('Timeout','TimeoutError');
      return website.includes('agent.test') ? {status:'unavailable',reason:'Unavailable'} : results([]);
    };
    const first = await run(job);
    const attempted = [];
    answer = ({website,timeLimitSeconds,stopBrowsingAtUTC}) => {
      attempted.push([website,timeLimitSeconds,Date.parse(stopBrowsingAtUTC)]);
      return results([]);
    };
    await request('POST','/api/research/searches/'+job.id+'/run',{retryRun:first.id,extendTimeout:true},202);
    await vi.waitFor(async () => expect((await current(job)).runs[0].status).toBe('complete'));
    expect(attempted.map(row=>row.slice(0,2))).toEqual([['https://rightmove.co.uk/',600],['https://agent.test/',300]]);
    expect(attempted[0][2]).toBeLessThan(Date.now()+600000);
    expect((await current(job)).config.timeoutMinutes).toBe(5);
  });

  it('checks all three portals independently and retries only failed sites for the current version', async () => {
    for (const timeoutMinutes of [0, 31, 1.5, '']) await save({ timeoutMinutes }, {}, 400);
    const job = await save({ websites: ['rightmove.co.uk', 'onthemarket.com', 'zoopla.co.uk'], timeoutMinutes: 12 });
    const checked = [];
    answer = ({ website, timeLimitSeconds }) => {
      checked.push(website);
      expect(timeLimitSeconds).toBe(720);
      if (website.includes('onthemarket')) throw new DOMException('Timeout', 'TimeoutError');
      return results([]);
    };
    const first = await run(job);
    expect(first.status).toBe('partial');
    expect(first.report.sites[1].error).toContain('12 min per site');
    expect(checked).toHaveLength(3);
    const retry = () => request('POST', '/api/research/searches/' + job.id + '/run', { retryRun: first.id }, 202);
    answer = ({ website }) => {
      checked.push(website);
      return results([]);
    };
    await retry();
    await vi.waitFor(async () => expect((await current(job)).runs[0].status).toBe('complete'));
    expect(checked.slice(3)).toEqual(['https://onthemarket.com/']);
    expect((await current(job)).config.websites).toHaveLength(3);
    await request('POST', '/api/research/searches/' + job.id + '/run', { retryRun: first.id }, 409);
  });

  it('keeps and polls the same Hermes run across a dropped connection and meters the answer', async () => {
    const job = await save({ name: 'Background run' });
    let polls = 0,
      posts = 0;
    const remote = researchWorker(db, {
      env,
      fetchImpl: async (url, opts) => {
        if (url.includes('postcodes.io')) return model(url, opts);
        expect(opts.headers.authorization).toBe('Bearer test-key');
        if (url.endsWith('/capabilities'))
          return Response.json({ features: { run_submission: true, run_status: true, run_stop: true } });
        if (url.endsWith('/runs')) {
          posts++;
          const data = JSON.parse(opts.body);
          expect(JSON.parse(data.input).postcode).toBe(config.postcode);
          expect(data.instructions).toContain('read-only');
          expect(opts.headers['Idempotency-Key']).toBeTruthy();
          return Response.json({ run_id: 'run_demo' });
        }
        expect(url).toBe(env.HERMES_URL + '/runs/run_demo');
        if (!polls++) throw new Error('temporary network problem');
        return Response.json({
          status: 'completed',
          output: JSON.stringify(results([])),
          usage: { input_tokens: 432, output_tokens: 187 },
          runtime: { model: 'scout-runtime' },
        });
      },
    });
    await remote.start(job.id);
    await vi.waitFor(async () =>
      expect((await current(job)).runs[0].report).toMatchObject({
        transport: 'Hermes runs',
        total: 1,
        sites: [{ site: 'https://homes.test/' }],
      }),
    );
    await remote.drain();
    expect((await current(job)).runs[0].status).toBe('complete');
    expect(posts).toBe(1);
    expect(polls).toBe(2);
    expect((await db.query("SELECT * FROM ai_usage WHERE model='scout-runtime'")).rows[0]).toMatchObject({
      prompt_tokens: 432,
      completion_tokens: 187,
      ok: true,
    });
    await remote.close();
  });

  // A Hermes that waits for permission until it is told no, then ends the run as given.
  const asking = (seen, { wait, end, events, approval = () => Response.json({ resolved: 1 }) }) => {
    let declined = false;
    return async (url, opts) => {
      if (url.includes('postcodes.io')) return model(url, opts);
      const at = url.split('/v1/')[1];
      seen.push(at + (at.endsWith('/approval') ? ' ' + opts.body : ''));
      if (at === 'capabilities')
        return Response.json({ features: { run_submission: true, run_status: true, run_stop: true } });
      if (at === 'runs') return Response.json({ run_id: 'run_control' });
      if (at.endsWith('/events'))
        return events ? new Response(events.map((e) => 'data: ' + JSON.stringify(e) + '\n\n').join('')) : new Response(null, { status: 404 });
      if (at.endsWith('/approval')) {
        const res = approval();
        declined = res.ok;
        return res;
      }
      if (at.endsWith('/stop')) return Response.json({});
      return Response.json(declined && end ? end : wait);
    };
  };
  const site = async (name, fetchImpl) => {
    const job = await save({ name });
    const remote = researchWorker(db, { env, fetchImpl });
    await remote.start(job.id);
    await remote.drain();
    await remote.close();
    return (await current(job)).runs[0];
  };

  it('declines a permission request, never grants it, and finishes with the web tools', async () => {
    const seen = [];
    const last = await site('Read-only', asking(seen, {
      wait: { status: 'waiting_for_approval' },
      end: { status: 'completed', output: JSON.stringify(results([])) },
    }));
    expect(last.status).toBe('complete');
    expect(last.report.sites[0]).toMatchObject({ declined: 1 });
    expect(last.report.sites[0].error).toBeUndefined();
    expect(seen.filter((x) => x.includes('/approval'))).toEqual(['runs/run_control/approval {"choice":"deny","all":true}']);
    expect(seen).not.toContain('runs/run_control/stop');
  });

  it('answers the exact request on newer gateways and says what was asked when the site still fails', async () => {
    const seen = [];
    const last = await site('Newer gateway', asking(seen, {
      wait: { status: 'running', pending_controls: [{ request_id: 'p1', execution_generation: 3, tool: 'execute_code' }] },
      end: { status: 'completed', output: 'I was blocked and am waiting for you.' },
    }));
    expect(seen).toContain('runs/run_control/approval {"choice":"deny","request_id":"p1","execution_generation":3}');
    expect(last.report.sites[0].error).toContain('unreadable answer');
    expect(last.report.sites[0].error).toContain('asked for permission once (execute_code) and was told no');
    expect(last.report.sites[0].diagnostic.status).toBeNull();
  });

  it('reads what was asked from the event stream, and stops the run when it cannot decline', async () => {
    const seen = [];
    const last = await site('Cannot decline', asking(seen, {
      wait: { status: 'waiting_for_approval' },
      events: [{ event: 'tool.started', tool: 'terminal' }, { event: 'approval.request', pattern_key: 'execute_code', description: 'script execution' }],
      approval: () => new Response(null, { status: 404 }),
    }));
    expect(last.report.sites[0].error).toContain('Hermes needs manual input (execute_code: script execution)');
    expect(last.report.sites[0].error).toContain('Nothing was approved');
    expect(seen.at(-1)).toBe('runs/run_control/stop');
  });

  it('gives up after five requests and shows why a run failed', async () => {
    const seen = [];
    const stuck = await site('Keeps asking', asking(seen, { wait: { status: 'waiting_for_approval' } }));
    expect(seen.filter((x) => x.includes('/approval'))).toHaveLength(5);
    expect(stuck.report.sites[0].error).toContain('asked for permission 5 times');
    const failed = await site('Fails', asking([], { wait: { status: 'failed', error: 'No credentials for model.' } }));
    expect(failed.report.sites[0].error).toContain('Hermes reported “failed”: No credentials for model. Check the gateway run run_control');
  }, 30000);
  it('recovers interrupted work after a restart and applies the model budget to research', async () => {
    const j = await save({ name: 'Recovery' });
    await db.query(
      "INSERT INTO deal_search_runs (id,search_id,version,actor,trigger_type,status) VALUES('interrupted',$1,1,'test','manual','running')",
      [j.id],
    );
    await db.query(
      "UPDATE deal_searches SET lease_until=now()-interval '1 hour',running_id='interrupted' WHERE id=$1",
      [j.id],
    );
    await worker.tick();
    const old = await current(j);
    expect(old.running_id).toBeNull();
    expect(old.runs[0].status).toBe('failed');
    await request('PUT', '/api/config/settings/ai_budget', {
      value: { monthlyCapGbp: 1, pricesPerMillionTokensGbp: { scout: { in: 500, out: 1000 } } },
    });
    await request('POST', '/api/ai/usage', { job: 'reserve', costGbp: 1 }, 201);
    const before = calls.length;
    const r = await run(j);
    expect(r.status).toBe('failed');
    expect(r.report.sites[0].error).toMatch(/Monthly AI cap/);
    expect(calls.length).toBe(before);
  });
});

it('updates linked searches atomically and preserves manual sources',async()=>{
  const url='/api/research/templates';
  const t=await request('POST',url,{name:'Homes',pattern:'https://homes.test/{beds}bed?limit={maxPrice}'});
  const input={...config,templateIds:[t.id]};
  const preview=await request('POST','/api/research/preview',{...input,agent:''});
  expect(preview.websites).toHaveLength(3);
  await request('POST','/api/research/searches',{config:{...input,agent:''}},400);
  const job=await request('POST','/api/research/searches',{config:input},201);
  expect(job.config.websites).toEqual(['https://homes.test/','https://homes.test/2bed?limit=120000','https://homes.test/3bed?limit=120000']);
  await request('POST',url,{...t,usage:1,pattern:'https://homes.test/{locationId}'},400);
  await request('POST',url,{...t,usage:1,pattern:'https://homes.test/{minBeds}plus'});
  const updated=(await request('GET','/api/research')).jobs.find(j=>j.id===job.id);
  expect(updated.config.websites).toEqual(['https://homes.test/','https://homes.test/2plus']);
  await request('POST',url,{name:'Bad',pattern:'https://localhost/{beds}'},400);
});

it('runs the chosen reusable recipe once per batch and ignores disabled recipes',async()=>{
  const { emitRecipeEvent }=await import('../src/domain/recipes/engine.js');
  await db.query(`INSERT INTO recipes (id,name,version,enabled,is_example,trigger,steps)
      VALUES ('batch-test','Batch',1,true,false,$1,$2)`, [
    JSON.stringify({kind:'manual'}), JSON.stringify([{id:'log',type:'log',name:'Log'}]),
  ]);
  const run=key=>emitRecipeEvent(db,'research.matches',{added:2},{searchRecipeId:'batch-test',dedupeKey:key,outside:true});
  expect((await run('batch1')).triggered).toBe(1);
  expect((await run('batch1')).triggered).toBe(0);
  await db.query("UPDATE recipes SET enabled=false WHERE id='batch-test'");
  expect((await run('batch2')).triggered).toBe(0);
});
