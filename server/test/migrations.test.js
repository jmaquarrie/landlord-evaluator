import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
// Historical prefix collisions already applied in production — kept intact so DBs never re-run them.
const GRANDFATHERED_COLLISIONS = new Set(['047', '048', '052', '079', '103']);

describe('database migrations', () => {
  it('follow 3-digit naming and introduce no new prefix collisions', () => {
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
    expect(files.length).toBeGreaterThan(0);

    const byPrefix = new Map();
    for (const file of files) {
      expect(file, `Invalid migration filename: ${file}`).toMatch(/^\d{3}_.+\.sql$/);
      const prefix = file.slice(0, 3);
      if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
      byPrefix.get(prefix).push(file);
    }

    for (const [prefix, list] of byPrefix) {
      if (GRANDFATHERED_COLLISIONS.has(prefix)) {
        expect(list.length, `Unexpected extra migration sharing legacy prefix ${prefix}: ${list.join(', ')}`).toBeLessThanOrEqual(2);
      } else {
        expect(list.length, `Duplicate migration prefix ${prefix}: ${list.join(', ')}`).toBe(1);
      }
    }
  });
});
