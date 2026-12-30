import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { publishEvent, subscribeEvents } from '../src/domain/events.js';
import { areaForEvent } from '../src/routes/events.js';

describe('real-time SSE events', () => {
  const apps = [];
  afterEach(async () => {
    while (apps.length) await apps.pop().close();
  });

  async function makeApp() {
    const db = await connectMemory();
    await migrate(db);
    const attachmentsDir = await mkdtemp(join(tmpdir(), 'nectar-events-'));
    const app = await buildApp({ db, attachmentsDir });
    apps.push(app);
    return app;
  }

  it('publishes lightweight topic events on mutating API responses and skips noisy/read-only POSTs', async () => {
    const app = await makeApp();

    const seen = [];
    const unsub = subscribeEvents((evt) => seen.push(evt));
    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/entities',
        payload: { name: 'Live Events Ltd', kind: 'ltd_company' },
      });
      expect(created.statusCode).toBe(201);
      expect(seen.some((e) => e.type === 'record' && e.payload.resource === 'entities')).toBe(true);

      seen.length = 0;
      await app.inject({ method: 'POST', url: '/api/logs', payload: { message: 'hello' } });
      expect(seen).toEqual([]);
    } finally {
      unsub();
    }
  });

  it('maps event types to strict manager areas (fail-closed)', () => {
    expect(areaForEvent({ type: 'email', payload: {} })).toBe('email');
    expect(areaForEvent({ type: 'whatsapp', payload: {} })).toBe('email');
    expect(areaForEvent({ type: 'call', payload: {} })).toBe('calls');
    expect(areaForEvent({ type: 'scan', payload: {} })).toBe('scans');
    expect(areaForEvent({ type: 'notification', payload: {} })).toBe('own');
    expect(areaForEvent({ type: 'record', payload: { resource: 'properties' } })).toBe('properties');
    expect(areaForEvent({ type: 'record', payload: { resource: 'deals' } })).toBe('deals');
    expect(areaForEvent({ type: 'record', payload: { resource: 'tasks' } })).toBe('work');
    expect(areaForEvent({ type: 'record', payload: { resource: 'rent-ledger' } })).toBe('finance');
    expect(areaForEvent({ type: 'autopilot', payload: {} })).toBe('owner-only');
    expect(areaForEvent({ type: 'unknown-type', payload: {} })).toBe('owner-only');
  });

  it('rejects /api/events without Accept: text/event-stream', async () => {
    const app = await makeApp();

    const res = await app.inject({ method: 'GET', url: '/api/events', headers: { accept: 'application/json' } });
    expect(res.statusCode).toBe(406);
  });

  it('broadcasts live events to subscribed listeners without throwing when none exist', () => {
    expect(() => publishEvent('email', { id: 'e1' })).not.toThrow();
    const received = [];
    const unsub = subscribeEvents((e) => received.push(e));
    publishEvent('whatsapp', { id: 'w1' }, { ownerOnly: false });
    unsub();
    expect(received).toHaveLength(1);
    expect(received[0].type).toBe('whatsapp');
    expect(received[0].ownerOnly).toBe(false);
  });
});
