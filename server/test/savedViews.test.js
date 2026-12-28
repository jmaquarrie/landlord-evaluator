import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';

describe('saved views API', () => {
  let db;
  let app;
  let ownerToken;
  let memberToken;

  beforeAll(async () => {
    db = await connectMemory();
    await migrate(db);
    app = await buildApp({ db, attachmentsDir: '/tmp/nectar-saved-views-test' });
    await app.ready();

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { name: 'Owner', email: 'owner@example.com', password: 'password1234' },
    });
    ownerToken = setup.json().token;

    const entity = await app.inject({
      method: 'POST',
      url: '/api/entities',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Example Ltd', kind: 'ltd_company' },
    });
    const entityId = entity.json().id;

    await app.inject({
      method: 'POST',
      url: '/api/users',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: {
        name: 'Member',
        email: 'member@example.com',
        password: 'password1234',
        role: 'member',
        access: [{ entity_id: entityId, level: 'write' }],
      },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'member@example.com', password: 'password1234' },
    });
    memberToken = login.json().token;
  });

  afterAll(async () => {
    await app.close();
  });

  it('validates scope and supports create, upsert, list, and delete', async () => {
    const bad = await app.inject({
      method: 'POST',
      url: '/api/saved-views',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { scope: 'invalid', name: 'Bad' },
    });
    expect(bad.statusCode).toBe(400);

    const created = await app.inject({
      method: 'POST',
      url: '/api/saved-views',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { scope: 'contacts', name: 'Key agents', config: { groupBy: 'company' }, is_shared: true },
    });
    expect(created.statusCode).toBe(201);
    const viewId = created.json().id;

    // Upsert same name (case-insensitive) updates existing row
    const updated = await app.inject({
      method: 'POST',
      url: '/api/saved-views',
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { scope: 'contacts', name: 'key agents', config: { groupBy: 'kind' }, is_shared: true },
    });
    expect(updated.statusCode).toBe(201);
    expect(updated.json().id).toBe(viewId);
    expect(updated.json().config.groupBy).toBe('kind');

    // Member sees shared view
    const memberList = await app.inject({
      method: 'GET',
      url: '/api/saved-views?scope=contacts',
      headers: { authorization: `Bearer ${memberToken}` },
    });
    expect(memberList.statusCode).toBe(200);
    expect(memberList.json().some((v) => v.id === viewId)).toBe(true);

    // Member cannot delete owner's shared view
    const delForbidden = await app.inject({
      method: 'DELETE',
      url: `/api/saved-views/${viewId}`,
      headers: { authorization: `Bearer ${memberToken}` },
    });
    expect(delForbidden.statusCode).toBe(403);

    // Owner can delete
    const delOk = await app.inject({
      method: 'DELETE',
      url: `/api/saved-views/${viewId}`,
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    expect(delOk.statusCode).toBe(200);
  });

  it('prevents members from creating shared views', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/saved-views',
      headers: { authorization: `Bearer ${memberToken}` },
      payload: { scope: 'properties', name: 'Shared try', is_shared: true },
    });
    expect(res.statusCode).toBe(403);
  });
});
