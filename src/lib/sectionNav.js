// The top bar shown on every section page (F-259): the section title, then every page that lives
// in that section, then any related settings pages on the right. Detail pages (a single deal,
// property, project...) have their own record header instead, so they get no bar.
// Each tab: { id (menu/nav id used for access checks), label, href, sections: route sections it is
// active on, when?(id) optional extra check on the route id }.
// An extra with `sections` only shows on those tabs, so a bar never carries two gears.

export const SECTION_BARS = [
  {
    key: 'deals',
    title: 'Deals',
    tabs: [
      { id: 'deals', label: 'Pipeline', href: '#/deals', sections: ['deals'] },
      { id: 'deal-inbox', label: 'Opportunities', href: '#/deal-inbox', sections: ['deal-inbox'] },
      { id: 'deals', label: 'Buy box & assumptions', href: '#/buy-box', sections: ['buy-box', 'assumptions'] },
      { id: 'deals', label: 'Outreach', href: '#/outreach', sections: ['outreach'], hideWithId: true },
    ],
    extras: [{ label: 'Deal research settings', href: '#/settings/research', ownerOnly: true }],
  },
  {
    key: 'research',
    title: 'Research',
    tabs: [
      { id: 'areas', label: 'Area finder', href: '#/areas', sections: ['areas'] },
      { id: 'rents', label: 'Rents', href: '#/rents', sections: ['rents'] },
    ],
    extras: [],
  },
  {
    key: 'deliver',
    title: 'Deliver',
    tabs: [
      { id: 'projects', label: 'Projects & tasks', href: '#/tasks', sections: ['tasks'] },
      { id: 'projects', label: 'Projects', href: '#/projects', sections: ['projects'] },
      { id: 'recipes', label: 'Recipes', href: '#/recipes', sections: ['recipes', 'engagement', 'call'] },
    ],
    extras: [
      { label: 'Project templates', href: '#/settings/templates', ownerOnly: true, sections: ['tasks', 'projects'] },
      { label: 'Recipe settings', href: '#/settings/recipes', ownerOnly: true, sections: ['recipes', 'engagement', 'call'] },
    ],
  },
  {
    key: 'manage',
    title: 'Portfolio',
    tabs: [{ id: 'portfolio', label: 'Portfolio', href: '#/portfolio', sections: ['portfolio'] }],
    extras: [{ label: 'Rules and thresholds', href: '#/settings/rules', ownerOnly: true }],
  },
  {
    key: 'finance',
    title: 'Finance',
    tabs: [
      { id: 'finance', label: 'Overview', href: '#/finance', sections: ['finance'] },
      { id: 'growth', label: 'Capital & growth', href: '#/growth', sections: ['growth'] },
    ],
    extras: [{ label: 'FreeAgent settings', href: '#/settings/freeagent', ownerOnly: true }],
  },
  {
    key: 'relationships',
    title: 'Relationships',
    tabs: [
      { id: 'contacts', label: 'Contacts', href: '#/contacts', sections: ['contacts'] },
      { id: 'companies', label: 'Companies', href: '#/companies', sections: ['companies'] },
    ],
    extras: [{ label: 'Custom fields', href: '#/settings/fields', ownerOnly: true }],
  },
  {
    key: 'assistant',
    title: 'Assistant',
    tabs: [
      { id: 'chat', label: 'Chat', href: '#/chat', sections: ['chat'] },
      { id: 'ask', label: 'Ask Docs', href: '#/ask', sections: ['ask'] },
      { id: 'workshop', label: 'Agents', href: '#/workshop', sections: ['workshop'] },
      { id: 'workflows', label: 'Workflows', href: '#/workflows', sections: ['workflows'] },
    ],
    extras: [{ label: 'AI and Hermes settings', href: '#/settings/ai', ownerOnly: true }],
  },
  {
    key: 'dashboards',
    title: 'Dashboards',
    tabs: [
      { id: 'dashboards', label: 'Dashboards', href: '#/dashboards', sections: ['dashboards'] },
      { id: 'reports', label: 'Custom reports', href: '#/reports', sections: ['reports'], hideWithId: true },
    ],
    extras: [],
  },
  {
    key: 'email',
    title: 'Email',
    tabs: [{ id: 'email', label: 'Inbox', href: '#/email', sections: ['email'] }],
    extras: [{ label: 'Accounts and rules', href: '#/settings/email', ownerOnly: true }],
  },
  {
    key: 'calls',
    title: 'Calls',
    tabs: [{ id: 'calls', label: 'Call history', href: '#/calls', sections: ['calls'] }],
    extras: [{ label: 'Recipes & calls settings', href: '#/settings/recipes', ownerOnly: true }],
  },
  {
    key: 'calendar',
    title: 'Calendar',
    tabs: [{ id: 'viewings', label: 'Calendar', href: '#/viewings', sections: ['viewings', 'calendar'] }],
    extras: [{ label: 'Calendar settings', href: '#/settings/calendar', ownerOnly: true }],
  },
  {
    key: 'history',
    title: 'History',
    tabs: [{ id: 'history', label: 'Activity', href: '#/history', sections: ['history'] }],
    extras: [],
  },
];

/**
 * The bar for a route, or null when the page has no section bar (Today, Settings and record pages).
 * @param {string} section first route part
 * @param {string|undefined} id second route part
 * @param {{ canNavigate?: (id: string) => boolean, isOwner?: boolean }} [opts]
 */
export function sectionBarFor(section, id, { canNavigate = () => true, isOwner = true } = {}) {
  const key = section || '';
  for (const bar of SECTION_BARS) {
    const active = bar.tabs.find((t) => t.sections.includes(key) && (!t.when || t.when(id)));
    if (!active) continue;
    if (active.hideWithId && id) return null;
    const tabs = bar.tabs.filter((t) => canNavigate(t.id));
    if (!tabs.includes(active)) return null;
    return {
      key: bar.key,
      title: bar.title,
      tabs: tabs.map((t) => ({ label: t.label, href: t.href, active: t === active })),
      extras: bar.extras.filter((x) => (isOwner || !x.ownerOnly) && (!x.sections || x.sections.includes(key))),
    };
  }
  return null;
}
