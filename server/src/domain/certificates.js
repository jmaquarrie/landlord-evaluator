// Which certificate records count, so every screen, email and score gives the same answer.
//
// 1. One record counts for each check on a property: the one that runs longest. A second record left as
//    missing, or an old one, doesn't raise an alert beside a valid certificate.
// 2. "Deposit protected" is answered by the tenancy, when that has the date the deposit was protected.
// 3. A check only needed while the home is let (Settings › Portfolio) waits while it stands empty with no
//    tenancy to come. It is needed before the next let, not late today.

import { LET_ONLY, letOnly } from '../../../src/lib/certificates.js';

/** The keys of the checks that wait, from the `compliance_rules` setting. */
export function letOnlyKeys(rules) {
  const list = Array.isArray(rules) ? rules : [];
  const named = new Set(list.map((r) => r.key));
  return [...list.filter(letOnly).map((r) => r.key), ...LET_ONLY.filter((k) => !named.has(k))];
}

// A date beats no date, and a later one beats an earlier one. Then the newest record.
const rank = (a) => `((${a}.status <> 'missing')::int, coalesce(greatest(${a}.next_due, ${a}.last_done), '0001-01-01'::date), ${a}.created_at, ${a}.id)`;

/** SQL: this record is the one that counts for its check. `c` is the alias of compliance_items. */
export const certificateCounts = (c) => `(NOT EXISTS (SELECT 1 FROM compliance_items newer
    WHERE newer.property_id = ${c}.property_id AND newer.rule_key = ${c}.rule_key AND newer.id <> ${c}.id
      AND newer.status <> 'not_needed' AND ${rank('newer')} > ${rank(c)})
  AND NOT (${c}.rule_key = 'deposit'
    AND EXISTS (SELECT 1 FROM tenancies dt WHERE dt.property_id = ${c}.property_id AND dt.status <> 'ended' AND dt.deposit_protected_on IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM tenancies dt WHERE dt.property_id = ${c}.property_id AND dt.status <> 'ended' AND dt.deposit > 0 AND dt.deposit_protected_on IS NULL)))`;

/** SQL: nobody lives there on `on` and no tenancy is coming up. "Let" with no tenancy ever recorded is a gap in the records. */
export const standsEmpty = (p, on) => `(NOT EXISTS (SELECT 1 FROM tenancies et WHERE et.property_id = ${p}.id AND et.status <> 'ended' AND (et.ended_on IS NULL OR et.ended_on >= ${on}))
  AND (${p}.status <> 'let' OR EXISTS (SELECT 1 FROM tenancies et WHERE et.property_id = ${p}.id)))`;

/** SQL: the check waits for the next let. `keys` is the placeholder holding letOnlyKeys(). */
export const certificateWaits = (c, p, on, keys) => `(${c}.rule_key = ANY(${keys}) AND ${standsEmpty(p, on)})`;
