// Shared catalogue and helpers for the customisable mobile bottom navigation bar.
export const DEFAULT_MOBILE_NAV = ['today', 'email', 'portfolio', 'projects', 'finance'];
export const MIN_MOBILE_NAV_ITEMS = 1;
export const MAX_MOBILE_NAV_ITEMS = 5;

export const MOBILE_NAV_CATALOG = [
  { id: 'today', label: 'Today', mobileLabel: 'Today', href: '#/', group: 'Today' },
  { id: 'dashboards', label: 'Dashboards', mobileLabel: 'Dashboards', href: '#/dashboards', group: 'Dashboards' },
  { id: 'reports', label: 'Custom reports', mobileLabel: 'Custom', href: '#/reports', group: 'Dashboards' },
  { id: 'history', label: 'History', mobileLabel: 'History', href: '#/history', group: 'System', ownerOnly: true },
  { id: 'email', label: 'Email', mobileLabel: 'Inbox', href: '#/email', group: 'Inbox' },
  { id: 'calls', label: 'Calls', mobileLabel: 'Calls', href: '#/calls', group: 'Inbox', ownerOnly: true },
  { id: 'scan', label: 'Scans', mobileLabel: 'Scan', href: '#/scan', group: 'Inbox', ownerOnly: true },
  { id: 'deals', label: 'Deals', mobileLabel: 'Deals', href: '#/deals', group: 'Portfolio' },
  { id: 'deal-inbox', label: 'Opportunities', mobileLabel: 'Opps', href: '#/deal-inbox', group: 'Portfolio', ownerOnly: true },
  { id: 'areas', label: 'Research', mobileLabel: 'Research', href: '#/areas', group: 'Portfolio' },
  { id: 'rental-rules', label: 'Rental rules', mobileLabel: 'Rules', href: '#/rental-rules', group: 'Portfolio' },
  { id: 'viewings', label: 'Calendar', mobileLabel: 'Calendar', href: '#/viewings', group: 'Inbox' },
  { id: 'projects', label: 'Projects & Tasks', mobileLabel: 'Work', href: '#/tasks', group: 'Work' },
  { id: 'maintenance', label: 'Maintenance projects', mobileLabel: 'Repairs', href: '#/maintenance', group: 'Work' },
  { id: 'tenant-projects', label: 'Tenant projects', mobileLabel: 'Tenants', href: '#/tenant-projects', group: 'Work' },
  { id: 'portfolio', label: 'Portfolio', mobileLabel: 'Portfolio', href: '#/portfolio', group: 'Portfolio' },
  { id: 'contacts', label: 'Contacts', mobileLabel: 'Contacts', href: '#/contacts', group: 'Contacts' },
  { id: 'lists', label: 'Smart lists', mobileLabel: 'Lists', href: '#/lists', group: 'Contacts', ownerOnly: true },
  { id: 'companies', label: 'Companies', mobileLabel: 'Companies', href: '#/companies', group: 'Contacts' },
  { id: 'owners', label: 'Owners', mobileLabel: 'Owners', href: '#/owners', group: 'Contacts' },
  { id: 'finance', label: 'Finance', mobileLabel: 'Finance', href: '#/finance', group: 'Finance' },
  { id: 'finance-transactions', label: 'Transactions', mobileLabel: 'Money', href: '#/finance/transactions', group: 'Finance' },
  { id: 'finance-reports', label: 'Finance reports', mobileLabel: 'Reports', href: '#/finance/reports', group: 'Finance' },
  { id: 'finance-borrowing', label: 'Borrowing', mobileLabel: 'Borrowing', href: '#/finance/borrowing', group: 'Finance' },
  { id: 'finance-insurance', label: 'Insurance', mobileLabel: 'Insurance', href: '#/finance/insurance', group: 'Finance' },
  { id: 'finance-suppliers', label: 'Agents and invoices', mobileLabel: 'Agents', href: '#/finance/suppliers', group: 'Finance' },
  { id: 'growth', label: 'Capital and growth', mobileLabel: 'Growth', href: '#/growth', group: 'Finance' },
  { id: 'chat', label: 'Chat', mobileLabel: 'Chat', href: '#/chat', group: 'Ask' },
  { id: 'ask', label: 'Search documents', mobileLabel: 'Documents', href: '#/ask', group: 'Ask' },
  { id: 'recipes', label: 'Recipes', mobileLabel: 'Recipes', href: '#/recipes', group: 'Automations', ownerOnly: true },
  { id: 'workflows', label: 'n8n', mobileLabel: 'n8n', href: '#/workflows', group: 'Automations', ownerOnly: true },
  { id: 'workshop', label: 'Agents', mobileLabel: 'Agents', href: '#/workshop', group: 'Automations', ownerOnly: true },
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
