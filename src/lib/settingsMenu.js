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
    { id: 'research', label: 'Deal research' },
    { id: 'property-data', label: 'Property data' },
  ] },
  { label: 'Workspace', items: [
    { id: 'fields', label: 'Custom fields' },
    { id: 'lists', label: 'Lists' },
    { id: 'templates', label: 'Project templates' },
    { id: 'rules', label: 'Rules and thresholds' },
  ] },
  { label: 'Automation', items: [
    { id: 'autopilot', label: 'Autopilot & Google' },
    { id: 'automations', label: 'Automations' },
    { id: 'workflows', label: 'Workflows' },
    { id: 'recipes', label: 'Recipes & calls' },
  ] },
  { label: 'Admin', items: [
    { id: 'server', label: 'Server, data and import' },
    { id: 'users', label: 'People and access' },
    { id: 'mcp', label: 'Outside agents' },
    { id: 'enhancements', label: 'Enhancements' },
  ] },
];

// Old links (#/settings/ai, /assistant, /import) open the merged page.
const ALIASES = { hermes: 'ai', assistant: 'ai', import: 'server' };
const IDS = SETTINGS_GROUPS.flatMap((g) => g.items.map((s) => s.id));

/** The settings page an address opens. Anything unknown opens the server page. */
export function settingsSection(id) {
  const wanted = ALIASES[id] || id;
  return IDS.includes(wanted) ? wanted : 'server';
}
