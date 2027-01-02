// Where every page lives: six places for the work itself, then people, automations and data. Ask is a
// button on every page, so it has no place in the menu.
// The sidebar, phone menu, bottom bar, section bars and breadcrumbs all follow this one list.
export const DESTINATIONS = [
  { label: null, ids: ['today'] },
  { label: 'Inbox', ids: ['email', 'whatsapp', 'calls', 'scan'] },
  { label: null, ids: ['viewings'] },
  { label: 'Portfolio', ids: ['portfolio', 'rental-rules', 'owners', 'strategy'] },
  { label: 'Opportunities', ids: ['deal-inbox', 'areas'] },
  { label: null, ids: ['deals'] },
  { label: 'Work', ids: ['projects', 'tenant-projects', 'maintenance'] },
  { label: 'Finance', ids: ['finance', 'finance-transactions', 'finance-suppliers', 'finance-invoices', 'finance-borrowing', 'finance-reports'] },
  { label: 'Contacts', ids: ['contacts', 'tenants', 'lists', 'companies'] },
  { label: 'Automations', ids: ['recipes', 'one-shots','queue','workshop','data-automation','tables'], secondary: true },
  { label: null, ids: ['dashboards'], secondary: true },
];

/** Pages reached from inside another one count as that page. */
const PART_OF = {
  rents: 'areas', reports: 'dashboards', growth: 'finance-borrowing',
  call: 'one-shots', engagement: 'recipes',
};

/** The page in the menu that this one belongs to. */
export const menuPage = (id) => PART_OF[id] || id;

/** The destination a page belongs to, or null for Today, Dashboards, Ask, History and Settings. */
export function destinationOf(id) {
  return DESTINATIONS.find((d) => d.label && d.ids.includes(menuPage(id))) || null;
}

/**
 * Which bottom bar button to light up. A page without its own button lights the first button
 * from the same destination.
 */
export function activeTab(tabIds, active) {
  if (tabIds.includes(active)) return active;
  if (tabIds.includes(menuPage(active))) return menuPage(active);
  const home = destinationOf(active);
  return home ? tabIds.find((id) => destinationOf(id) === home) || null : null;
}

// Menus people arranged before: which pages a group that has gone held.
export const EARLIER_GROUPS = {
  Deals: ['deals','deal-inbox','areas'],
  Data: ['tables','data-automation'],
  Research: ['areas'],
  Deliver: ['projects', 'recipes'],
  Manage: ['portfolio'],
  Relationships: ['contacts', 'companies'],
  Assistant: [], // n8n and Agents, now in Settings
};
