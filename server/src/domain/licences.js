// Licence checks: a property inside a licensing area (setting `area_rules`) gets the matching check in
// compliance_items, so it is alerted, chased, put in the calendar and costed like a certificate.
// Runs when a property or the areas are saved, when the app starts, and once a day.
import { areaFlags, isLicence, licenceEnds, needsWard } from '../../../src/lib/areaRules.js';
import { rulesFor } from '../../../src/lib/complianceRules.js';
import { locate } from './areaData.js';
import { FULL_ACCESS } from './access.js';
import { today } from './ids.js';
import { addMonths, latestSettings } from './settings.js';

const ACTOR = 'licences';

/** The areas a postcode is in. The ward is only looked up when an area there is drawn by ward. */
export async function areasAt(db, postcode, rules, { fetchImpl = fetch, on = today() } = {}) {
  let ward = null;
  let known = true;
  if (needsWard(postcode, rules)) {
    const place = await locate(db, postcode, { fetchImpl }).catch(() => null);
    ward = place?.ward || null;
    known = !!ward;
  }
  return { flags: areaFlags(postcode, rules, on, ward), ward, known };
}

/** Add, tie up or take away licence checks. Returns { added, removed, unsure }. */
export async function syncLicences(db, { propertyId = null, fetchImpl = fetch, on = today() } = {}) {
  const { createRecord, deleteRecord, updateRecord } = await import('./records.js');
  const settings = await latestSettings(db, on);
  const areas = Array.isArray(settings.area_rules) ? settings.area_rules : [];
  const checks = (Array.isArray(settings.compliance_rules) ? settings.compliance_rules : []).filter((r) => isLicence(r.area));
  const out = { added: 0, removed: 0, unsure: 0 };
  if (!checks.length) return out;
  const access = { ...FULL_ACCESS, actor: ACTOR };
  const { rows: properties } = await db.query("SELECT id, postcode, nation, strategy FROM properties WHERE status <> 'sold' AND ($1::text IS NULL OR id = $1)", [propertyId]);
  for (const p of properties) {
    const { flags } = p.postcode ? await areasAt(db, p.postcode, areas, { fetchImpl, on }) : { flags: [] };
    const applies = rulesFor(checks, p, { areas: true });
    await db.transaction(async (tx) => {
      // One at a time for each property, so two runs can't both add the same check.
      await tx.query('SELECT id FROM properties WHERE id = $1 FOR UPDATE', [p.id]);
      for (const rule of checks) {
        const here = applies.includes(rule) ? flags.filter((f) => f.kind === rule.area && (!f.from || f.from <= on)) : [];
        const sure = here.find((f) => !f.unsure);
        const items = (await tx.query('SELECT * FROM compliance_items WHERE property_id = $1 AND rule_key = $2 ORDER BY created_at', [p.id, rule.key])).rows;
        if (sure) {
          if (!items.length) {
            await createRecord(tx, 'compliance', { property_id: p.id, rule_key: rule.key, status: 'missing', area_id: sure.id }, { access });
            out.added += 1;
          }
          for (const i of items) {
            if (i.area_id === sure.id) continue;
            // Added by hand before its area was known: the usual renewal date gives way to the area's own.
            const worked = i.last_done && i.next_due === addMonths(i.last_done, rule.intervalMonths || 60);
            await updateRecord(tx, 'compliance', i.id, { area_id: sure.id, ...(worked ? { next_due: licenceEnds(i.last_done, sure) } : {}) }, { access });
          }
        } else if (here.length) out.unsure += 1;
        else {
          // Not in an area after all (a corrected postcode, an area taken off the list). Only a check this put there, and that
          // nobody has touched, goes. One whose scheme has just ended stays, to ask about the next.
          for (const i of items) {
            const ended = areas.some((a) => a.id === i.area_id && a.until && a.until < on);
            if (!i.area_id || ended || i.status !== 'missing' || i.last_done || i.next_due || i.notes || i.reference || i.cost != null) continue;
            if ((await tx.query("SELECT 1 FROM attachments WHERE record_type = 'compliance' AND record_id = $1 LIMIT 1", [i.id])).rows.length) continue;
            await deleteRecord(tx, 'compliance', i.id, { access });
            out.removed += 1;
          }
        }
      }
    });
  }
  return out;
}
