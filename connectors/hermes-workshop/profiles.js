// Optional loopback receiver for the Debian host running Hermes. Only create
// profiles in our own namespace, never change an existing unmanaged profile.
import { execFile } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const digest = (s) => createHash('sha256').update(s).digest('hex');
const fail = (status) => {
  throw Object.assign(new Error('Profile sync rejected'), { status });
};
const inspect = async (file) =>
  lstat(file).catch((err) => {
    if (err.code === 'ENOENT') return null;
    throw err;
  });
async function writeAtomic(file, content) {
  const tmp = file + '.' + randomUUID();
  await writeFile(tmp, content, { mode: 0o600, flag: 'wx' });
  await rename(tmp, file);
}
export function profileWriter({
  home = join(homedir(), '.hermes'),
  binary = '/usr/local/bin/hermes',
  run = exec,
} = {}) {
  if (!isAbsolute(binary) || !isAbsolute(home)) fail(500);
  const active = new Set();
  const cli = (args) =>
    run(binary, args, {
      env: { HOME: homedir(), HERMES_HOME: home, PATH: process.env.PATH, LANG: 'C.UTF-8' },
      timeout: 12000,
      maxBuffer: 65536,
    });
  return async function update(data) {
    const { id, revision, name, context, provider, model, colour, icon } = data || {};
    const identifier = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:./+-]{0,199}$/.test(v);
    if (
      typeof id !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ||
      !Number.isSafeInteger(revision) ||
      revision < 1 ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 60 ||
      /[\x00-\x1f]/.test(name) ||
      typeof context !== 'string' ||
      !context.trim() ||
      context.length > 6000 ||
      !identifier(model) ||
      (provider != null && !identifier(provider)) ||
      !/^#[0-9a-f]{6}$/i.test(colour) ||
      typeof icon !== 'string' ||
      icon.length > 20
    )
      fail(400);
    const slug = 'nectar-' + digest(id).slice(0, 16);
    const base = join(home, 'profiles'),
      dir = join(base, slug);
    const marker = join(dir, '.nectaros.json'),
      soul = join(dir, 'SOUL.md');
    const receipt = { id, revision, profile: slug };
    if (active.has(id)) fail(409);
    active.add(id);
    try {
      if ((await inspect(base))?.isSymbolicLink()) fail(409);
      const previous = await inspect(dir);
      if (!previous) {
        // No credentials, shell, messaging configuration or gateway restarts.
        await cli(['profile', 'create', slug, '--no-credentials']);
        if (!(await inspect(dir))?.isDirectory()) fail(409);
        await writeFile(marker, JSON.stringify({ id, revision: 0 }), { mode: 0o600, flag: 'wx' });
      }
      if (!(await inspect(dir))?.isDirectory() || !(await inspect(marker))?.isFile()) fail(409);
      const old = JSON.parse(await readFile(marker, 'utf8'));
      if (old.id !== id || old.revision > revision) fail(409);
      for (const file of [soul, join(dir, 'config.yaml')]) if ((await inspect(file))?.isSymbolicLink()) fail(409);
      if (old.soulHash && old.soulHash !== digest(await readFile(soul))) fail(409);
      const fingerprint = digest(JSON.stringify({ id, revision, name, icon, colour, model, provider, context }));
      if (old.revision === revision) {
        if (old.fingerprint !== fingerprint) fail(409);
        return receipt;
      }
      // A gateway alias is not a native model identifier. Use the native
      // profile's own default in that case. Never silently retain an override.
      if (old.provider && !provider) fail(409);
      if (provider) {
        await cli(['-p', slug, 'config', 'set', 'model.provider', provider]);
        await cli(['-p', slug, 'config', 'set', 'model.default', model]);
      }
      const text = '# ' + name + '\n\n' + context.trim() + '\n';
      await writeAtomic(soul, text);
      await writeAtomic(
        marker,
        JSON.stringify({ ...receipt, name, icon, colour, model, provider, fingerprint, soulHash: digest(text) }) + '\n',
      );
      return receipt;
    } finally {
      active.delete(id);
    }
  };
}

export function receiver(key, update) {
  if (typeof key !== 'string' || key.length < 24)
    throw new Error('Set HERMES_WORKSHOP_KEY to a dedicated secret of at least 24 characters.');
  const expected = Buffer.from('Bearer ' + key);
  return createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const send = (status, value = {}) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method !== 'POST' || req.url !== '/agents') fail(404);
      const auth = Buffer.from(req.headers.authorization || '');
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) fail(401);
      if (!req.headers['content-type']?.startsWith('application/json')) fail(415);
      const chunks = [];
      let size = 0;
      for await (const buf of req) {
        size += buf.length;
        if (size > 40000) fail(413);
        chunks.push(buf);
      }
      const result = await update(JSON.parse(Buffer.concat(chunks).toString()));
      send(200, result);
    } catch (err) {
      send(err.status || (err instanceof SyntaxError ? 400 : 500));
    }
  });
}
