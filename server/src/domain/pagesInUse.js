// Which of the pages that start empty have ever held anything. The menus keep the rest under More
// (src/lib/sectionNav.js, decision 221). Once a page has held something it stays, even if it is emptied later.
import { can } from './areaRules.js';

const PAGES = {
  whatsapp: { area: 'email', table: 'whatsapp_messages' },
  calls: { area: 'calls', table: 'call_records' },
  scan: { area: 'scans', table: 'captures' },
  'deal-inbox': { area: 'deals', table: 'deal_candidates' },
  outreach: { area: 'deals', table: 'outreach_campaigns' },
};
const mark = (id) => `page_used:${id}`;

/** { whatsapp: false, calls: true, ... } for the pages this person can open. */
export async function pagesInUse(db, access) {
  const ids = Object.keys(PAGES);
  const seen = new Set((await db.query('SELECT name FROM server_marks WHERE name = ANY($1)', [ids.map(mark)])).rows.map((r) => r.name));
  const rest = ids.filter((id) => !seen.has(mark(id)));
  if (rest.length) {
    const now = (await db.query(`SELECT ${rest.map((id) => `EXISTS (SELECT 1 FROM ${PAGES[id].table}) AS "${id}"`).join(', ')}`)).rows[0];
    for (const id of rest.filter((x) => now[x])) {
      await db.query("INSERT INTO server_marks (name, at, detail) VALUES ($1, now(), '') ON CONFLICT (name) DO NOTHING", [mark(id)]);
      seen.add(mark(id));
    }
  }
  return Object.fromEntries(ids.filter((id) => can(access, PAGES[id].area)).map((id) => [id, seen.has(mark(id))]));
}
