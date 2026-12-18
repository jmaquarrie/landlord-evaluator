import { it, expect } from 'vitest';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { profileWriter, receiver } from '../../connectors/hermes-workshop/profiles.js';

const agent = {
  id: randomUUID(),
  name: 'Sourcing',
  icon: '✦',
  context: 'Use the current buy box.',
  colour: '#11665e',
  provider: 'anthropic',
  model: 'example/model',
  revision: 1,
};
it('creates a credential-free native profile via fixed Hermes commands, handles retries and protects local edits', async () => {
  const home = await mkdtemp(join(tmpdir(), 'workshop-'));
  const calls = [];
  const update = profileWriter({
    home,
    run: async (bin, args) => {
      calls.push(args);
      if (args[0] === 'profile') await mkdir(join(home, 'profiles', args[2]), { recursive: true });
    },
  });
  const result = await update(agent);
  const slug = result.profile;
  expect(calls).toEqual([
    ['profile', 'create', slug, '--no-credentials'],
    ['-p', slug, 'config', 'set', 'model.provider', 'anthropic'],
    ['-p', slug, 'config', 'set', 'model.default', 'example/model'],
  ]);
  expect(await update(agent)).toEqual(result);
  expect(calls).toHaveLength(3);
  const file = join(home, 'profiles', slug, 'SOUL.md');
  expect(await readFile(file, 'utf8')).toContain(agent.context);
  await expect(update({ ...agent, provider: '--invalid' })).rejects.toMatchObject({ status: 400 });
  await expect(update({ ...agent, id: '../other' })).rejects.toMatchObject({ status: 400 });
  await expect(update({ ...agent, name: 'edited but stale' })).rejects.toMatchObject({ status: 409 });
  await update({ ...agent, name: 'Revised', revision: 2 });
  await expect(update(agent)).rejects.toMatchObject({ status: 409 });
  await writeFile(file, 'Private change');
  await expect(update({ ...agent, revision: 3 })).rejects.toMatchObject({ status: 409 });
  expect(await readFile(file, 'utf8')).toBe('Private change');
});

it('requires the separate receiver credential and returns only a revision receipt', async () => {
  const key = randomUUID();
  let count = 0;
  const server = receiver(key, async ({ id, revision }) => {
    count++;
    return { id, revision };
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const post = (token) =>
      fetch('http://127.0.0.1:' + server.address().port + '/agents', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
        body: JSON.stringify(agent),
      });
    expect((await post('invalid')).status).toBe(401);
    expect(await (await post(key)).json()).toEqual({ id: agent.id, revision: 1 });
    expect(count).toBe(1);
  } finally {
    server.close();
  }
});
