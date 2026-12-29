// The Settings menu: six headings, with the pages of the one you are in open under it. On a computer it takes the
// place of the main side menu while you are in Settings; on a phone it is the first page of Settings.
// Anything about servers, keys and other programs goes under Advanced.
export const SETTINGS_GROUPS = [
  { label: 'You and your team', hint: 'Sign-in, look, alerts and who has access', items: [
    { id: 'account', label: 'My account' },
    { id: 'appearance', label: 'Appearance' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'users', label: 'People and access', admin: true },
  ] },
  { label: 'Connections, email and files', hint: 'What NectarOS is joined to, mailboxes, Google and where files are kept', items: [
    { id: 'connections', label: 'Connections' },
    { id: 'email', label: 'Email' },
    { id: 'calendar', label: 'Calendar' },
    { id: 'drive', label: 'Files and scans' },
  ] },
  { label: 'Properties and money', hint: 'Rules and limits for each part of the app, and FreeAgent', items: [
    { id: 'portfolio', label: 'Portfolio' },
    { id: 'deals', label: 'Deals' },
    { id: 'work', label: 'Work' },
    { id: 'finance', label: 'Finance and FreeAgent' },
  ] },
  { label: 'Fields, lists and templates', hint: 'What each record holds, and what projects start with', items: [
    { id: 'fields', label: 'Custom fields' },
    { id: 'lists', label: 'Lists' },
    { id: 'templates', label: 'Project templates' },
  ] },
  { label: 'AI and automation', hint: 'The assistant, what runs by itself, and calls', items: [
    { id: 'sending', label: 'Message approval' },
    { id: 'ai', label: 'AI and Hermes' },
    { id: 'autopilot', label: 'Autopilot & rules' },
    { id: 'agents', label: 'Agents' },
    { id: 'recipes', label: 'Recipes & calls' },
  ] },
  { label: 'Advanced', hint: 'Server, backups, web address and other programs', items: [
    { id: 'server', label: 'Server, data and import' },
    { id: 'domain', label: 'Domain' },
    { id: 'workflows', label: 'n8n' },
    { id: 'mcp', label: 'Outside agents' },
    { id: 'enhancements', label: 'Enhancements' },
  ] },
];

// Old links open the page the setting is on now. Rules and thresholds was split up (decision 215).
const ALIASES = { workshop: 'agents', n8n: 'workflows', hermes: 'ai', assistant: 'ai', import: 'server', automations: 'autopilot', 'property-data': 'deals', research: 'deals', freeagent: 'finance', rules: 'portfolio' };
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
