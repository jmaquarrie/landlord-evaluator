// The Settings menu. On a computer it takes the place of the main side menu while you are in Settings;
// on a phone it is the picker at the top of the page.
export const SETTINGS_GROUPS = [
  { label: 'You', items: [{ id: 'account', label: 'My account' }, { id: 'appearance', label: 'Appearance' }, { id: 'notifications', label: 'Notifications' }] },
  { label: 'Connections', items: [
    { id: 'domain', label: 'Domain' },
    { id: 'email', label: 'Email' },
    { id: 'ai', label: 'AI and Hermes' },
    { id: 'freeagent', label: 'FreeAgent' },
    { id: 'drive', label: 'Google Drive' },
    { id: 'calendar', label: 'Calendar' },
    { id: 'research', label: 'Deal research & data' },
  ] },
  { label: 'Workspace', items: [
    { id: 'fields', label: 'Custom fields' },
    { id: 'lists', label: 'Lists' },
    { id: 'templates', label: 'Project templates' },
    { id: 'rules', label: 'Rules and thresholds' },
  ] },
  { label: 'Automation', items: [
    { id: 'autopilot', label: 'Autopilot & rules' },
    { id: 'agents', label: 'Agents' },
    { id: 'workflows', label: 'n8n' },
    { id: 'recipes', label: 'Recipes & calls' },
  ] },
  { label: 'Admin', items: [
    { id: 'server', label: 'Server, data and import' },
    { id: 'users', label: 'People and access' },
    { id: 'mcp', label: 'Outside agents' },
    { id: 'enhancements', label: 'Enhancements' },
  ] },
];

// Old links (#/settings/ai, /assistant, /import, /automations, /property-data) open the merged page.
const ALIASES = { workshop: 'agents', n8n: 'workflows', hermes: 'ai', assistant: 'ai', import: 'server', automations: 'autopilot', 'property-data': 'research' };
const IDS = SETTINGS_GROUPS.flatMap((g) => g.items.map((s) => s.id));

/** Everything is the owner's except the first group, which is about whoever is signed in. */
export const settingsGroups = (isAdmin = true) => (isAdmin ? SETTINGS_GROUPS : SETTINGS_GROUPS.slice(0, 1));

/** The settings page an address opens. Anything unknown opens the server page, or your own account. */
export function settingsSection(id, isAdmin = true) {
  const wanted = ALIASES[id] || id;
  if (!isAdmin) return SETTINGS_GROUPS[0].items.some((s) => s.id === wanted) ? wanted : 'account';
  return IDS.includes(wanted) ? wanted : 'server';
}
