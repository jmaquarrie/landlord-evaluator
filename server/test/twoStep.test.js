// Two-step sign-in, saved keys and what Settings says is protected.
import { mkdtemp, readFile, rm, writeFile, mkdir, chmod, readdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMemory, migrate } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { createSignInLink } from '../src/domain/auth.js';
import { protection, sealStored } from '../src/domain/protection.js';
import { backupProblem } from '../src/domain/serverWatch.js';
import { open } from '../src/domain/secrets.js';
import { codeAt } from '../src/domain/twoStep.js';

const PASSWORD = 'long-enough-password';
const EMAIL = 'owner@example.test';
let db, app, dir, owner, helper, helperId;
const call = async (method, url, payload, token = owner) => {
  const res = await app.inject({ method, url, payload, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
};
const login = (code, email = EMAIL, password = PASSWORD) => call('POST', '/api/auth/login', { email, password, code }, null);
const step = () => Math.floor(Date.now() / 30000);
/** Forgets which codes were used, as if time had passed. */
const later = () => db.query('UPDATE user_two_step SET last_step = 0');

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'nectar-two-'));
  db = await connectMemory();
  await migrate(db);
  app = await buildApp({ db, attachmentsDir: dir, apiToken: 'automation-token', runAutopilot: false });
  owner = (await call('POST', '/api/auth/setup', { email: EMAIL, name: 'Sample Owner', password: PASSWORD }, 'automation-token')).body.token;
  helperId = (await call('POST', '/api/users', { email: 'helper@example.test', name: 'Helper', password: PASSWORD })).body.id;
  helper = (await login(undefined, 'helper@example.test')).body.token;
});
afterAll(async () => { await app?.close(); await db?.close(); await rm(dir, { recursive: true, force: true }); });

describe('Two-step sign-in', () => {
  let key, recovery;

  it('makes the codes the standard says', () => {
    // RFC 6238, appendix B: the last six digits at 59 and 1111111109 seconds.
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(codeAt(secret, 1)).toBe('287082');
    expect(codeAt(secret, Math.floor(1111111109 / 30))).toBe('081804');
  });

  it('needs the password to start, and changes nothing until a code is right', async () => {
    expect((await call('POST', '/api/auth/two-step/begin', { password: 'wrong-password' })).status).toBe(403);
    expect((await call('POST', '/api/auth/two-step/begin', { password: PASSWORD }, 'automation-token')).status).toBe(403);
    const begun = await call('POST', '/api/auth/two-step/begin', { password: PASSWORD });
    key = begun.body.key;
    expect(begun.body.uri).toContain(`secret=${key}`);
    expect((await login()).status).toBe(200);
    expect((await call('POST', '/api/auth/two-step/confirm', { code: '000000' })).status).toBe(400);
    expect((await call('GET', '/api/auth/two-step')).body.on).toBe(false);
  });

  it('turns on, gives recovery codes once and signs out other devices', async () => {
    const other = (await login()).body.token;
    const on = await call('POST', '/api/auth/two-step/confirm', { code: codeAt(key, step()) });
    recovery = on.body.recovery;
    expect(recovery).toHaveLength(8);
    expect((await call('GET', '/api/auth/me', undefined, other)).status).toBe(401);
    expect((await call('GET', '/api/auth/me')).status).toBe(200);
    const stored = JSON.stringify((await db.query('SELECT * FROM user_two_step')).rows);
    expect(stored).not.toContain(recovery[0].replace('-', ''));
    expect((await call('POST', '/api/auth/two-step/begin', { password: PASSWORD })).status).toBe(409);
  });

  it('refuses a password alone, and doesn’t mention codes for a wrong password', async () => {
    const res = await login();
    expect(res.status).toBe(401);
    expect(res.body.details).toEqual({ twoStep: true });
    expect(res.body.token).toBeUndefined();
    expect((await login(undefined, EMAIL, 'wrong-password')).body.details).toBeUndefined();
  });

  it('takes each code once, even sent twice at the same time', async () => {
    await later();
    const code = codeAt(key, step());
    const both = await Promise.all([login(code), login(code)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    await later();
    expect((await login(codeAt(key, step() - 5))).status).toBe(401);
  });

  it('takes each recovery code once', async () => {
    expect((await login(recovery[0].toLowerCase())).status).toBe(200);
    expect((await login(recovery[0])).status).toBe(401);
    expect((await call('GET', '/api/auth/two-step')).body.recoveryLeft).toBe(7);
  });

  it('covers switching account and emailed links, and keeps the link after a wrong code', async () => {
    expect((await call('POST', '/api/auth/switch', { email: EMAIL, password: PASSWORD }, helper)).status).toBe(401);
    const user = (await db.query('SELECT * FROM users WHERE email = $1', [EMAIL])).rows[0];
    const { token } = await createSignInLink(db, user);
    const redeem = (code) => call('POST', '/api/auth/link/redeem', { token, code }, null);
    expect((await redeem()).body.details).toEqual({ twoStep: true });
    expect((await redeem('000000')).status).toBe(401);
    expect((await redeem(recovery[1])).status).toBe(200);
    expect((await redeem(recovery[2])).status).toBe(401);
  });

  it('stops guessing after ten tries', async () => {
    for (let i = 0; i < 10; i += 1) await login('111111');
    await later();
    expect((await login(codeAt(key, step()))).status).toBe(429);
  });

  it('can be turned off for someone else by an owner in person, never by an automation or a member', async () => {
    const begun = await call('POST', '/api/auth/two-step/begin', { password: PASSWORD }, helper);
    await call('POST', '/api/auth/two-step/confirm', { code: codeAt(begun.body.key, step()) }, helper);
    const mine = (await db.query('SELECT id FROM users WHERE email = $1', [EMAIL])).rows[0].id;
    expect((await call('DELETE', `/api/users/${mine}/two-step`)).status).toBe(400);
    expect((await call('DELETE', `/api/users/${mine}/two-step`, undefined, helper)).status).toBe(403);
    expect((await call('DELETE', `/api/users/${helperId}/two-step`, undefined, 'automation-token')).status).toBe(403);
    expect((await call('GET', '/api/users')).body.find((u) => u.id === helperId).two_step).toBe(true);
    expect((await call('DELETE', `/api/users/${helperId}/two-step`)).body.two_step).toBe(false);
    expect((await login(undefined, 'helper@example.test')).status).toBe(200);
  });
});

describe('Saved keys', () => {
  it('encrypts ones saved as plain text, and leaves the rest alone', async () => {
    await db.query("INSERT INTO app_secrets (name, value) VALUES ('sample', 'plain-key'), ('n8n:left-off', '[]')");
    const secret = 'a-long-random-secret-for-the-test';
    expect(await sealStored(db, '')).toBe(0);
    expect(await sealStored(db, secret)).toBe(1);
    const rows = Object.fromEntries((await db.query('SELECT name, value FROM app_secrets')).rows.map((r) => [r.name, r.value]));
    expect(rows.sample).toMatch(/^enc:v1:/);
    expect(open(rows.sample, secret)).toBe('plain-key');
    expect(rows['n8n:left-off']).toBe('[]');
    expect(await sealStored(db, secret)).toBe(0);
  });
});

describe('What Settings says is protected', () => {
  const look = async (opts) => Object.fromEntries((await protection(db, { env: {}, ...opts })).checks.map((c) => [c.key, c]));

  it('is for an owner in person', async () => {
    expect((await call('GET', '/api/protection')).status).toBe(200);
    expect((await call('GET', '/api/protection', undefined, helper)).status).toBe(403);
    expect((await call('GET', '/api/protection', undefined, 'automation-token')).status).toBe(403);
  });

  it('says plainly what is weak, and never shows a secret', async () => {
    const env = { DATABASE_URL: 'postgres://property:change-me@db.example.com:5432/x', API_TOKEN: 'short-token' };
    const c = await look({ env, host: '192.168.1.20:8787' });
    expect(c.sign_in).toMatchObject({ state: 'warn' });
    expect(c.sign_in.detail).toContain('Helper');
    expect(c.connection.state).toBe('warn');
    expect(c.database.state).toBe('bad');
    expect(c.token.state).toBe('bad');
    expect(c.disk.state).toBe('unknown');
    expect(JSON.stringify(c)).not.toMatch(/change-me|short-token|db\.example/);
    expect((await look({ https: true, host: 'app.example.com' })).connection.state).toBe('good');
  });

  it('goes by what the backup said about itself', async () => {
    const mark = (detail) => db.query("INSERT INTO server_marks (name, detail) VALUES ('backup', $1) ON CONFLICT (name) DO UPDATE SET detail = EXCLUDED.detail, at = now()", [detail]);
    for (const [detail, state] of [['copied encrypted', 'good'], ['local encrypted', 'warn'], ['skipped plain', 'bad'], ['local', 'unknown']]) {
      await mark(detail);
      expect((await look()).backups.state, detail).toBe(state);
      expect(Boolean(await backupProblem(db, { days: 2 })), detail).toBe(detail.startsWith('skipped'));
    }
  });
});

describe('scripts/backup.sh', () => {
  it('copies a backup elsewhere only when it is encrypted', async () => {
    const bin = path.join(dir, 'bin');
    const files = path.join(dir, 'files');
    await mkdir(bin); await mkdir(files);
    // Stand-ins that note what they were asked to do.
    const tools = { pg_dump: 'for a in "$@"; do case "$a" in --file=*) echo dump > "${a#--file=}";; esac; done', psql: 'echo "$@" >> "$NOTES"', rclone: 'echo "rclone $@" >> "$NOTES"', age: 'cp "$5" "$4"' };
    for (const [name, body] of Object.entries(tools)) { await writeFile(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`); await chmod(path.join(bin, name), 0o755); }
    const run = async (name, more) => {
      const NOTES = path.join(dir, `${name}.txt`);
      const BACKUP_DIR = path.join(dir, name);
      await writeFile(NOTES, '');
      await promisify(execFile)('bash', ['scripts/backup.sh'], { env: { PATH: `${bin}:${process.env.PATH}`, NOTES, BACKUP_DIR, DATABASE_URL: 'postgres://x/y', ATTACHMENTS_DIR: files, RCLONE_REMOTE: 'far:away', AGE_RECIPIENT: '', ...more } });
      return { notes: await readFile(NOTES, 'utf8'), made: await readdir(BACKUP_DIR) };
    };
    const [plain, locked, crypt] = await Promise.all([run('plain', {}), run('locked', { AGE_RECIPIENT: 'age1sample' }), run('crypt', { RCLONE_ENCRYPTED: '1' })]);
    expect(plain.notes).not.toContain('rclone');
    expect(plain.notes).toContain('skipped plain');
    expect(plain.made).toHaveLength(1);
    expect(locked.notes).toContain('rclone copy');
    expect(locked.notes).toContain('copied encrypted');
    expect(locked.made[0]).toMatch(/\.age$/);
    expect(crypt.notes).toContain('copied plain');
  });
});
