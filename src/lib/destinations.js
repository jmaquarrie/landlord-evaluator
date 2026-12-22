// Where every page lives: five places for the work itself, then people and the assistant.
// The sidebar, phone menu, bottom bar, section bars and breadcrumbs all follow this one list.
export const DESTINATIONS = [
  { label: null, ids: ['today'] },
  { label: 'Inbox', ids: ['email', 'calls', 'scan'] },
  { label: 'Portfolio', ids: ['portfolio', 'deals', 'deal-inbox', 'areas', 'rents', 'rental-rules'] },
  { label: 'Work', ids: ['projects', 'viewings', 'recipes'] },
  { label: 'Finance', ids: ['finance', 'growth', 'dashboards'] },
  { label: 'Contacts', ids: ['contacts', 'companies'], secondary: true },
  { label: 'Assistant', ids: ['chat', 'ask', 'workshop', 'workflows'], secondary: true },
];

/** Pages reached from inside another one count as that page. */
const PART_OF = { reports: 'dashboards' };

/** The destination a page belongs to, or null for Today, History and Settings. */
export function destinationOf(id) {
  return DESTINATIONS.find((d) => d.label && d.ids.includes(PART_OF[id] || id)) || null;
}

/**
 * Which bottom bar button to light up. A page without its own button lights the first button
 * from the same destination.
 */
export function activeTab(tabIds, active) {
  if (tabIds.includes(active)) return active;
  const home = destinationOf(active);
  return home ? tabIds.find((id) => home.ids.includes(id)) || null : null;
}

// Menus people arranged before the five destinations: which pages a hidden group held.
export const EARLIER_GROUPS = {
  Deals: ['deals', 'deal-inbox'],
  Research: ['areas', 'rents'],
  Deliver: ['projects', 'recipes'],
  Manage: ['portfolio'],
  Relationships: ['contacts', 'companies'],
};
