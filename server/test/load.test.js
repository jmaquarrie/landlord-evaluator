// Vitest forgives an import of a name that doesn't exist; Node refuses to start. Load it as Node does.
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('loads the whole server in plain Node', () => {
  const app = new URL('../src/app.js', import.meta.url).href;
  expect(execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(app)}); process.stdout.write('ok'); process.exit(0)`], { encoding: 'utf8' })).toBe('ok');
}, 60000);
