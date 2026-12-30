import {it,expect} from 'vitest';
import {nextVersion} from '../../scripts/bump-version.mjs';
it('bumps a patch unless a larger release was selected',()=>{
  expect(nextVersion('0.1.9',[])).toBe('0.1.10');
  expect(nextVersion('0.1.9',['release:minor'])).toBe('0.2.0');
  expect(nextVersion('0.1.9',['release:minor','release:major'])).toBe('1.0.0');
});

it('keeps the displayed release and both package lock versions together', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  const lock = JSON.parse(await readFile(new URL('../../package-lock.json', import.meta.url), 'utf8'));
  expect(lock.version).toBe(manifest.version);
  expect(lock.packages[''].version).toBe(manifest.version);
});
