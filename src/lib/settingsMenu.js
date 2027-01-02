// The Settings menu: six headings, with the pages of the one you are in open under it. On a computer it takes the
// place of the main side menu while you are in Settings; on a phone it is the first page of Settings.
// Anything about servers, keys and other programs goes under Advanced.
export const SETTINGS_GROUPS = [
  { label: 'Personal', hint: 'Sign-in, display and alerts', items: [
    { id: 'account', label: 'My account' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'notifications', label: 'Notifications' },
  ] },
  { label: 'Workspace', hint: 'Access, records and reusable templates', items: [
    { id: 'users', label: 'People and access', admin: true },
    { id: 'fields', label: 'Custom fields' },
    { id: 'lists', label: 'Lists' },
    { id: 'templates', label: 'Project templates' },
  ] },
  { label: 'Property management', hint: 'Property, deal, finance and task defaults', items: [
    { id: 'portfolio', label: 'Portfolio' },
    { id: 'deals', label: 'Deals' },
    { id: 'work', label: 'Work' },
    { id: 'finance', label: 'Finance and FreeAgent' },
  ] },
  { label: 'Integrations', hint: 'Accounts, communications and files', items: [
    { id: 'connections', label: 'Connected services' },
    { id: 'email', label: 'Email' },
    { id: 'calendar', label: 'Calendar' },
    { id: 'recipes', label: 'Phone and messaging' },
    { id: 'drive', label: 'Files and scans' },
  ] },
  { label: 'AI and automation', hint: 'Agents, schedules, spending and approvals', items: [
    { id: 'ai', label: 'Maestro and AI providers' },
    { id: 'usage', label: 'Usage and spending' },
    { id: 'autopilot', label: 'Automation rules' },
    { id: 'sending', label: 'Approvals and safety' },
  ] },
  { label: 'Advanced', hint: 'Diagnostics, hosting and developer tools', items: [
    { id: 'health', label: 'System health' },
    { id: 'server', label: 'Server, data and import' },
    { id: 'domain', label: 'Web address' },
    { id: 'workflows', label: 'n8n' },
    { id: 'mcp', label: 'External AI access' },
    { id: 'enhancements', label: 'Feedback and enhancements' },
  ] },
];

// Old links open the page the setting is on now. Rules and thresholds was split up (decision 215).
const ALIASES = { workshop: 'ai', n8n: 'workflows', hermes: 'ai', assistant: 'ai', import: 'server', automations: 'autopilot', 'property-data': 'deals', research: 'deals', freeagent: 'finance', rules: 'portfolio' };
const IDS = SETTINGS_GROUPS.flatMap((g) => g.items.map((s) => s.id));

const MINE = [{ ...SETTINGS_GROUPS[0], label: 'You', items: SETTINGS_GROUPS[0].items.filter((s) => !s.admin) }];

/** Everything is the owner's except the pages about whoever is signed in. */
export const settingsGroups = (isAdmin = true) => (isAdmin ? SETTINGS_GROUPS : MINE);

/** The settings page an address opens. Anything unknown opens your own account. */
export function settingsSection(id, isAdmin = true) {
  const wanted = ALIASES[id] || id;
  if (!isAdmin) return MINE[0].items.some((s) => s.id === wanted) ? wanted : 'account';
  return IDS.includes(wanted) ? wanted : 'account';
}

// Each existing URL stays searchable and opens its own editor. Only its parent needs a menu entry.
const hubs = [
  ['account'], ['appearance'], ['notifications'],
  ['users'], ['fields','lists','templates'],
  ['portfolio','work'],['deals'],['finance'],
  ['connections','email','calendar','recipes','drive'],
  ['ai','usage'],['autopilot','sending'],
  ['health','server','domain','workflows','mcp','enhancements'],
];
const labels={fields:'Customisation',portfolio:'Portfolio and work',ai:'Maestro',autopilot:'Automation and approvals',health:'System administration'};
export const settingsParent = id => hubs.find(ids=>ids.includes(id))?.[0] || id;
export function settingsNavigation(admin) {
  return settingsGroups(admin).map(g=>({...g,items:g.items.filter(s=>settingsParent(s.id)===s.id)
    .map(s=>({...s,label:labels[s.id]||s.label}))}));
}
export function settingsSiblings(active) {
  const ids=hubs.find(ids=>ids.includes(active)) || [];
  const pages=SETTINGS_GROUPS.flatMap(g=>g.items);
  return ids.map(id=>pages.find(p=>p.id===id));
}
