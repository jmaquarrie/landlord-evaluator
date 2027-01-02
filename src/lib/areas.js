// The parts of the app an owner can switch on for a manager (Settings > People and access). The menus,
// Today, the bell and the server's own checks (server/src/domain/areaRules.js) all follow this list.
// A manager works on every owner's records. A member is the other way round: chosen owners, read or edit.
//   pages  menu pages (src/lib/destinations.js) the area opens
export const AREAS = [
  { id: 'email', group: 'Inbox', label: 'Email', hint: 'Every inbox, and sending', pages: ['email', 'whatsapp'] },
  { id: 'calls', group: 'Inbox', label: 'Calls', hint: 'Calls, recordings and ringing people', pages: ['calls'] },
  { id: 'calendar', group: 'Inbox', label: 'Calendar and viewings', pages: ['viewings'] },
  { id: 'scans', group: 'Inbox', label: 'Scans', hint: 'Photos and papers waiting to be filed', pages: ['scan'] },
  { id: 'properties', group: 'Property', label: 'Properties and tenancies', hint: 'Rents, certificates, documents and rental rules', pages: ['portfolio', 'rental-rules'] },
  { id: 'work', group: 'Property', label: 'Projects, tasks and repairs', hint: 'With their budgets', pages: ['projects', 'tenant-projects', 'maintenance'] },
  { id: 'deals', group: 'Property', label: 'Deals and research', hint: 'Deals include your buying assumptions', pages: ['deals', 'deal-inbox', 'areas', 'rents'] },
  { id: 'contacts', group: 'People', label: 'Contacts and companies', pages: ['contacts', 'tenants', 'companies'] },
  { id: 'owners', group: 'People', label: 'Owners', hint: 'Who owns what, and their other income', pages: ['owners'] },
  { id: 'finance', group: 'Money', label: 'Finance and reports', hint: 'Mortgages, insurance, transactions, the strategy planner and dashboards, which name owners, projects and deals',
    pages: ['finance', 'finance-transactions', 'finance-suppliers', 'finance-invoices', 'finance-borrowing', 'finance-reports', 'strategy', 'dashboards', 'reports'] },
  { id: 'recipes', group: 'Automations', label: 'Recipes, one-shots and tables', hint: 'A recipe can read any record, send email and place calls', pages: ['recipes', 'one-shots', 'call', 'engagement', 'tables'] },
];

export const AREA_IDS = AREAS.map((a) => a.id);
export const AREA_GROUPS = [...new Set(AREAS.map((a) => a.group))].map((label) => ({ label, areas: AREAS.filter((a) => a.group === label) }));
const PAGE_AREA = Object.fromEntries(AREAS.flatMap((a) => a.pages.map((p) => [p, a.id])));

/** Pages every signed-in person has. Settings shows only their own account to anyone but an owner. */
const EVERYONE = new Set(['today', 'settings']);
/** Pages a member can do nothing on, so they aren't offered. */
const NOT_FOR_MEMBERS = new Set(['engagement', 'recipes', 'one-shots', 'call', 'calls', 'history', 'scan', 'deal-inbox', 'lists', 'email', 'whatsapp', 'deals', 'viewings', 'chat', 'marketplace', 'workshop', 'tables', 'data-automation', 'queue', 'strategy']);

/**
 * May this person open a menu page? `who` is { role, areas }. Pages in no area (History, Chat,
 * Search documents, Smart lists, Data automation, the Marketplace) reach across everything, so only an
 * owner has them.
 */
export function canOpenPage(who, page) {
  if (who.role === 'owner' || EVERYONE.has(page)) return true;
  if (who.role === 'manager') return Boolean(PAGE_AREA[page]) && who.areas.includes(PAGE_AREA[page]);
  return !NOT_FOR_MEMBERS.has(page);
}

/** The area each kind of alert belongs to. A kind that isn't here is for owners. */
const ALERT_AREA = {
  email_urgent: 'email', email_attention: 'email', email_reminder: 'email', email_new: 'email', email_unsent: 'email',
  whatsapp_new: 'email', call_action: 'calls', call_transcript: 'calls', call_new: 'calls', sms_new: 'calls',
  task_due: 'work', maintenance: 'work', viewing_upcoming: 'calendar', follow_up: 'contacts', compliance: 'properties',
  rental_rule: 'properties', empty_visit: 'properties', payment_missing: 'finance', statement_draft: 'finance', agent_watch: 'finance',
  scan: 'scans', recipe_attention: 'recipes', opportunity_new: 'deals',
};
const RENEWAL_AREA = { loan: 'finance', insurance: 'finance', entity: 'owners', tenancy: 'properties' };

/** Does this person get this kind of alert? `recordType` tells renewals apart. `can(area)` says what they have. */
export function getsAlert(can, type, recordType = null) {
  if (type === 'approval') return true; // each one is checked by what it would do
  if (type !== 'renewal_due') return can(ALERT_AREA[type] || 'owner-only');
  return recordType ? can(RENEWAL_AREA[recordType] || 'owner-only') : Object.values(RENEWAL_AREA).some(can);
}

const BOX_AREA = { inbox: 'email', whatsapp: 'email', deals: 'deals', properties: 'properties', compliance: 'properties', tenancies: 'properties', tasks: 'work', contacts: 'contacts', loans: 'finance', insurance: 'finance', profit: 'finance', recipes: 'recipes' };
/** The area a figure box on Today (src/lib/todayBoxes.js) counts. */
export const boxArea = (id) => (id === 'deals:viewings' ? 'calendar' : BOX_AREA[String(id).split(':')[0]] || 'owner-only');
