// Pages and records kept in the menu under Pinned. Saved on the account as [{ path, label }].
export const MAX_PINNED = 12;

/** What is saved, without anything odd or anything this person can't open. */
export function pinnedFor(saved, canOpen = () => true) {
  const seen = new Set();
  return (Array.isArray(saved) ? saved : []).filter((p) => {
    if (typeof p?.path !== 'string' || !/^\/[\w/-]+$/.test(p.path) || typeof p.label !== 'string' || !p.label.trim() || seen.has(p.path)) return false;
    seen.add(p.path);
    return canOpen(p.path);
  }).slice(0, MAX_PINNED);
}

/** Pins it last, or takes it off. */
export function togglePin(pinned, { path, label }) {
  if (pinned.some((p) => p.path === path)) return pinned.filter((p) => p.path !== path);
  return [...pinned, { path, label: label.trim().slice(0, 80) }];
}

const ICONS = { property: 'home', portfolio: 'home', deal: 'star', deals: 'star', contact: 'people', contacts: 'people', company: 'people', companies: 'people', project: 'check', tasks: 'check', finance: 'money', entity: 'shield', email: 'mail', calls: 'phone', viewings: 'calendar' };
export const pinIcon = (path) => ICONS[path.split('/')[1]] || 'file';
