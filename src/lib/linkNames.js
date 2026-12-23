// Turns the names of your records inside a piece of text into links (F-363). The names come from your
// records, never from the AI that wrote the text, so a link always goes to something that exists.

const PAGE = { entity: 'entity', property: 'property', project: 'project', contact: 'contact', company: 'company', deal: 'deal', recipe: 'recipes' };
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "Maintenance" or "Sam" on their own are ordinary words, so these need two words to count.
const NEEDS_TWO = ['project', 'recipe', 'contact'];

/** What to look for, ready made once per list of names. */
export function nameFinder(records = []) {
  const byName = new Map();
  for (const r of records) {
    const name = String(r.name || '').trim();
    if (name.length < 5 || !PAGE[r.type] || (NEEDS_TWO.includes(r.type) && !/\s/.test(name))) continue;
    // Two records with one name: a guess could open the wrong one, so neither is linked.
    byName.set(name, byName.has(name) ? null : r);
  }
  const names = [...byName].filter(([, r]) => r).map(([name]) => name).sort((a, b) => b.length - a.length);
  if (!names.length) return null;
  return { byName, pattern: new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'gu') };
}

/** Text as plain strings and { text, href } links. Each record is linked where it is first named. */
export function linkNames(text, finder) {
  const s = String(text ?? '');
  if (!finder) return [s];
  const parts = [];
  const seen = new Set();
  let at = 0;
  for (const m of s.matchAll(finder.pattern)) {
    if (seen.has(m[0])) continue;
    seen.add(m[0]);
    const r = finder.byName.get(m[0]);
    if (m.index > at) parts.push(s.slice(at, m.index));
    parts.push({ text: m[0], href: `#/${PAGE[r.type]}/${encodeURIComponent(r.id)}` });
    at = m.index + m[0].length;
  }
  if (at < s.length || !parts.length) parts.push(s.slice(at));
  return parts;
}
