// Shared catalogue and helpers for the customisable mobile bottom navigation bar.
export const DEFAULT_MOBILE_NAV = ['today', 'deals', 'projects', 'contacts'];
export const MIN_MOBILE_NAV_ITEMS = 1;
export const MAX_MOBILE_NAV_ITEMS = 5;

export const MOBILE_NAV_CATALOG = [
  { id: 'today', label: 'Today', mobileLabel: 'Today', href: '#/', group: 'Core' },
  { id: 'dashboards', label: 'Dashboards', mobileLabel: 'Dashboards', href: '#/dashboards', group: 'Core' },
  { id: 'reports', label: 'Reports', mobileLabel: 'Reports', href: '#/reports', group: 'Core' },
  { id: 'history', label: 'History', mobileLabel: 'History', href: '#/history', group: 'Core', ownerOnly: true },
  { id: 'email', label: 'Email', mobileLabel: 'Email', href: '#/email', group: 'Core' },
  { id: 'calls', label: 'Calls', mobileLabel: 'Calls', href: '#/calls', group: 'Core', ownerOnly: true },
  { id: 'deals', label: 'Deals', mobileLabel: 'Deals', href: '#/deals', group: 'Deals' },
  { id: 'deal-inbox', label: 'Opportunities', mobileLabel: 'Opps', href: '#/deal-inbox', group: 'Deals' },
  { id: 'viewings', label: 'Calendar', mobileLabel: 'Calendar', href: '#/viewings', group: 'Deals' },
  { id: 'projects', label: 'Projects & Tasks', mobileLabel: 'Projects', href: '#/tasks', group: 'Deliver' },
  { id: 'portfolio', label: 'Portfolio', mobileLabel: 'Portfolio', href: '#/portfolio', group: 'Manage' },
  { id: 'contacts', label: 'Contacts', mobileLabel: 'Contacts', href: '#/contacts', group: 'Relationships' },
  { id: 'companies', label: 'Companies', mobileLabel: 'Companies', href: '#/companies', group: 'Relationships' },
  { id: 'finance', label: 'Finance', mobileLabel: 'Finance', href: '#/finance', group: 'Finance' },
  { id: 'growth', label: 'Capital & growth', mobileLabel: 'Growth', href: '#/growth', group: 'Finance' },
  { id: 'chat', label: 'Chat', mobileLabel: 'Chat', href: '#/chat', group: 'Assistant' },
  { id: 'ask', label: 'Ask Docs', mobileLabel: 'Ask Docs', href: '#/ask', group: 'Assistant' },
  { id: 'recipes', label: 'Recipes', mobileLabel: 'Recipes', href: '#/recipes', group: 'Sales', ownerOnly: true },
  { id: 'workflows', label: 'Workflows', mobileLabel: 'Workflows', href: '#/workflows', group: 'Sales', ownerOnly: true },
  { id: 'workshop', label: 'Agents', mobileLabel: 'Agents', href: '#/workshop', group: 'Assistant', ownerOnly: true },
  { id: 'settings', label: 'Settings', mobileLabel: 'Settings', href: '#/settings', group: 'System' },
];

export const MOBILE_NAV_BY_ID = Object.fromEntries(MOBILE_NAV_CATALOG.map((item) => [item.id, item]));

export function availableMobileNavItems(isOwner = true, availableIds = null) {
  return MOBILE_NAV_CATALOG.filter((item) => {
    if (item.ownerOnly && !isOwner) return false;
    if (availableIds && !availableIds.has(item.id)) return false;
    return true;
  });
}

export function resolveMobileNavIds(savedIds, { isOwner = true, availableIds = null } = {}) {
  const allowed = new Set(availableMobileNavItems(isOwner, availableIds).map((item) => item.id));
  const list = Array.isArray(savedIds) ? savedIds : [];
  const seen = new Set();
  const out = [];
  for (const id of list) {
    if (typeof id === 'string' && allowed.has(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
      if (out.length >= MAX_MOBILE_NAV_ITEMS) break;
    }
  }
  if (out.length) return out;
  const fallback = DEFAULT_MOBILE_NAV.filter((id) => allowed.has(id));
  return fallback.length ? fallback : [...allowed].slice(0, 4);
}
