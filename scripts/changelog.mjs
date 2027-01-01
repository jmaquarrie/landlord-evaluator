import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function addChange(entries, pr) {
  const { number, merged_at: mergedAt } = pr;
  const title = (pr.body?.match(/^Changelog:[ \t]*(.+)$/im)?.[1] || pr.title || '').trim();
  if (!Number.isSafeInteger(number) || number <= 0 || !title || title.length > 256 || !Number.isFinite(Date.parse(mergedAt))) {
    throw new Error('Expected a merged PR with a short public title or Changelog line');
  }
  if (entries.some(row => row.number === number)) return entries;
  return [{ number, mergedAt, title }, ...entries].sort((a,b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = 'src/lib/changelog.json';
  const entries = JSON.parse(readFileSync(file));
  const pr = JSON.parse(readFileSync(process.argv[2]));
  const preview = Boolean(pr.pull_request);
  const next = addChange(entries, preview ? { ...pr.pull_request, merged_at: new Date().toISOString() } : pr);
  if (!preview) writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
}
