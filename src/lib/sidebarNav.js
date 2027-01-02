// Shared helpers for customising (showing, hiding, and reordering) the left-hand sidebar menu.
// Preference format saved under users.preferences.sidebarNav (and localStorage fallback):
// { order: string[], hidden: string[], itemOrder: Record<string, string[]> }
// Top-level keys are either an item id (for ungrouped items like 'today', 'email')
// or `group:<label>` (for parent menu groups like 'group:Deals').

import { EARLIER_GROUPS } from './destinations.js';

export const SIDEBAR_NAV_STORAGE_KEY = 'nectaros:sidebarNav';
export const groupKey = (label) => `group:${label}`;

function cleanStringArray(arr, max = 100) {
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of arr) {
    if (typeof raw !== 'string') continue;
    const s = raw.trim();
    if (!s || s.length > 64 || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** Normalise a saved sidebarNav preference object (or null if invalid/empty). */
export function sanitizeSidebarNav(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const order = cleanStringArray(raw.order, 120);
  const hidden = cleanStringArray(raw.hidden, 120).filter((k) => k !== 'settings');
  const itemOrder = {};
  if (raw.itemOrder && typeof raw.itemOrder === 'object' && !Array.isArray(raw.itemOrder)) {
    for (const [k, list] of Object.entries(raw.itemOrder).slice(0, 40)) {
      if (typeof k !== 'string' || !k.trim() || k.length > 64) continue;
      const cleaned = cleanStringArray(list, 60);
      if (cleaned.length) itemOrder[k] = cleaned;
    }
  }
  if (!order.length && !hidden.length && !Object.keys(itemOrder).length) return null;
  return { order, hidden, itemOrder };
}

/**
 * A menu arranged when the groups were different keeps what it hid, but takes the current order:
 * its old positions mean nothing once pages have moved to another group.
 */
export function currentLayout(prefs, groups) {
  const labels = new Set(groups.map((g) => g.label).filter(Boolean));
  const gone = (key) => key.startsWith('group:') && !labels.has(key.slice(6));
  if (!prefs || ![...prefs.order, ...prefs.hidden].some(gone)) return prefs;
  // Keep the relative position of surviving links when splitting the former Deals and Data groups.
  if(labels.has('Opportunities') && [...prefs.order,...prefs.hidden].filter(gone).every(k=>['group:Deals','group:Data'].includes(k))) {
    const moved={'group:Deals':['group:Opportunities','deals'],'group:Data':['group:Automations'],queue:['group:Automations']};
    const order=[...new Set(prefs.order.flatMap(k=>moved[k]||[k]))];
    const hidden=prefs.hidden.flatMap(k=>gone(k)?EARLIER_GROUPS[k.slice(6)]:[k]);
    if(hidden.includes('group:Inbox'))hidden.push('viewings');
    const items=prefs.itemOrder;
    return {order,hidden:[...new Set(hidden)],itemOrder:{...items,
      Opportunities:(items.Deals||[]).filter(id=>id!=='deals'),
      Automations:[...new Set([...(items.Automations||[]),'queue',...(items.Data||[])])]}};
  }
  const hidden = prefs.hidden.flatMap((key) => (gone(key) ? EARLIER_GROUPS[key.slice(6)] || [] : [key]));
  return { order: [], hidden: [...new Set(hidden)], itemOrder: {} };
}

/** Turn GROUPS + NAV lookup into canonical editable top-level entries. */
export function buildDefaultEntries(groups, byId, canNavigate = () => true) {
  const entries = [];
  for (const g of groups) {
    const allowedIds = g.ids.filter((id) => byId[id] && canNavigate(id));
    if (!allowedIds.length) continue;
    if (!g.label) {
      for (const id of allowedIds) {
        entries.push({ key: id, kind: 'item', id, label: byId[id].label });
      }
    } else {
      entries.push({
        key: groupKey(g.label),
        kind: 'group',
        groupLabel: g.label,
        label: g.label,
        itemIds: allowedIds,
        ...(g.secondary && { secondary: true }),
      });
    }
  }
  return entries;
}

function sortByOrder(list, getKey, order) {
  if (!order?.length) return list;
  const rank = new Map(order.map((k, i) => [k, i]));
  return [...list].sort((a, b) => {
    const ra = rank.has(getKey(a)) ? rank.get(getKey(a)) : Number.MAX_SAFE_INTEGER;
    const rb = rank.has(getKey(b)) ? rank.get(getKey(b)) : Number.MAX_SAFE_INTEGER;
    return ra - rb;
  });
}

/** A page that joined the menu since it was arranged goes after the one it follows by default, not at the end. */
function placeNew(sorted, base, order, keyOf = (e) => e.key) {
  if (!order?.length) return sorted;
  const out = sorted.filter((e) => order.includes(keyOf(e)));
  base.forEach((entry, i) => {
    if (order.includes(keyOf(entry))) return;
    out.splice(i ? out.indexOf(base[i - 1]) + 1 : 0, 0, entry);
  });
  return out;
}

/**
 * Resolve sidebar entries for the Editor modal (includes hidden items with `hidden: true`)
 * preserving any newly added default items not yet in saved `order`.
 */
export function resolveEditableSidebarEntries(groups, byId, sidebarNav, canNavigate = () => true) {
  const prefs = currentLayout(sanitizeSidebarNav(sidebarNav), groups);
  const hiddenSet = new Set(prefs?.hidden || []);
  const base = buildDefaultEntries(groups, byId, canNavigate);
  const ordered = placeNew(sortByOrder(base, (e) => e.key, prefs?.order), base, prefs?.order);
  return ordered.map((entry) => {
    if (entry.kind === 'item') {
      return { ...entry, hidden: hiddenSet.has(entry.id) };
    }
    const order = prefs?.itemOrder?.[entry.groupLabel];
    const self = (id) => id;
    const orderedIds = placeNew(sortByOrder(entry.itemIds, self, order), entry.itemIds, order, self);
    const items = orderedIds.map((id) => ({
      id,
      label: byId[id].label,
      hidden: hiddenSet.has(id),
    }));
    return {
      ...entry,
      hidden: hiddenSet.has(entry.key),
      items,
    };
  });
}

/**
 * Resolve visible sidebar entries for rendering in the left navigation.
 * Hidden items/groups (and groups with zero visible children) are omitted.
 */
export function resolveVisibleSidebarEntries(groups, byId, sidebarNav, canNavigate = () => true) {
  return resolveEditableSidebarEntries(groups, byId, sidebarNav, canNavigate)
    .filter((entry) => !entry.hidden)
    .map((entry) => {
      if (entry.kind === 'item') return entry;
      const visibleItems = entry.items.filter((it) => !it.hidden);
      if (!visibleItems.length) return null;
      return { ...entry, items: visibleItems };
    })
    .filter(Boolean);
}

/** Move an item inside an array by delta (-1 up, +1 down). */
export function moveEntry(list, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** Read localStorage fallback preference (used before sign-in / offline). */
export function readLocalSidebarNav() {
  try {
    const raw = localStorage.getItem(SIDEBAR_NAV_STORAGE_KEY);
    return raw ? sanitizeSidebarNav(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeLocalSidebarNav(prefs) {
  try {
    if (!prefs) localStorage.removeItem(SIDEBAR_NAV_STORAGE_KEY);
    else localStorage.setItem(SIDEBAR_NAV_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors
  }
}

/** Convert editable state entries back into a minimal saveable sidebarNav object. */
export function entriesToPreference(entries) {
  const order = entries.map((e) => e.key);
  const hidden = [];
  const itemOrder = {};
  for (const e of entries) {
    if (e.hidden) hidden.push(e.key);
    if (e.kind === 'group') {
      itemOrder[e.groupLabel] = e.items.map((it) => it.id);
      for (const it of e.items) {
        if (it.hidden) hidden.push(it.id);
      }
    }
  }
  return { order, hidden, itemOrder };
}
