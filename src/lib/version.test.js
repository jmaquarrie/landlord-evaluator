import {it,expect} from 'vitest';
import {nextVersion} from '../../scripts/bump-version.mjs';
it('bumps a patch unless a larger release was selected',()=>{
  expect(nextVersion('0.1.9',[])).toBe('0.1.10');
  expect(nextVersion('0.1.9',['release:minor'])).toBe('0.2.0');
  expect(nextVersion('0.1.9',['release:minor','release:major'])).toBe('1.0.0');
});
