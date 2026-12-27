// Compare only edited fields. A background save from an older tab must not undo
// a price change from the listing importer or links created by the purchase workflow.
export const STATE_KEYS = ['assumptions', 'buyBox', 'settings', 'areaRents'];
export const LINK_KEYS = ['buyerId', 'projectId', 'propertyId', 'needsPropertyLink', 'ownerId'];
const canonical = (v) =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k])]),
        )
      : v;
export const same = (a, b) => a === b || JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

function fields(before = {}, after = {}, skip = []) {
  if (before === after) return [];
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !skip.includes(key) && !same(before[key], after[key]))
    .map((key) => ({ key, before: before[key], after: after[key] }));
}

export function changesSince(previous, next) {
  const old = new Map(previous.deals.map((d) => [d.id, d]));
  const deals = [];
  for (const deal of next.deals) {
    const before = old.get(deal.id);
    if (!before) deals.push({ id: deal.id, create: deal });
    else {
      const edits = fields(before, deal, LINK_KEYS);
      if (edits.length) deals.push({ id: deal.id, edits });
    }
    old.delete(deal.id);
  }
  for (const [id, remove] of old) deals.push({ id, remove });
  const values = {};
  for (const key of STATE_KEYS) {
    const edits = fields(previous[key], next[key]);
    if (edits.length) values[key] = edits;
  }
  return { deals, values };
}

// A deal saved without an owner gets one from the server, which is not a change someone else made.
const sameDeal = (deal, mine) => same(deal, { ...mine, ownerId: mine.ownerId ?? deal.ownerId });

function edited(record, edits, onConflict) {
  const out = { ...record };
  for (const { key, before, after } of edits) {
    if (!same(out[key], before) && !same(out[key], after)) onConflict(key);
    if (after === undefined) delete out[key];
    else Object.defineProperty(out, key, { value: after, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

// The server rejects concurrent changes to the same field. The browser also
// uses this to keep characters typed while a save was in flight.
export function applyChanges(current, changes, onConflict = () => {}) {
  const byId = new Map(current.deals.map((d) => [d.id, d]));
  const added = [];
  for (const { id, create, remove, edits } of changes.deals) {
    const deal = byId.get(id);
    if (create) {
      if (!deal) added.push(create);
      else if (!sameDeal(deal, create)) onConflict('new deal');
    } else if (remove) {
      if (deal && !sameDeal(deal, remove)) onConflict('removed deal');
      byId.delete(id);
    } else if (deal) byId.set(id, edited(deal, edits, onConflict));
    else onConflict('deleted deal');
  }
  const next = { ...current, deals: [...added, ...byId.values()] };
  for (const key of STATE_KEYS) {
    if (changes.values[key]) next[key] = edited(current[key], changes.values[key], onConflict);
  }
  return next;
}
