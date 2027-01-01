// What a manager may ask the server for. An owner switches areas on for them (src/lib/areas.js).
//
// Inside an area a manager can do what an owner can, so their `access` has isOwner: true. That is only
// safe because every request of theirs comes through managerMay() first, and an address no rule names is
// refused. A new route needs a line in RULES: server/test/managers.test.js lists any that have none.
//   'own'      theirs: their account, alerts, and shared lists every page needs
//   'owner'    never for a manager: settings, keys, people, and anything that reads across every area
//   'email'    an area. ['work', 'deals'] means either
//   (req, db, can) => boolean   when it depends on the record
import { RECORD_TYPE_PATHS } from './resources.js';

export const can = (access, area) => !access?.manager || access.areas.has(area);

/** The area each kind of record is in (paths in resources.js). */
export const RESOURCE_AREA = {
  people: 'owners', entities: 'owners', 'entity-shares': 'owners', 'property-ownership': 'owners',
  properties: 'properties', compliance: 'properties', 'property-visits': 'properties', tenancies: 'properties',
  deals: 'deals', 'outreach-campaigns': 'deals', 'outreach-targets': 'deals', 'rent-comparables': 'deals',
  contacts: 'contacts', companies: 'contacts', 'contact-activities': 'contacts', viewings: 'calendar',
  projects: 'work', tasks: 'work', 'project-budget': 'work',
  loans: 'finance', insurance: 'finance', valuations: 'finance', 'lived-in-periods': 'finance', 'service-charges': 'finance', ledger: 'finance', goals: 'finance',
};
// Other pages need the names of these to label things, so anyone may list them. What else is on them goes in redact().
const NAMED = ['entities', 'properties', 'contacts', 'companies'];
const OTHER_TYPES = { email: 'email', call: 'calls', capture: 'scans', statement: 'finance', recipe: 'recipes', recipe_run: 'recipes', candidate: 'deals', sales_invoice: 'finance' };
export const typeArea = (type) => RESOURCE_AREA[RECORD_TYPE_PATHS[type] || type] || OTHER_TYPES[type] || 'owner-only';

const APPROVAL_AREA = { email: 'email', message: 'email', ledger: 'finance', freeagent: 'finance', payment: 'finance', task: 'work', call: 'calls', recipe: 'recipes' };
/** The area a decision is about, from what it would do. */
export function approvalArea(a) {
  if (['engagement', 'workshop_agent'].includes(a.record_type)) return 'owner-only';
  if (['record_change', 'page_change'].includes(a.payload?.action)) return typeArea(a.payload.type || a.record_type);
  return APPROVAL_AREA[a.kind] || typeArea(a.record_type);
}

/** The area of each thing a custom report can be about, or can join to. By table, because that is what is read. */
const TABLE_AREA = {
  deals: 'deals', deal_candidates: 'deals', outreach_campaigns: 'deals', outreach_targets: 'deals', rent_comparables: 'deals',
  contacts: 'contacts', companies: 'contacts', contact_activities: 'contacts', viewings: 'calendar',
  properties: 'properties', tenancies: 'properties', compliance_items: 'properties', entities: 'owners', people: 'owners',
  projects: 'work', tasks: 'work', project_budget_lines: 'work', valuations: 'finance', insurance_policies: 'finance',
  ledger_lines: 'finance', loans: 'finance', invoices: 'finance', goals: 'finance',
  call_records: 'calls', emails: 'email', recipes: 'recipes', recipe_runs: 'recipes',
};
export const canReport = (access, table) => can(access, TABLE_AREA[table] || 'owner-only');

const attachment = async (req, db, may) => {
  let type = req.params.recordType;
  if (!type) type = (await db.query('SELECT record_type FROM attachments WHERE id = $1', [req.params.id])).rows[0]?.record_type;
  return may(typeArea(type));
};
const approval = async (req, db, may) => {
  const a = (await db.query('SELECT kind, record_type, payload FROM approvals WHERE id = $1', [req.params.id])).rows[0];
  return Boolean(a) && may(approvalArea(a));
};
const record = (req, db, may) => {
  const { type } = req.params;
  if (req.method === 'GET' && (NAMED.includes(type) || ['field-definitions', 'pipelines'].includes(type))) return true;
  if (type === 'record-links') return ['contacts', 'work', 'properties', 'deals'].some(may);
  return may(RESOURCE_AREA[type] || 'owner-only');
};

const both = (...areas) => (_req, _db, may) => areas.every(may);
const PLACE = ['properties', 'deals'];
// First match wins. [methods or null for all, address, who]
const RULES = [
  // Their own account, and what every page needs
  ['GET', /^\/api\/today\/briefing$/, 'finance'],
  [null, /^\/api\/(auth|notifications|brief|push|today|events|health|record-names|voice|saved-views|pages-in-use)(\/|$)/, 'own'],
  [null, /^\/api\/public\/(sign|share)(\/|$)/, 'own'],
  // Which area each request or link needs is checked again in domain/signing.js and domain/shareLinks.js.
  [null, /^\/api\/signing(\/|$)/, ['properties', 'finance']],
  [null, /^\/api\/share-links(\/|$)/, ['finance', 'deals', 'properties']],
  ['GET', /^\/api\/record-owners$/, 'own'],
  ['PUT', /^\/api\/record-owners\/:kind\/:id$/, 'recipes'],
  ['GET', /^\/api\/(config\/(lists|settings|templates)|documents\/config|investor\/search|companies-house\/config)(\/|$)/, 'own'],
  ['POST', /^\/api\/logs$/, 'own'],
  [null, /^\/api\/attachments\/:recordType\/:recordId\/drive$/, 'owner'], // the picker shows the owner's whole Google Drive
  [null, /^\/api\/attachments\//, attachment],
  ['GET', /^\/api\/approvals$/, 'own'], // listed by area in redact()
  [null, /^\/api\/approvals\/:id\/(snooze|form|form\/suggest|decide)$/, approval],

  ['GET', /^\/api\/message-approval$/, 'own'], // whether Send sends or asks first
  [null, /^\/api\/(message-approval|recipes\/:id\/send-override)$/, 'owner'],

  // Settings, keys, people, other systems, and pages that read across every area
  [null, /^\/api\/(users|domain|config|autopilot|maestro|google|mcp|connections|server-watch|protection|storage|logs|audit|history|feedback|portals|chasers|agent|ai\/(budget|allowance|usage)|import|data-automation|queue|documents|digest|digest\.txt|dev|approvals|automation-rules)(\/|$)/, 'owner'],
  [null, /^\/api\/settings\/(triage|limits|call-routine|kill-switch|providers|incoming-calls)$/, 'owner'],
  ['PUT', /^\/api\/settings\/direct-calls$/, 'owner'],
  [null, /^\/api\/(settings\/)?incoming-calls(\/|$)/, 'owner'], // the owner's own number only rings the owner
  [null, /^\/api\/calendar\/(link|rotate|google|n8n-sync|sync-payload|feed)(\/|$)/, 'owner'],
  [null, /^\/api\/freeagent\/(connect|callback|categories\/map)$/, 'owner'],
  ['DELETE', /^\/api\/freeagent\/:entityId$/, 'owner'],
  [null, /^\/api\/(area\/epc-key|companies-house\/key|area\/rents\/import|recipes\/settings|recipes\/marketplace\/:key\/install)(\/|$)/, 'owner'],
  [null, /^\/api\/(email\/(intake|n8n-ingest|outbox\/claim)|intake\/email|intake\/listings|intake\/rents|companies-house\/refresh|agent-watch\/draft)$/, 'owner'],
  [null, /^\/api\/recipes\/webhooks\//, 'owner'],

  ['GET', /^\/api\/hermes\/agents$/, 'recipes'],
  [null, /^\/api\/hermes(\/|$)/, 'owner'],
  // An email or call can be turned into something in another area, which takes both.
  ['POST', /^\/api\/email\/:id\/(task|maintenance)$/, both('email', 'work')],
  ['POST', /^\/api\/email\/:id\/(extract-invoice|confirm-invoice|extract-statement)$/, both('email', 'finance')],
  [null, /^\/api\/email\/(:id\/contact|capture-contact)$/, both('email', 'contacts')],
  ['POST', /^\/api\/calls\/:id\/task$/, both('calls', 'work')],
  [null, /^\/api\/email(\/|$)/, 'email'],
  [null, /^\/api\/whatsapp\/(webhook|intake|config)(\/|$)/, 'owner'],
  [null, /^\/api\/whatsapp(\/|$)/, 'email'],
  [null, /^\/api\/(calls|direct-calls|settings\/direct-calls)(\/|$)/, 'calls'],
  [null, /^\/api\/(calendar|viewings\/:id\/reply)(\/|$)/, 'calendar'],
  [null, /^\/api\/(captures|share-target)(\/|$)/, 'scans'],

  [null, /^\/api\/properties\/:id\/(area-data|local-rents)$/, PLACE],
  [null, /^\/api\/properties\/:id\/(sell-vs-hold|advice)$/, 'finance'],
  [null, /^\/api\/properties\/:id\/hpi-estimate(\/save)?$/, ['finance', 'properties']],
  ['GET', /^\/api\/loans\/:id\/schedule$/, 'finance'],
  [null, /^\/api\/properties\/:id\/transfer$/, 'owners'],
  [null, /^\/api\/properties\/:id\/floor-plan\/tasks/, both('properties', 'work')],
  ['GET', /^\/api\/projects\/:id\/review$/, both('work', 'finance')], // what the property cost and is worth
  [null, /^\/api\/(properties\/:id\/|rental-rules)/, 'properties'],
  [null, /^\/api\/(state|deals|research|outreach|rent-estimate|which-entity|refurb|intake\/listings\/match|ai\/listing-contact)(\/|$)/, 'deals'],
  [null, /^\/api\/(area|area-flags)(\/|$)/, PLACE],
  [null, /^\/api\/(maintenance|projects\/(:id\/(budget|review)|from-template)|tasks\/|recipes\/project-description)/, 'work'],
  [null, /^\/api\/(contacts\/|follow-ups|ai\/scan-contact)/, 'contacts'],
  [null, /^\/api\/entities\/:id\/(companies-house|ownership)$/, 'owners'],
  ['POST', /^\/api\/investor\/(start|complete)$/, ['finance', 'deals']],
  [null, /^\/api\/investor\/history\/:id$/, 'owner'], // everything that happened at a property
  ['GET', /^\/api\/reports\/(vacancies|rent-position)$/, ['finance', 'properties']],
  // Whose bank details an invoice shows is the owner's to change.
  ['PUT', /^\/api\/invoicing\/senders$/, 'owner'],
  [null, /^\/api\/(invoicing|freeagent|reports|report-builder|review|statements|ledger|lender-pack|investor|goals\/progress|metrics|advice|agent-watch|strategy)(\/|$)/, 'finance'],
  [null, /^\/api\/rent-ledger(\/|$)/, ['finance', 'properties']],
  [null, /^\/api\/steps-taken\/:type\/:id$/, (req, db, may) => may('recipes') && may(typeArea(req.params.type))],
  [null, /^\/api\/(recipes|runs|tables|today-notices|engagement)(\/|$)/, 'recipes'],

  // The records themselves
  [null, /^\/api\/:type(\/:id(\/restore)?)?$/, record],
];

/** Who a route is for, or undefined when no rule names it. */
export const ruleFor = (method, url) => RULES.find(([methods, re]) => (!methods || methods === (method === 'HEAD' ? 'GET' : method)) && re.test(url))?.[2];

/** Whether a manager may make this request. Runs once, before the route does. */
export async function managerMay(db, req) {
  const rule = ruleFor(req.method, req.routeOptions?.url || '');
  const may = (area) => can(req.access, area);
  if (rule === 'own') return true;
  if (!rule || rule === 'owner') return false;
  if (typeof rule === 'function') return rule(req, db, may);
  return [rule].flat().some(may);
}

// ----- What a record shows someone without its area -----
const LABELS = {
  entities: ['id', 'name', 'kind', 'color', 'archived_at'],
  properties: ['id', 'name', 'entity_id', 'address', 'postcode', 'status'],
  contacts: ['id', 'name', 'kind', 'company', 'company_id', 'trades', 'core_team', 'deleted_at'],
  companies: ['id', 'name', 'kind', 'deleted_at'],
};
const PRICES = ['purchase_price', 'purchase_costs', 'freeagent_ref'];
const NAME_AREA = { entity: null, property: null, project: 'work', contact: 'contacts', company: 'contacts', deal: 'deals', recipe: 'recipes' };
const without = (row, keys) => Object.fromEntries(Object.entries(row).filter(([k]) => !keys.includes(k)));
const each = (data, fn) => (Array.isArray(data) ? data.map(fn) : data && typeof data === 'object' ? fn(data) : data);

/** Takes out of a reply what this manager has no area for. */
export function redact(req, data, { ownerSettings = [] } = {}) {
  const may = (area) => can(req.access, area);
  const url = req.routeOptions?.url || '';
  const type = req.params?.type;
  if (/^\/api\/:type/.test(url) && LABELS[type]) {
    if (!may(RESOURCE_AREA[type])) return each(data, (row) => Object.fromEntries(LABELS[type].filter((k) => k in row).map((k) => [k, row[k]])));
    if (type === 'properties' && !may('finance')) return each(data, (row) => without(row, PRICES));
  }
  if (url === '/api/email/:id' && data?.email) {
    return {
      ...data,
      records: (data.records || []).filter((r) => may(typeArea(r.type))),
      ...(!may('finance') && { invoices: [] }),
      ...(!may('work') && { maintenance: { ...data.maintenance, projects: [], suggestions: [] } }),
    };
  }
  if (url === '/api/email/property-options' && !may('deals')) return { ...data, deals: [], candidates: [] };
  if (url === '/api/properties/:id/floor-plan' && req.method === 'GET' && !may('work')) {
    return { ...data, tasks: [], jobs: [], projects: [], repairs: data.repairs.map((r) => without(r, ['task_id', 'project_id'])) };
  }
  if (url === '/api/record-names') return data.filter((r) => r.type in NAME_AREA && (!NAME_AREA[r.type] || may(NAME_AREA[r.type])));
  if (url === '/api/approvals') return data.filter((a) => may(approvalArea(a)));
  if (url === '/api/config/settings') return Array.isArray(data) ? data.filter((r) => !ownerSettings.includes(r.key)) : without(data, ownerSettings);
  if (url === '/api/investor/search') return data.filter((r) => may(/^\/email\//.test(r.path) ? 'email' : /^\/deal-inbox\//.test(r.path) ? 'deals' : typeArea(r.record_type)));
  return data;
}

/** A form fills in what it was shown. Prices that were left out must not come back as blanks and wipe the real ones. */
export function dropHidden(req) {
  if (req.routeOptions?.url === '/api/email/:id' && !can(req.access, 'work')) delete req.body?.linkProject;
  if (req.params?.type === 'properties' && req.body && typeof req.body === 'object' && !can(req.access, 'finance')) for (const k of PRICES) delete req.body[k];
}
