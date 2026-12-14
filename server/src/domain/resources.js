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
export const RESOURCES = {
  people: {
    table: 'people',
    columns: ['name', 'email', 'phone', 'notes', 'custom'],
    json: ['custom'],
    custom: 'person',
    required: ['name'],
    search: ['name', 'email'],
  },
  entities: {
    table: 'entities',
    columns: ['name', 'kind', 'color', 'company_number', 'freeagent_account', 'married_couple', 'notes', 'custom', 'archived_at'],
    json: ['custom'],
    custom: 'entity',
    required: ['name', 'kind'],
    search: ['name', 'company_number'],
  },
  'entity-shares': {
    table: 'entity_shares',
    columns: ['entity_id', 'person_id', 'share', 'kind', 'effective_from', 'effective_to', 'form17_signed_on', 'notes'],
    required: ['entity_id', 'person_id', 'share', 'effective_from'],
  },
  properties: {
    table: 'properties',
    columns: ['entity_id', 'name', 'address', 'postcode', 'uprn', 'nation', 'tenure', 'status', 'acquired_on', 'letting_agent_id', 'custom'],
    json: ['custom'],
    custom: 'property',
    required: ['entity_id', 'name'],
    search: ['name', 'address', 'postcode'],
  },
  'property-ownership': {
    table: 'property_ownership',
    columns: ['property_id', 'entity_id', 'owned_from', 'owned_to'],
    required: ['property_id', 'entity_id', 'owned_from'],
    noUpdatedAt: true,
  },
  deals: {
    table: 'deals',
    columns: ['entity_id', 'property_id', 'stage', 'data', 'custom'],
    json: ['data', 'custom'],
    custom: 'deal',
    ownedBy: 'entity',
  },
  contacts: {
    table: 'contacts',
    columns: ['kind', 'name', 'company', 'email', 'phone', 'trades', 'tags', 'core_team', 'custom'],
    json: ['custom'],
    arrays: ['trades', 'tags'],
    custom: 'contact',
    required: ['name'],
    search: ['name', 'company', 'email', 'phone'],
  },
  'record-links': {
    table: 'record_links',
    columns: ['contact_id', 'record_type', 'record_id', 'role'],
    required: ['contact_id', 'record_type', 'record_id'],
  },
  projects: {
    table: 'projects',
    columns: ['entity_id', 'property_id', 'deal_id', 'name', 'template_id', 'stage', 'data', 'custom'],
    json: ['data', 'custom'],
    custom: 'project',
    required: ['name'],
    search: ['name'],
    ownedBy: 'entity',
  },
  tasks: {
    table: 'tasks',
    columns: ['project_id', 'name', 'stage', 'owner_contact_id', 'depends_on', 'offset_days', 'due_on', 'done_at', 'data'],
    json: ['data'],
    arrays: ['depends_on'],
    required: ['project_id', 'name'],
    search: ['name'],
  },
  loans: {
    table: 'loans',
    columns: ['entity_id', 'property_id', 'lender', 'product', 'balance', 'rate', 'rate_type', 'fixed_until', 'term_end', 'erc', 'personal_guarantee_by', 'notes', 'custom'],
    json: ['custom'],
    arrays: ['personal_guarantee_by'],
    custom: 'loan',
    required: ['lender'],
    search: ['lender', 'product'],
    ownedBy: 'entity',
  },
  insurance: {
    table: 'insurance_policies',
    columns: ['entity_id', 'property_id', 'insurer', 'policy_number', 'renews_on', 'sum_insured', 'rebuild_cost', 'premium', 'notes', 'custom'],
    json: ['custom'],
    custom: 'insurance',
    required: ['insurer'],
    search: ['insurer', 'policy_number'],
    ownedBy: 'entity',
  },
  compliance: {
    table: 'compliance_items',
    columns: ['property_id', 'rule_key', 'last_done', 'next_due', 'status', 'notes'],
    required: ['property_id', 'rule_key'],
  },
  ledger: {
    table: 'ledger_lines',
    columns: ['entity_id', 'property_id', 'date', 'amount', 'category', 'capital_or_revenue', 'source', 'external_ref', 'description', 'custom'],
    json: ['custom'],
    custom: 'ledger',
    required: ['date', 'amount', 'category'],
    search: ['description', 'category'],
    ownedBy: 'entity',
    ownershipDate: 'date',
  },
  // ---------- Configuration (Settings) ----------
  'field-definitions': {
    table: 'field_definitions',
    columns: ['record_type', 'key', 'label', 'type', 'options', 'required', 'position', 'archived'],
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
    table: 'pipelines',
    columns: ['record_type', 'name', 'stages', 'is_default'],
    json: ['stages'],
    required: ['record_type', 'name'],
  },
  'automation-rules': {
    table: 'automation_rules',
    columns: ['name', 'trigger', 'conditions', 'action', 'needs_approval', 'enabled'],
    json: ['conditions', 'action'],
    required: ['name', 'trigger'],
  },
};

/** Record types that can hold attachments and custom fields (used by Settings and uploads). */
export const RECORD_TYPES = [
  'person', 'entity', 'property', 'deal', 'contact', 'project', 'task', 'loan', 'insurance', 'ledger', 'compliance',
];
