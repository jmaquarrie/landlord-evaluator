// Run the distribution scripts against a disposable checkout. Only tar touches
// real files. The PostgreSQL commands are stubs so these tests never need a
// login or a running cluster, even on a developer machine with a local .env.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../..', import.meta.url));

describe('production startup', () => {
  it.each(['', 'memory'])(
    'refuses a temporary database in production (%s)',
    (database) => {
      const child = spawnSync(process.execPath, ['server/src/index.js'], {
        cwd: app,
        encoding: 'utf8',
        timeout: 10000,
        env: { NODE_ENV: 'production', DATABASE_URL: database, HOST: '127.0.0.1', DEAL_RESEARCH_WORKER: 'off' },
      });
      expect(child.status).toBe(1);
      expect(child.stderr).toContain('Set DATABASE_URL to a persistent PostgreSQL database');
    },
    15000,
  );
});

describe.skipIf(process.platform === 'win32')('native Debian backups', () => {
  let dir, env;
  const file = (name) => path.join(dir, name);
  const cmd = (script, vars = {}, params = []) =>
    spawnSync('/bin/bash', ['scripts/' + script + '.sh', ...params], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 8000,
      env: { ...env, ...vars },
    });
  const tool = (name, body) =>
    writeFileSync(file('bin/' + name), '#!/bin/bash\nset -eu\n' + body + '\n', { mode: 0o700 });
  const backup = () => {
    const child = cmd('backup');
    expect(child.status, child.stderr).toBe(0);
    const [archive] = readdirSync(file('backup copies'));
    expect(archive).toMatch(/^nectaros-.*\.tar\.gz$/);
    return file('backup copies/' + archive);
  };
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'nectar-test-'));
    cpSync(path.join(app, 'scripts'), file('scripts'), { recursive: true });
    mkdirSync(file('bin'));
    mkdirSync(file('original files'));
    writeFileSync(file('original files/.hidden'), 'Sample file');
    writeFileSync(
      file('.env'),
      [
        'DATABASE_URL=postgresql:///original',
        'ATTACHMENTS_DIR="./original files"',
        'BACKUP_DIR=./backup copies',
        'AGE_RECIPIENT=',
        'RCLONE_REMOTE=',
        'APP_SECRET=$(touch wrong)',
      ].join('\n'),
    );
    env = { PATH: file('bin') + ':/usr/bin:/bin', HOME: dir, TMPDIR: dir };
    tool('docker', 'touch unexpected-container; exit 55');
    tool('pg_dump', 'for arg; do case "$arg" in --file=*) echo "Sample dump" > "${arg#--file=}";; esac; done');
    tool('psql', 'echo "$*" > inspected; echo "${RELATIONS:-0}"');
    tool('pg_restore', 'echo "$*" > restored');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  it('restores into the two specified targets without executing the settings file', () => {
    const archive = backup();
    const vars = { DATABASE_URL: 'postgresql:///rehearsal', ATTACHMENTS_DIR: './test files' };
    const child = cmd('restore', vars, [archive]);
    expect(child.status, child.stderr).toBe(0);
    for (const filename of ['inspected', 'restored']) {
      const args = readFileSync(file(filename), 'utf8');
      expect(args).toContain('postgresql:///rehearsal');
      expect(args).not.toContain('original');
    }
    expect(readFileSync(file('restored'), 'utf8')).toContain('--single-transaction');
    expect(readFileSync(file('test files/.hidden'), 'utf8')).toBe('Sample file');
    expect(existsSync(file('wrong'))).toBe(false);
    expect(existsSync(file('unexpected-container'))).toBe(false);
  });
  it('refuses a partial override, existing tables and non-empty destinations including hidden files', () => {
    const archive = backup();
    for (const [vars, expected] of [
      [{ DATABASE_URL: 'postgresql:///rehearsal' }, 'Override both'],
      [{ ATTACHMENTS_DIR: './test files' }, 'Override both'],
      [
        { DATABASE_URL: 'postgresql:///rehearsal', ATTACHMENTS_DIR: './test files', RELATIONS: '1' },
        'database must be empty',
      ],
      [{}, 'directory must be empty'],
    ]) {
      const child = cmd('restore', vars, [archive]);
      expect(child.status).toBe(1);
      expect(child.stderr).toContain(expected);
      expect(existsSync(file('restored'))).toBe(false);
    }
  });
  it('uses a separate service environment file and keeps explicit values ahead of it', () => {
    writeFileSync(
      file('service.env'),
      "ATTACHMENTS_DIR='./original files'\nDATABASE_URL=postgresql:///from-file\nBACKUP_DIR=./archive",
    );
    const child = cmd('backup', { NECTAROS_ENV_FILE: file('service.env'), BACKUP_DIR: './rehearsals' });
    expect(child.status, child.stderr).toBe(0);
    expect(readdirSync(file('rehearsals'))).toHaveLength(1);
    expect(existsSync(file('archive'))).toBe(false);
    expect(existsSync(file('backup copies'))).toBe(false);
  });
  it('keeps plaintext out of backup storage if encryption fails', () => {
    tool('age', 'exit 3');
    const child = cmd('backup', { AGE_RECIPIENT: 'test-key' });
    expect(child.status).toBe(3);
    expect(readdirSync(file('backup copies'))).toEqual([]);
  });
  it('prevents the next backup from recursively archiving previous backups', () => {
    const child = cmd('backup', { BACKUP_DIR: './original files/archive' });
    expect(child.status).toBe(1);
    expect(child.stderr).toContain('outside ATTACHMENTS_DIR');
  });
  it('keeps failed native backups local and rejects missing inputs', () => {
    for (const vars of [
      { ATTACHMENTS_DIR: 'nonexistent' },
      { DATABASE_URL: 'memory' },
      { NECTAROS_ENV_FILE: 'missing.env' },
      { DATABASE_URL: '' },
    ]) {
      const child = cmd('backup', vars);
      expect(child.status).toBe(1);
      expect(existsSync(file('unexpected-container'))).toBe(false);
      expect(existsSync(file('backup copies'))).toBe(false);
    }
  });
});
