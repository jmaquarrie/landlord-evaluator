// The record types the generic API serves. Adding a table = add a migration + an entry here.
//   path      URL segment under /api
//   table     Postgres table
//   columns   writable columns (id, created_at, updated_at are managed by the server)
//   json      jsonb columns (sent to Postgres as JSON text)
//   arrays    text[] columns
//   custom    record_type for field_definitions when the table has a `custom` column
//   required  columns needed on create
//   search    columns matched by ?q=
//   ownedBy   'entity' when the row carries entity_id + property_id that must agree
//   ownershipDate  column holding the date ownership is checked on (default: today)
//   scope     how rows map to an entity for access control (see access.js)
//   beforeWrite(db, row, before)  fills in derived values before saving
import { addMonths, setting } from './settings.js';
import { OWNED_RECORDS } from '../../../src/lib/recordOwners.js';
import { licenceEnds } from '../../../src/lib/areaRules.js';
import { postcodeSector } from '../../../src/lib/evidence.js';

// Compliance: when a check was done, the next one is due after the rule's interval
// (Settings > compliance_rules), unless a due date was given.
async function complianceDue(db, row, before = {}) {
  const merged = { ...before, ...row };
  // A new "last done" date means the certificate arrived: back to ok unless told otherwise.
  if (row.last_done && row.last_done !== before.last_done && (row.status === undefined || row.status === before.status) && ['missing', 'requested'].includes(before.status)) row = { ...row, status: 'ok' };
  if (!row.last_done || row.next_due) return row;
  const rules = (await setting(db, 'compliance_rules')) || [];
  const rule = rules.find((x) => x.key === merged.rule_key);
  // A licence runs for its area's term, and no longer than the council's scheme.
  const area = rule?.area && merged.area_id && ((await setting(db, 'area_rules')) || []).find((a) => a.id === merged.area_id);
  if (area) return { ...row, next_due: licenceEnds(row.last_done, area) };
  if (!rule?.intervalMonths) return row;
  return { ...row, next_due: addMonths(row.last_done, rule.intervalMonths) };
}

export const FEEDBACK_STATUSES = ['open', 'uat', 'done', 'dropped'];

// These state transitions are handled by dedicated routes. Generic record
// edits must not bypass job leases or owner review.
export const ENGAGEMENT_RESOURCES = {
 plans:{table:'engagement_plans',scope:'owner'},
 templates:{table:'engagement_templates',scope:'owner'},
};

export const MAIL_SYNC_RESOURCE = { table:'mail_sync_runs', scope:'owner' };
export const WORKSHOP_RESOURCE = { table: 'workshop_agents', scope: 'owner' };

export const RECIPE_RESOURCES = {
  recipes: { table: 'recipes', scope: 'owner' },
  runs: { table: 'recipe_runs', scope: 'owner' },
  stepRuns: { table: 'recipe_step_runs', scope: 'owner' },
  calls: { table: 'call_records', scope: 'owner' },
};

export const RESEARCH_RESOURCES = {
  searches: { table: 'deal_searches', scope: 'owner' },
  runs: { table: 'deal_search_runs', scope: 'owner' },
  inbox: { table: 'deal_candidates', scope: 'owner' },
};

export const RESOURCES = {
  people: {
    scope: 'shared-read',
    table: 'people',
    columns: ['name', 'email', 'phone', 'notes', 'custom', 'other_income'],
    ownerOnlyColumns: ['other_income'],
    json: ['custom'],
    custom: 'person',
    required: ['name'],
    search: ['name', 'email'],
  },
  entities: {
    scope: { self: true },
    table: 'entities',
    columns: ['name', 'kind', 'color', 'company_number', 'freeagent_account', 'married_couple', 'notes', 'custom', 'archived_at',
      'accounts_due', 'confirmation_due', 'company_status', 'admin_checked_at', 'cash_balance', 'cash_balance_on'],
    json: ['custom'],
    custom: 'entity',
    required: ['name', 'kind'],
    search: ['name', 'company_number'],
  },
  'entity-shares': {
    scope: { col: 'entity_id' },
    table: 'entity_shares',
    columns: ['entity_id', 'person_id', 'share', 'kind', 'effective_from', 'effective_to', 'form17_signed_on', 'notes'],
    required: ['entity_id', 'person_id', 'share', 'effective_from'],
  },
  properties: {
    scope: { col: 'entity_id' },
    table: 'properties',
    columns: ['entity_id', 'name', 'address', 'postcode', 'uprn', 'nation', 'tenure', 'status', 'acquired_on', 'letting_agent_id', 'custom', 'purchase_price', 'purchase_costs', 'strategy', 'beds', 'freeagent_ref', 'calendar_target', 'photo_id',
      'property_type', 'bathrooms', 'receptions', 'floor_area', 'furnishing', 'parking', 'outside_space', 'council_tax_band'],
    json: ['custom'],
    custom: 'property',
    required: ['entity_id', 'name'],
    search: ['name', 'address', 'postcode'],
  },
  'property-ownership': {
    scope: { col: 'entity_id' },
    table: 'property_ownership',
    columns: ['property_id', 'entity_id', 'owned_from', 'owned_to'],
    required: ['property_id', 'entity_id', 'owned_from'],
    noUpdatedAt: true,
  },
  deals: {
    // The deal JSON includes raw appraisal inputs, notes and owner income.
    scope: 'owner',
    table: 'deals',
    columns: ['entity_id', 'property_id', 'stage', 'data', 'custom'],
    json: ['data', 'custom'],
    custom: 'deal',
    ownedBy: 'entity',
  },
  companies: {
    scope: 'shared',
    table: 'companies',
    columns: ['name', 'kind', 'website', 'email', 'phone', 'address', 'notes', 'tags', 'custom'],
    softDelete: true,
    json: ['custom'],
    arrays: ['tags'],
    custom: 'company',
    required: ['name'],
    search: ['name', 'kind', 'website', 'email', 'phone', 'address'],
  },
  contacts: {
    scope: 'shared',
    table: 'contacts',
    columns: ['kind', 'name', 'company', 'company_id', 'email', 'phone', 'trades', 'tags', 'core_team', 'custom', 'follow_up_days', 'next_follow_up_on', 'do_not_call', 'preferred_channel', 'notes'],
    softDelete: true, // DELETE archives (deleted_at); purged after settings.archive.contactDays
    json: ['custom'],
    arrays: ['trades', 'tags'],
    custom: 'contact',
    required: ['name'],
    search: ['name', 'company', 'email', 'phone'],
  },
  viewings: {
    scope: 'owner',
    table: 'viewings',
    columns: ['deal_id', 'property_id', 'title', 'address', 'postcode', 'scheduled_for', 'end_at', 'event_type', 'calendar_target', 'external_event_id', 'source', 'status', 'checklist', 'notes', 'contact_id', 'company_id', 'entity_id', 'all_day', 'custom'],
    json: ['checklist', 'custom'],
    required: ['title', 'scheduled_for'],
    search: ['title', 'address', 'postcode', 'notes'],
  },
  'record-links': {
    scope: 'linked',
    table: 'record_links',
    columns: ['contact_id', 'record_type', 'record_id', 'role'],
    required: ['contact_id', 'record_type', 'record_id'],
  },
  projects: {
    scope: { col: 'entity_id' },
    table: 'projects', softDelete: true,
    columns: ['entity_id', 'property_id', 'deal_id', 'name', 'template_id', 'stage', 'data', 'custom'],
    json: ['data', 'custom'],
    custom: 'project',
    required: ['name'],
    search: ['name'],
    ownedBy: 'entity',
  },
  tasks: {
    scope: { via: 'projects', col: 'project_id' },
    table: 'tasks',
    columns: ['project_id', 'name', 'stage', 'owner_contact_id', 'depends_on', 'offset_days', 'start_on', 'due_on', 'done_at', 'data',
      'parent_id', 'work_state', 'priority', 'description', 'tags', 'checklist', 'fix_notes'],
    json: ['data', 'checklist', 'plan_location'],
    arrays: ['depends_on', 'tags'],
    required: ['project_id', 'name'],
    search: ['name'],
  },
  loans: {
    scope: { col: 'entity_id' },
    table: 'loans',
    columns: ['entity_id', 'property_id', 'lender', 'product', 'balance', 'rate', 'rate_type', 'fixed_until', 'term_end', 'erc', 'personal_guarantee_by', 'notes', 'custom',
      'repayment_type', 'monthly_payment', 'revert_rate', 'original_balance', 'balance_as_of', 'term_months', 'erc_percent', 'erc_until'],
    json: ['custom'],
    arrays: ['personal_guarantee_by'],
    custom: 'loan',
    required: ['lender'],
    search: ['lender', 'product'],
    ownedBy: 'entity',
  },
  insurance: {
    scope: { col: 'entity_id' },
    table: 'insurance_policies',
    columns: ['entity_id', 'property_id', 'insurer', 'policy_number', 'renews_on', 'sum_insured', 'rebuild_cost', 'premium', 'notes', 'custom'],
    json: ['custom'],
    custom: 'insurance',
    required: ['insurer'],
    search: ['insurer', 'policy_number'],
    ownedBy: 'entity',
  },
  compliance: {
    scope: { via: 'properties', col: 'property_id' },
    table: 'compliance_items',
    columns: ['property_id', 'rule_key', 'last_done', 'next_due', 'status', 'notes', 'cost', 'reference', 'area_id'],
    beforeWrite: complianceDue,
    required: ['property_id', 'rule_key'],
  },
  'project-budget': {
    scope: { via: 'projects', col: 'project_id' },
    table: 'project_budget_lines',
    columns: ['project_id', 'category', 'description', 'amount', 'capital_or_revenue', 'position'],
    required: ['project_id', 'category', 'amount'],
  },
  valuations: {
    scope: { via: 'properties', col: 'property_id' },
    table: 'valuations',
    columns: ['property_id', 'valued_on', 'amount', 'source', 'notes'],
    required: ['property_id', 'valued_on', 'amount'],
  },
  'lived-in-periods': {
    scope: { via: 'properties', col: 'property_id' },
    table: 'lived_in_periods',
    columns: ['property_id', 'person_id', 'moved_in', 'moved_out', 'notes'],
    required: ['property_id', 'moved_in'],
    validate: (row) => (row.moved_in && row.moved_out && row.moved_out <= row.moved_in ? 'The date you moved out must be after the date you moved in' : null),
  },
  'property-visits': {
    scope: { via: 'properties', col: 'property_id' },
    table: 'property_visits',
    columns: ['property_id', 'visited_on', 'notes'],
    required: ['property_id', 'visited_on'],
  },
  'service-charges': {
    scope: { via: 'properties', col: 'property_id' },
    table: 'service_charges',
    columns: ['property_id', 'charged_by', 'kind', 'reference', 'amount', 'period_from', 'period_to', 'due_on', 'paid_on', 'notes'],
    required: ['property_id', 'charged_by', 'amount'],
    search: ['charged_by', 'reference'],
    validate(row) {
      if (row.amount !== undefined && !(Number(row.amount) >= 0)) return 'Enter the amount as a number of pounds';
      if (row.period_from && row.period_to && row.period_to < row.period_from) return 'The period ends before it starts';
      return null;
    },
  },
  tenancies: {
    scope: { via: 'properties', col: 'property_id' },
    table: 'tenancies',
    columns: ['property_id', 'tenants', 'status', 'start_on', 'fixed_term_end', 'ended_on', 'rent', 'rent_frequency', 'rent_due_day',
      'deposit', 'deposit_scheme', 'deposit_ref', 'deposit_protected_on', 'prescribed_info_on', 'how_to_rent_on', 'terms_given_on', 'agent_contact_id', 'notes', 'custom'],
    json: ['custom'],
    arrays: ['tenants'],
    custom: 'tenancy',
    required: ['property_id'],
    search: ['deposit_ref', 'notes'],
  },
  feedback: {
    scope: 'owner',
    table: 'feedback',
    columns: ['page', 'page_title', 'route', 'context', 'body', 'status', 'uat_result', 'uat_comment'],
    validate: (row) => (row.status !== undefined && !FEEDBACK_STATUSES.includes(row.status) ? `status must be one of ${FEEDBACK_STATUSES.join(', ')}` : null),
    required: ['page', 'body'],
    search: ['body', 'page_title', 'context'],
  },
  goals: {
    scope: 'owner',
    table: 'goals',
    columns: ['label', 'metric', 'target', 'start_value', 'start_on', 'target_on', 'entity_id', 'notes', 'archived'],
    required: ['label', 'metric', 'target', 'target_on'],
  },
  'outreach-campaigns': {
    scope: 'owner',
    table: 'outreach_campaigns',
    columns: ['name', 'letter', 'notes', 'archived'],
    required: ['name'],
    search: ['name'],
  },
  'outreach-targets': {
    scope: 'owner',
    table: 'outreach_targets',
    columns: ['campaign_id', 'address', 'postcode', 'owner_name', 'contact_id', 'deal_id', 'status', 'sends', 'sent_on', 'follow_up_on', 'notes'],
    required: ['campaign_id', 'address'],
    search: ['address', 'postcode', 'owner_name'],
    beforeWrite: async (db, row) => (row.postcode ? { ...row, postcode: String(row.postcode).toUpperCase().trim() } : row),
  },
  'rent-comparables': {
    scope: 'owner',
    table: 'rent_comparables',
    columns: ['source', 'url', 'address', 'postcode', 'sector', 'beds', 'property_type', 'rent_monthly', 'seen_on', 'let_agreed', 'notes'],
    required: ['rent_monthly'],
    search: ['address', 'postcode'],
    beforeWrite: async (db, row) => (row.postcode ? { ...row, postcode: String(row.postcode).toUpperCase(), sector: postcodeSector(row.postcode) } : row),
  },
  'contact-activities': {
    scope: 'shared',
    table: 'contact_activities',
    columns: ['contact_id', 'kind', 'direction', 'happened_at', 'summary', 'deal_id', 'property_id', 'created_by'],
    required: ['contact_id', 'summary'],
    search: ['summary'],
  },
  ledger: {
    scope: { col: 'entity_id' },
    table: 'ledger_lines',
    columns: ['entity_id', 'property_id', 'project_id', 'date', 'amount', 'category', 'capital_or_revenue', 'source', 'external_ref', 'description', 'custom'],
    json: ['custom'],
    custom: 'ledger',
    required: ['date', 'amount', 'category'],
    search: ['description', 'category'],
    ownedBy: 'entity',
    ownershipDate: 'date',
  },
  // ---------- Configuration (Settings) ----------
  'field-definitions': {
    scope: 'config',
    table: 'field_definitions',
    columns: ['record_type', 'key', 'label', 'type', 'options', 'required', 'position', 'archived', 'starred'],
    json: ['options'],
    required: ['record_type', 'key', 'label', 'type'],
    validate(row) {
      if (row.key !== undefined && !/^[a-z_][a-z0-9_]*$/.test(row.key)) {
        return 'key must be lower_snake_case (letters, digits, underscores)';
      }
      if (row.record_type !== undefined && !RECORD_TYPES.includes(row.record_type)) {
        return `record_type must be one of: ${RECORD_TYPES.join(', ')}`;
      }
      return null;
    },
  },
  pipelines: {
    scope: 'config',
    table: 'pipelines',
    columns: ['record_type', 'name', 'stages', 'is_default'],
    json: ['stages'],
    required: ['record_type', 'name'],
  },
  'automation-rules': {
    scope: 'config',
    table: 'automation_rules',
    columns: ['name', 'trigger', 'conditions', 'action', 'needs_approval', 'enabled'],
    json: ['conditions', 'action'],
    required: ['name', 'trigger'],
  },
};

// Whose record it is (domain/recordOwners.js). The same column on each of them.
for (const path of OWNED_RECORDS) RESOURCES[path].columns.push('owner_user_id');

/** Record type (singular, as used by custom fields and attachments) -> resource path. */
export const RECORD_TYPE_PATHS = {
  person: 'people',
  entity: 'entities',
  property: 'properties',
  deal: 'deals',
  contact: 'contacts',
  company: 'companies',
  viewing: 'viewings',
  project: 'projects',
  task: 'tasks',
  loan: 'loans',
  insurance: 'insurance',
  ledger: 'ledger',
  compliance: 'compliance',
  tenancy: 'tenancies',
  service_charge: 'service-charges',
};

/** Record types that can hold attachments and custom fields (used by Settings and uploads). */
export const RECORD_TYPES = [
  'person', 'entity', 'property', 'deal', 'contact', 'company', 'viewing', 'project', 'task', 'loan', 'insurance', 'ledger', 'compliance', 'tenancy', 'service_charge',
];
