import { isGridSize } from '../../../src/lib/reportWidths.js';
// HubSpot-style cross-object Custom Report Builder engine.
// Supports every NectarOS object type, dynamic custom fields (field_definitions),
// safe LEFT JOIN associations, typed filtering, date bucketing, multi-metric
// aggregation, pivot cross-tabs, detail table rows, CSV export, and dashboard pinning.
import { badRequest, notFound } from './errors.js';
import { newId, today } from './ids.js';
import { FULL_ACCESS, forbidden, requireOwner } from './access.js';
import { can, canReport } from './areaRules.js';
import { reportCard } from '../../../src/lib/todayCards.js';
import { booksWhere } from './ledgerPolicy.js';
import { audit } from './audit.js';

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NUM_RE = '^-?[0-9]+(\\.[0-9]+)?$';

const safeNum = (textExpr) => `CASE WHEN (${textExpr}) ~ '${NUM_RE}' THEN (${textExpr})::numeric ELSE NULL END`;

const CHART_TYPES = new Set(['bar', 'hbar', 'stacked_bar', 'line', 'area', 'donut', 'kpi', 'table', 'pivot']);
const AGGS = new Set(['count', 'count_distinct', 'sum', 'avg', 'min', 'max']);
const DATE_BUCKETS = new Set(['none', 'day', 'week', 'month', 'quarter', 'year']);
const DATE_PRESETS = new Set([
  'all_time',
  'last_7_days',
  'last_30_days',
  'last_90_days',
  'this_month',
  'last_month',
  'this_quarter',
  'this_year',
  'uk_tax_year',
  'custom',
]);

const OPERATORS_BY_TYPE = {
  text: [
    { id: 'eq', label: 'is' },
    { id: 'neq', label: 'is not' },
    { id: 'contains', label: 'contains' },
    { id: 'not_contains', label: 'does not contain' },
    { id: 'starts_with', label: 'starts with' },
    { id: 'in', label: 'is any of' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
  select: [
    { id: 'eq', label: 'is' },
    { id: 'neq', label: 'is not' },
    { id: 'in', label: 'is any of' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
  number: [
    { id: 'eq', label: 'equals' },
    { id: 'neq', label: 'not equal to' },
    { id: 'gt', label: 'greater than' },
    { id: 'gte', label: 'at least' },
    { id: 'lt', label: 'less than' },
    { id: 'lte', label: 'at most' },
    { id: 'between', label: 'between' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
  currency: [
    { id: 'eq', label: 'equals' },
    { id: 'neq', label: 'not equal to' },
    { id: 'gt', label: 'greater than' },
    { id: 'gte', label: 'at least' },
    { id: 'lt', label: 'less than' },
    { id: 'lte', label: 'at most' },
    { id: 'between', label: 'between' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
  percent: [
    { id: 'eq', label: 'equals' },
    { id: 'neq', label: 'not equal to' },
    { id: 'gt', label: 'greater than' },
    { id: 'gte', label: 'at least' },
    { id: 'lt', label: 'less than' },
    { id: 'lte', label: 'at most' },
    { id: 'between', label: 'between' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
  date: [
    { id: 'eq', label: 'is on' },
    { id: 'gt', label: 'is after' },
    { id: 'gte', label: 'on or after' },
    { id: 'lt', label: 'is before' },
    { id: 'lte', label: 'on or before' },
    { id: 'between', label: 'between' },
    { id: 'has_passed', label: 'has passed' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
  boolean: [
    { id: 'is_true', label: 'is yes / true' },
    { id: 'is_false', label: 'is no / false' },
    { id: 'is_empty', label: 'is empty' },
  ],
  array: [
    { id: 'array_contains', label: 'includes' },
    { id: 'is_empty', label: 'is empty' },
    { id: 'is_not_empty', label: 'is not empty' },
  ],
};

// Reusable safe LEFT JOIN definitions attached to object types.
const ASSOC_DEFS = {
  entity: {
    alias: 'assoc_entity',
    table: 'entities',
    label: 'Entity',
    scope: { self: true },
    fields: [
      { key: 'entity.name', label: 'Entity name', type: 'text', sql: 'assoc_entity.name' },
      { key: 'entity.kind', label: 'Entity kind', type: 'select', sql: 'assoc_entity.kind' },
      { key: 'entity.company_status', label: 'Company status', type: 'text', sql: 'assoc_entity.company_status' },
    ],
  },
  property: {
    alias: 'assoc_property',
    table: 'properties',
    label: 'Property',
    scope: { col: 'entity_id' },
    fields: [
      { key: 'property.name', label: 'Property name', type: 'text', sql: 'assoc_property.name' },
      { key: 'property.postcode', label: 'Property postcode', type: 'text', sql: 'assoc_property.postcode' },
      { key: 'property.status', label: 'Property status', type: 'select', sql: 'assoc_property.status' },
      { key: 'property.strategy', label: 'Property strategy', type: 'select', sql: 'assoc_property.strategy' },
      { key: 'property.nation', label: 'Property nation', type: 'select', sql: 'assoc_property.nation' },
      { key: 'property.tenure', label: 'Property tenure', type: 'select', sql: 'assoc_property.tenure' },
      { key: 'property.purchase_price', label: 'Property purchase price', type: 'currency', sql: 'assoc_property.purchase_price' },
    ],
  },
  project: {
    alias: 'assoc_project',
    table: 'projects',
    label: 'Project',
    scope: { col: 'entity_id' },
    fields: [
      { key: 'project.name', label: 'Project name', type: 'text', sql: 'assoc_project.name' },
      { key: 'project.stage', label: 'Project stage', type: 'select', sql: 'assoc_project.stage' },
    ],
  },
  deal: {
    alias: 'assoc_deal',
    table: 'deals',
    label: 'Deal',
    scope: 'owner',
    fields: [
      { key: 'deal.stage', label: 'Deal stage', type: 'select', sql: 'assoc_deal.stage' },
      { key: 'deal.strategy', label: 'Deal strategy', type: 'select', sql: "assoc_deal.data->>'strategy'" },
      { key: 'deal.address', label: 'Deal address', type: 'text', sql: "assoc_deal.data->>'address'" },
    ],
  },
  contact: {
    alias: 'assoc_contact',
    table: 'contacts',
    label: 'Contact',
    scope: 'shared',
    fields: [
      { key: 'contact.name', label: 'Contact name', type: 'text', sql: 'assoc_contact.name' },
      { key: 'contact.kind', label: 'Contact kind', type: 'select', sql: 'assoc_contact.kind' },
      { key: 'contact.company', label: 'Contact company text', type: 'text', sql: 'assoc_contact.company' },
    ],
  },
  company: {
    alias: 'assoc_company',
    table: 'companies',
    label: 'Company',
    scope: 'shared',
    fields: [
      { key: 'company.name', label: 'Company name', type: 'text', sql: 'assoc_company.name' },
      { key: 'company.kind', label: 'Company kind', type: 'select', sql: 'assoc_company.kind' },
    ],
  },
  campaign: {
    alias: 'assoc_campaign',
    table: 'outreach_campaigns',
    label: 'Campaign',
    scope: 'owner',
    fields: [
      { key: 'campaign.name', label: 'Campaign name', type: 'text', sql: 'assoc_campaign.name' },
    ],
  },
  recipe: {
    alias: 'assoc_recipe',
    table: 'recipes',
    label: 'Recipe',
    scope: 'owner',
    fields: [
      { key: 'recipe.name', label: 'Recipe name', type: 'text', sql: 'assoc_recipe.name' },
      { key: 'recipe.is_one_shot', label: 'Is one-shot', type: 'boolean', sql: 'assoc_recipe.is_one_shot' },
    ],
  },
};

const f = (key, label, type, sql, extra = {}) => ({ key, label, type, sql, ...extra });

// Complete NectarOS cross-object catalog.
export const REPORT_OBJECTS = {
  deals: {
    id: 'deals',
    label: 'Deals',
    group: 'CRM & Pipeline',
    table: 'deals',
    scope: 'owner',
    entityCol: 'base.entity_id',
    customType: 'deal',
    defaultDate: 'created_at',
    recordHref: '#/deal/{id}',
    primaryField: 'address',
    fields: [
      f('id', 'Deal ID', 'text', 'base.id'),
      f('address', 'Address', 'text', "COALESCE(NULLIF(base.data->>'address',''), base.id)"),
      f('postcode', 'Postcode', 'text', "base.data->>'postcode'"),
      f('stage', 'Stage', 'select', 'base.stage'),
      f('strategy', 'Strategy', 'select', "base.data->>'strategy'"),
      f('source', 'Source', 'select', "base.data->>'source'"),
      f('property_type', 'Property type', 'select', "base.data->>'propertyType'"),
      f('tenure', 'Tenure', 'select', "base.data->>'tenure'"),
      f('asking_price', 'Asking price', 'currency', safeNum("base.data->>'askingPrice'")),
      f('purchase_price', 'Purchase price', 'currency', safeNum("base.data->>'purchasePrice'")),
      f('refurb_cost', 'Refurb budget', 'currency', safeNum("base.data->>'refurb'")),
      f('target_rent', 'Target rent (pcm)', 'currency', safeNum("base.data->>'targetRent'")),
      f('beds', 'Bedrooms', 'number', safeNum("base.data->>'beds'")),
      f('score', 'Deal score', 'number', safeNum("base.data->>'score'")),
      f('sample', 'Is sample', 'boolean', "CASE WHEN base.data->>'sample' = 'true' THEN true ELSE false END"),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [
      { key: 'entity', on: 'assoc_entity.id = base.entity_id' },
      { key: 'property', on: "assoc_property.id = COALESCE(base.property_id, base.data->>'propertyId')" },
    ],
  },
  deal_candidates: {
    id: 'deal_candidates',
    label: 'Opportunities',
    group: 'CRM & Pipeline',
    table: 'deal_candidates',
    scope: 'owner',
    customType: null,
    defaultDate: 'first_seen_at',
    recordHref: '#/deal-inbox/{id}',
    primaryField: 'title',
    fields: [
      f('id', 'Opportunity ID', 'text', 'base.id'),
      f('title', 'Title / Address', 'text', "COALESCE(NULLIF(base.listing->>'address',''), NULLIF(base.listing->>'title',''), base.id)"),
      f('status', 'Status', 'select', 'base.status'),
      f('postcode', 'Postcode', 'text', "base.listing->>'postcode'"),
      f('source', 'Portal / Source', 'select', "base.listing->>'source'"),
      f('property_type', 'Property type', 'select', "base.listing->>'propertyType'"),
      f('price', 'Listing price', 'currency', safeNum("base.listing->>'price'")),
      f('beds', 'Bedrooms', 'number', safeNum("base.listing->>'beds'")),
      f('first_seen_at', 'First seen', 'date', 'base.first_seen_at'),
      f('last_seen_at', 'Last seen', 'date', 'base.last_seen_at'),
    ],
    joins: [{ key: 'deal', on: 'assoc_deal.id = base.deal_id' }],
  },
  contacts: {
    id: 'contacts',
    label: 'Contacts',
    group: 'CRM & Pipeline',
    table: 'contacts',
    scope: 'shared',
    softDelete: true,
    customType: 'contact',
    defaultDate: 'created_at',
    recordHref: '#/contact/{id}',
    primaryField: 'name',
    fields: [
      f('id', 'Contact ID', 'text', 'base.id'),
      f('name', 'Name', 'text', 'base.name'),
      f('kind', 'Kind', 'select', 'base.kind'),
      f('company_text', 'Company (text)', 'text', 'base.company'),
      f('email', 'Email', 'text', 'base.email'),
      f('phone', 'Phone', 'text', 'base.phone'),
      f('trades', 'Trades', 'array', 'base.trades'),
      f('tags', 'Tags', 'array', 'base.tags'),
      f('core_team', 'Core team', 'boolean', 'base.core_team'),
      f('do_not_call', 'Do not call', 'boolean', 'base.do_not_call'),
      f('preferred_channel', 'Preferred channel', 'select', 'base.preferred_channel'),
      f('follow_up_days', 'Follow-up cadence (days)', 'number', 'base.follow_up_days'),
      f('next_follow_up_on', 'Next follow-up', 'date', 'base.next_follow_up_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [{ key: 'company', on: 'assoc_company.id = base.company_id' }],
  },
  companies: {
    id: 'companies',
    label: 'Companies',
    group: 'CRM & Pipeline',
    table: 'companies',
    scope: 'shared',
    softDelete: true,
    customType: 'company',
    defaultDate: 'created_at',
    recordHref: '#/company/{id}',
    primaryField: 'name',
    fields: [
      f('id', 'Company ID', 'text', 'base.id'),
      f('name', 'Name', 'text', 'base.name'),
      f('kind', 'Kind', 'select', 'base.kind'),
      f('email', 'Email', 'text', 'base.email'),
      f('phone', 'Phone', 'text', 'base.phone'),
      f('website', 'Website', 'text', 'base.website'),
      f('address', 'Address', 'text', 'base.address'),
      f('tags', 'Tags', 'array', 'base.tags'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [],
  },
  viewings: {
    id: 'viewings',
    label: 'Viewings & Calendar',
    group: 'CRM & Pipeline',
    table: 'viewings',
    scope: 'owner',
    customType: 'viewing',
    defaultDate: 'scheduled_for',
    recordHref: '#/viewings/{id}',
    primaryField: 'title',
    fields: [
      f('id', 'Viewing ID', 'text', 'base.id'),
      f('title', 'Title', 'text', 'base.title'),
      f('event_type', 'Event type', 'select', 'base.event_type'),
      f('status', 'Status', 'select', 'base.status'),
      f('source', 'Source', 'select', 'base.source'),
      f('address', 'Address', 'text', 'base.address'),
      f('postcode', 'Postcode', 'text', 'base.postcode'),
      f('calendar_target', 'Calendar target', 'select', 'base.calendar_target'),
      f('scheduled_for', 'Scheduled date', 'date', 'base.scheduled_for'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'deal', on: 'assoc_deal.id = base.deal_id' },
      { key: 'contact', on: 'assoc_contact.id = base.contact_id' },
      { key: 'company', on: 'assoc_company.id = base.company_id' },
    ],
  },
  outreach_targets: {
    id: 'outreach_targets',
    label: 'Outreach targets',
    group: 'CRM & Pipeline',
    table: 'outreach_targets',
    scope: 'owner',
    customType: null,
    defaultDate: 'created_at',
    recordHref: '#/outreach',
    primaryField: 'address',
    fields: [
      f('id', 'Target ID', 'text', 'base.id'),
      f('address', 'Address', 'text', 'base.address'),
      f('postcode', 'Postcode', 'text', 'base.postcode'),
      f('owner_name', 'Owner name', 'text', 'base.owner_name'),
      f('status', 'Status', 'select', 'base.status'),
      f('sends', 'Letters sent', 'number', 'base.sends'),
      f('sent_on', 'Last sent', 'date', 'base.sent_on'),
      f('follow_up_on', 'Follow-up date', 'date', 'base.follow_up_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'campaign', on: 'assoc_campaign.id = base.campaign_id' },
      { key: 'contact', on: 'assoc_contact.id = base.contact_id' },
      { key: 'deal', on: 'assoc_deal.id = base.deal_id' },
    ],
  },
  rent_comparables: {
    id: 'rent_comparables',
    label: 'Rent comparables',
    group: 'CRM & Pipeline',
    table: 'rent_comparables',
    scope: 'owner',
    customType: null,
    defaultDate: 'seen_on',
    recordHref: '#/rents',
    primaryField: 'address',
    fields: [
      f('id', 'Comp ID', 'text', 'base.id'),
      f('address', 'Address', 'text', 'base.address'),
      f('postcode', 'Postcode', 'text', 'base.postcode'),
      f('sector', 'Postcode sector', 'text', 'base.sector'),
      f('source', 'Source', 'select', 'base.source'),
      f('property_type', 'Property type', 'select', 'base.property_type'),
      f('beds', 'Bedrooms', 'number', 'base.beds'),
      f('rent_monthly', 'Monthly rent', 'currency', 'base.rent_monthly'),
      f('let_agreed', 'Let agreed', 'boolean', 'base.let_agreed'),
      f('seen_on', 'Seen date', 'date', 'base.seen_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [],
  },
  contact_activities: {
    id: 'contact_activities',
    label: 'Contact activities',
    group: 'CRM & Pipeline',
    table: 'contact_activities',
    scope: 'shared',
    customType: null,
    defaultDate: 'happened_at',
    recordHref: '#/contacts',
    primaryField: 'summary',
    fields: [
      f('id', 'Activity ID', 'text', 'base.id'),
      f('kind', 'Kind', 'select', 'base.kind'),
      f('direction', 'Direction', 'select', 'base.direction'),
      f('summary', 'Summary', 'text', 'base.summary'),
      f('created_by', 'Created by', 'text', 'base.created_by'),
      f('happened_at', 'Happened date', 'date', 'base.happened_at'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'contact', on: 'assoc_contact.id = base.contact_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'deal', on: 'assoc_deal.id = base.deal_id' },
    ],
  },
  properties: {
    id: 'properties',
    label: 'Properties',
    group: 'Portfolio & Assets',
    table: 'properties',
    scope: { col: 'entity_id' },
    entityCol: 'base.entity_id',
    customType: 'property',
    defaultDate: 'created_at',
    recordHref: '#/property/{id}',
    primaryField: 'name',
    fields: [
      f('id', 'Property ID', 'text', 'base.id'),
      f('name', 'Property name', 'text', 'base.name'),
      f('address', 'Address', 'text', 'base.address'),
      f('postcode', 'Postcode', 'text', 'base.postcode'),
      f('status', 'Status', 'select', 'base.status'),
      f('strategy', 'Strategy', 'select', 'base.strategy'),
      f('nation', 'Nation', 'select', 'base.nation'),
      f('tenure', 'Tenure', 'select', 'base.tenure'),
      f('purchase_price', 'Purchase price', 'currency', 'base.purchase_price'),
      f('purchase_costs', 'Purchase costs', 'currency', 'base.purchase_costs'),
      f('acquired_on', 'Acquired date', 'date', 'base.acquired_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [{ key: 'entity', on: 'assoc_entity.id = base.entity_id' }],
  },
  entities: {
    id: 'entities',
    label: 'Entities',
    group: 'Portfolio & Assets',
    table: 'entities',
    scope: { self: true },
    entityCol: 'base.id',
    customType: 'entity',
    defaultDate: 'created_at',
    recordHref: '#/entity/{id}',
    primaryField: 'name',
    fields: [
      f('id', 'Entity ID', 'text', 'base.id'),
      f('name', 'Name', 'text', 'base.name'),
      f('kind', 'Kind', 'select', 'base.kind'),
      f('company_number', 'Company number', 'text', 'base.company_number'),
      f('company_status', 'Company status', 'select', 'base.company_status'),
      f('cash_balance', 'Cash balance', 'currency', 'base.cash_balance'),
      f('cash_balance_on', 'Cash balance date', 'date', 'base.cash_balance_on'),
      f('accounts_due', 'Accounts due', 'date', 'base.accounts_due'),
      f('confirmation_due', 'Confirmation due', 'date', 'base.confirmation_due'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [],
  },
  tenancies: {
    id: 'tenancies',
    label: 'Tenancies',
    group: 'Portfolio & Assets',
    table: 'tenancies',
    scope: { via: 'properties', col: 'property_id' },
    customType: 'tenancy',
    defaultDate: 'start_on',
    recordHref: '#/portfolio',
    primaryField: 'status',
    fields: [
      f('id', 'Tenancy ID', 'text', 'base.id'),
      f('status', 'Status', 'select', 'base.status'),
      f('tenants', 'Tenants', 'array', 'base.tenants'),
      f('rent', 'Rent amount', 'currency', 'base.rent'),
      f('rent_frequency', 'Rent frequency', 'select', 'base.rent_frequency'),
      f('deposit', 'Deposit', 'currency', 'base.deposit'),
      f('deposit_scheme', 'Deposit scheme', 'select', 'base.deposit_scheme'),
      f('start_on', 'Start date', 'date', 'base.start_on'),
      f('fixed_term_end', 'Fixed term end', 'date', 'base.fixed_term_end'),
      f('ended_on', 'Ended date', 'date', 'base.ended_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'contact', on: 'assoc_contact.id = base.agent_contact_id' },
    ],
  },
  valuations: {
    id: 'valuations',
    label: 'Valuations',
    group: 'Portfolio & Assets',
    table: 'valuations',
    scope: { via: 'properties', col: 'property_id' },
    customType: null,
    defaultDate: 'valued_on',
    recordHref: '#/portfolio',
    primaryField: 'source',
    fields: [
      f('id', 'Valuation ID', 'text', 'base.id'),
      f('amount', 'Valuation amount', 'currency', 'base.amount'),
      f('source', 'Source', 'select', 'base.source'),
      f('valued_on', 'Valued date', 'date', 'base.valued_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [{ key: 'property', on: 'assoc_property.id = base.property_id' }],
  },
  compliance: {
    id: 'compliance',
    label: 'Compliance items',
    group: 'Portfolio & Assets',
    table: 'compliance_items',
    scope: { via: 'properties', col: 'property_id' },
    customType: null,
    defaultDate: 'next_due',
    recordHref: '#/portfolio',
    primaryField: 'rule_key',
    fields: [
      f('id', 'Item ID', 'text', 'base.id'),
      f('rule_key', 'Certificate / rule', 'select', 'base.rule_key'),
      f('status', 'Status', 'select', 'base.status'),
      f('last_done', 'Last completed', 'date', 'base.last_done'),
      f('next_due', 'Next due', 'date', 'base.next_due'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [{ key: 'property', on: 'assoc_property.id = base.property_id' }],
  },
  insurance: {
    id: 'insurance',
    label: 'Insurance policies',
    group: 'Portfolio & Assets',
    table: 'insurance_policies',
    scope: { col: 'entity_id' },
    entityCol: 'base.entity_id',
    customType: 'insurance',
    defaultDate: 'renews_on',
    recordHref: '#/portfolio',
    primaryField: 'insurer',
    fields: [
      f('id', 'Policy ID', 'text', 'base.id'),
      f('insurer', 'Insurer', 'text', 'base.insurer'),
      f('policy_number', 'Policy number', 'text', 'base.policy_number'),
      f('premium', 'Annual premium', 'currency', 'base.premium'),
      f('sum_insured', 'Sum insured', 'currency', 'base.sum_insured'),
      f('rebuild_cost', 'Rebuild cost', 'currency', 'base.rebuild_cost'),
      f('renews_on', 'Renewal date', 'date', 'base.renews_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'entity', on: 'assoc_entity.id = base.entity_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
    ],
  },
  people: {
    id: 'people',
    label: 'People',
    group: 'Portfolio & Assets',
    table: 'people',
    scope: 'shared-read',
    ownerOnlyColumns: ['other_income'],
    customType: 'person',
    defaultDate: 'created_at',
    recordHref: '#/portfolio',
    primaryField: 'name',
    fields: [
      f('id', 'Person ID', 'text', 'base.id'),
      f('name', 'Name', 'text', 'base.name'),
      f('email', 'Email', 'text', 'base.email'),
      f('phone', 'Phone', 'text', 'base.phone'),
      f('other_income', 'Other income', 'currency', 'base.other_income', { ownerOnly: true }),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [],
  },
  projects: {
    id: 'projects',
    label: 'Projects',
    group: 'Operations & Projects',
    table: 'projects',
    scope: { col: 'entity_id' },
    entityCol: 'base.entity_id',
    customType: 'project',
    defaultDate: 'created_at',
    recordHref: '#/project/{id}',
    primaryField: 'name',
    fields: [
      f('id', 'Project ID', 'text', 'base.id'),
      f('name', 'Project name', 'text', 'base.name'),
      f('stage', 'Stage', 'select', 'base.stage'),
      f('template_id', 'Template', 'select', 'base.template_id'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [
      { key: 'entity', on: 'assoc_entity.id = base.entity_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'deal', on: 'assoc_deal.id = base.deal_id' },
    ],
  },
  tasks: {
    id: 'tasks',
    label: 'Tasks',
    group: 'Operations & Projects',
    table: 'tasks',
    scope: { via: 'projects', col: 'project_id' },
    customType: null,
    defaultDate: 'due_on',
    recordHref: '#/tasks',
    primaryField: 'name',
    fields: [
      f('id', 'Task ID', 'text', 'base.id'),
      f('name', 'Task name', 'text', 'base.name'),
      f('stage', 'Stage', 'select', 'base.stage'),
      f('work_state', 'Work state', 'select', 'base.work_state'),
      f('priority', 'Priority', 'select', 'base.priority'),
      f('is_done', 'Completed', 'boolean', '(base.done_at IS NOT NULL)'),
      f('tags', 'Tags', 'array', 'base.tags'),
      f('due_on', 'Due date', 'date', 'base.due_on'),
      f('done_at', 'Completed date', 'date', 'base.done_at'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [
      { key: 'project', on: 'assoc_project.id = base.project_id' },
      { key: 'contact', on: 'assoc_contact.id = base.owner_contact_id' },
    ],
  },
  project_budget_lines: {
    id: 'project_budget_lines',
    label: 'Project budget lines',
    group: 'Operations & Projects',
    table: 'project_budget_lines',
    scope: { via: 'projects', col: 'project_id' },
    customType: null,
    defaultDate: 'created_at',
    recordHref: '#/tasks',
    primaryField: 'description',
    fields: [
      f('id', 'Line ID', 'text', 'base.id'),
      f('category', 'Category', 'select', 'base.category'),
      f('description', 'Description', 'text', 'base.description'),
      f('capital_or_revenue', 'Capital / Revenue', 'select', 'base.capital_or_revenue'),
      f('amount', 'Amount', 'currency', 'base.amount'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [{ key: 'project', on: 'assoc_project.id = base.project_id' }],
  },
  feedback: {
    id: 'feedback',
    label: 'Feedback',
    group: 'Operations & Projects',
    table: 'feedback',
    scope: 'owner',
    customType: null,
    defaultDate: 'created_at',
    recordHref: '#/settings',
    primaryField: 'body',
    fields: [
      f('id', 'Feedback ID', 'text', 'base.id'),
      f('number', 'Number', 'number', 'base.number'),
      f('page', 'Page', 'select', 'base.page'),
      f('page_title', 'Page title', 'text', 'base.page_title'),
      f('status', 'Status', 'select', 'base.status'),
      f('uat_result', 'UAT result', 'select', 'base.uat_result'),
      f('body', 'Body', 'text', 'base.body'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [],
  },
  ledger: {
    id: 'ledger',
    label: 'Ledger transactions',
    group: 'Finance & Books',
    table: 'ledger_lines',
    scope: { col: 'entity_id' },
    entityCol: 'base.entity_id',
    // FreeAgent is the record once connected, or money on a statement and in the bank counts twice.
    baseWhere: booksWhere('base'),
    customType: 'ledger',
    defaultDate: 'date',
    recordHref: '#/finance/transactions',
    primaryField: 'description',
    fields: [
      f('id', 'Transaction ID', 'text', 'base.id'),
      f('date', 'Transaction date', 'date', 'base.date'),
      f('amount', 'Amount', 'currency', 'base.amount'),
      f('category', 'Category', 'select', 'base.category'),
      f('capital_or_revenue', 'Capital / Revenue', 'select', 'base.capital_or_revenue'),
      f('source', 'Source', 'select', 'base.source'),
      f('description', 'Description', 'text', 'base.description'),
      f('external_ref', 'External ref', 'text', 'base.external_ref'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'entity', on: 'assoc_entity.id = base.entity_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'project', on: 'assoc_project.id = base.project_id' },
    ],
  },
  loans: {
    id: 'loans',
    label: 'Loans & mortgages',
    group: 'Finance & Books',
    table: 'loans',
    scope: { col: 'entity_id' },
    entityCol: 'base.entity_id',
    customType: 'loan',
    defaultDate: 'fixed_until',
    recordHref: '#/finance',
    primaryField: 'lender',
    fields: [
      f('id', 'Loan ID', 'text', 'base.id'),
      f('lender', 'Lender', 'text', 'base.lender'),
      f('product', 'Product', 'text', 'base.product'),
      f('rate_type', 'Rate type', 'select', 'base.rate_type'),
      f('repayment_type', 'Repayment type', 'select', 'base.repayment_type'),
      f('balance', 'Balance', 'currency', 'base.balance'),
      f('rate', 'Interest rate', 'percent', 'base.rate'),
      f('revert_rate', 'Revert rate', 'percent', 'base.revert_rate'),
      f('monthly_payment', 'Monthly payment', 'currency', 'base.monthly_payment'),
      f('fixed_until', 'Fixed until', 'date', 'base.fixed_until'),
      f('term_end', 'Term end', 'date', 'base.term_end'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'entity', on: 'assoc_entity.id = base.entity_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
    ],
  },
  invoices: {
    id: 'invoices',
    label: 'Invoices',
    group: 'Finance & Books',
    table: 'invoices',
    scope: { col: 'entity_id' },
    entityCol: 'base.entity_id',
    customType: null,
    defaultDate: 'dated_on',
    recordHref: '#/finance',
    primaryField: 'reference',
    fields: [
      f('id', 'Invoice ID', 'text', 'base.id'),
      f('reference', 'Reference', 'text', 'base.reference'),
      f('contact_name', 'Contact / Customer', 'text', 'base.contact_name'),
      f('status', 'Status', 'select', 'base.status'),
      f('currency', 'Currency', 'select', 'base.currency'),
      f('total_value', 'Total value', 'currency', 'base.total_value'),
      f('due_value', 'Due value', 'currency', 'base.due_value'),
      f('payment_terms_in_days', 'Payment terms (days)', 'number', 'base.payment_terms_in_days'),
      f('dated_on', 'Dated on', 'date', 'base.dated_on'),
      f('due_on', 'Due date', 'date', 'base.due_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [
      { key: 'entity', on: 'assoc_entity.id = base.entity_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'contact', on: 'assoc_contact.id = base.contact_id' },
    ],
  },
  goals: {
    id: 'goals',
    label: 'Goals',
    group: 'Finance & Books',
    table: 'goals',
    scope: 'owner',
    entityCol: 'base.entity_id',
    customType: null,
    defaultDate: 'target_on',
    recordHref: '#/finance/goals',
    primaryField: 'label',
    fields: [
      f('id', 'Goal ID', 'text', 'base.id'),
      f('label', 'Goal label', 'text', 'base.label'),
      f('metric', 'Metric', 'select', 'base.metric'),
      f('target', 'Target value', 'number', 'base.target'),
      f('start_value', 'Start value', 'number', 'base.start_value'),
      f('archived', 'Archived', 'boolean', 'base.archived'),
      f('start_on', 'Start date', 'date', 'base.start_on'),
      f('target_on', 'Target date', 'date', 'base.target_on'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
    ],
    joins: [{ key: 'entity', on: 'assoc_entity.id = base.entity_id' }],
  },
  call_records: {
    id: 'call_records',
    label: 'Calls & transcriptions',
    group: 'Comms & Automation',
    table: 'call_records',
    scope: 'owner',
    customType: null,
    defaultDate: 'started_at',
    recordHref: '#/recipes',
    primaryField: 'summary',
    fields: [
      f('id', 'Call ID', 'text', 'base.id'),
      f('direction', 'Direction', 'select', 'base.direction'),
      f('provider', 'Provider', 'select', 'base.provider'),
      f('status', 'Outcome / Status', 'select', 'base.status'),
      f('inbox_state', 'Inbox state', 'select', 'base.inbox_state'),
      f('from_number', 'From number', 'text', 'base.from_number'),
      f('to_number', 'To number', 'text', 'base.to_number'),
      f('duration_sec', 'Duration (seconds)', 'number', 'base.duration_sec'),
      f('summary', 'Summary', 'text', 'base.summary'),
      f('started_at', 'Started date', 'date', 'base.started_at'),
    ],
    joins: [
      { key: 'contact', on: 'assoc_contact.id = base.contact_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
    ],
  },
  emails: {
    id: 'emails',
    label: 'Emails',
    group: 'Comms & Automation',
    table: 'emails',
    scope: 'owner',
    customType: null,
    defaultDate: 'received_at',
    recordHref: '#/email/{id}',
    primaryField: 'subject',
    fields: [
      f('id', 'Email ID', 'text', 'base.id'),
      f('subject', 'Subject', 'text', 'base.subject'),
      f('mailbox', 'Mailbox', 'select', 'base.mailbox'),
      f('direction', 'Direction', 'select', 'base.direction'),
      f('from_address', 'From address', 'text', 'base.from_address'),
      f('from_name', 'From name', 'text', 'base.from_name'),
      f('domain', 'Domain', 'text', 'base.domain'),
      f('domain_type', 'Domain type', 'select', 'base.domain_type'),
      f('status', 'Status', 'select', 'base.status'),
      f('reply_kind', 'Reply kind', 'select', 'base.reply_kind'),
      f('needs_attention', 'Needs attention', 'boolean', 'base.needs_attention'),
      f('attention_level', 'Attention level', 'select', 'base.attention_level'),
      f('resolved', 'Resolved', 'boolean', 'base.resolved'),
      f('following', 'Following', 'boolean', 'base.following'),
      f('tags', 'Tags', 'array', 'base.tags'),
      f('received_at', 'Received date', 'date', 'base.received_at'),
    ],
    joins: [
      { key: 'contact', on: 'assoc_contact.id = base.contact_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
      { key: 'project', on: 'assoc_project.id = base.linked_project_id' },
    ],
  },
  recipes: {
    id: 'recipes',
    label: 'Recipes',
    group: 'Comms & Automation',
    table: 'recipes',
    scope: 'owner',
    customType: null,
    defaultDate: 'created_at',
    recordHref: '#/recipes/{id}',
    primaryField: 'name',
    fields: [
      f('id', 'Recipe ID', 'text', 'base.id'),
      f('name', 'Name', 'text', 'base.name'),
      f('slug', 'Slug', 'text', 'base.slug'),
      f('version', 'Version', 'number', 'base.version'),
      f('enabled', 'Enabled', 'boolean', 'base.enabled'),
      f('is_one_shot', 'One-shot', 'boolean', 'base.is_one_shot'),
      f('is_example', 'Example', 'boolean', 'base.is_example'),
      f('tags', 'Tags', 'array', 'base.tags'),
      f('created_at', 'Created date', 'date', 'base.created_at'),
      f('updated_at', 'Updated date', 'date', 'base.updated_at'),
    ],
    joins: [],
  },
  recipe_runs: {
    id: 'recipe_runs',
    label: 'Recipe runs',
    group: 'Comms & Automation',
    table: 'recipe_runs',
    scope: 'owner',
    customType: null,
    defaultDate: 'started_at',
    recordHref: '#/recipes/runs/{id}',
    primaryField: 'status',
    fields: [
      f('id', 'Run ID', 'text', 'base.id'),
      f('status', 'Status', 'select', 'base.status'),
      f('dry_run', 'Dry run', 'boolean', 'base.dry_run'),
      f('one_shot', 'One-shot', 'boolean', 'base.one_shot'),
      f('record_type', 'Record type', 'select', 'base.record_type'),
      f('created_by', 'Started by', 'text', 'base.created_by'),
      f('started_at', 'Started date', 'date', 'base.started_at'),
      f('finished_at', 'Finished date', 'date', 'base.finished_at'),
    ],
    joins: [
      { key: 'recipe', on: 'assoc_recipe.id = base.recipe_id' },
      { key: 'property', on: 'assoc_property.id = base.property_id' },
    ],
  },
};

export const REPORT_TEMPLATES = [
  {
    id: 'tpl-deals-by-stage',
    name: 'Deals by stage',
    description: 'How many deals are at each stage.',
    object_type: 'deals',
    config: {
      chartType: 'bar',
      groupBy: 'stage',
      metrics: [{ field: 'id', agg: 'count', label: 'Deals' }],
      filters: [{ field: 'sample', op: 'is_false' }],
      dateRange: { preset: 'all_time', field: 'created_at' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-deal-value-by-strategy',
    name: 'Deal value by strategy',
    description: 'Asking prices added up for each strategy.',
    object_type: 'deals',
    config: {
      chartType: 'donut',
      groupBy: 'strategy',
      metrics: [{ field: 'asking_price', agg: 'sum', label: 'Asking price' }],
      filters: [{ field: 'sample', op: 'is_false' }],
      dateRange: { preset: 'all_time', field: 'created_at' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-deals-created-monthly',
    name: 'Deals created by month',
    description: 'New deals each month this year.',
    object_type: 'deals',
    config: {
      chartType: 'line',
      groupBy: 'created_at',
      dateBucket: 'month',
      metrics: [{ field: 'id', agg: 'count', label: 'New deals' }],
      filters: [{ field: 'sample', op: 'is_false' }],
      dateRange: { preset: 'this_year', field: 'created_at' },
      sortBy: 'dimension',
      sortDir: 'asc',
    },
  },
  {
    id: 'tpl-properties-by-entity',
    name: 'Properties by owner and status',
    description: 'How many properties each owner has, by status.',
    object_type: 'properties',
    config: {
      chartType: 'stacked_bar',
      groupBy: 'entity.name',
      breakDownBy: 'status',
      metrics: [{ field: 'id', agg: 'count', label: 'Properties' }],
      filters: [],
      dateRange: { preset: 'all_time', field: 'created_at' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-purchase-price-by-entity',
    name: 'Purchase cost by owner',
    description: 'Purchase prices added up for each owner.',
    object_type: 'properties',
    config: {
      chartType: 'hbar',
      groupBy: 'entity.name',
      metrics: [{ field: 'purchase_price', agg: 'sum', label: 'Purchase price' }],
      filters: [],
      dateRange: { preset: 'all_time', field: 'created_at' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-ledger-monthly',
    name: 'Ledger cashflow by month',
    description: 'Money in less money out, each month this tax year.',
    object_type: 'ledger',
    config: {
      chartType: 'area',
      groupBy: 'date',
      dateBucket: 'month',
      metrics: [{ field: 'amount', agg: 'sum', label: 'Net amount' }],
      filters: [],
      dateRange: { preset: 'uk_tax_year', field: 'date' },
      sortBy: 'dimension',
      sortDir: 'asc',
    },
  },
  {
    id: 'tpl-ledger-by-category',
    name: 'Ledger by category',
    description: 'Each kind of income and cost this tax year.',
    object_type: 'ledger',
    config: {
      chartType: 'hbar',
      groupBy: 'category',
      metrics: [{ field: 'amount', agg: 'sum', label: 'Total' }],
      filters: [],
      dateRange: { preset: 'uk_tax_year', field: 'date' },
      sortBy: 'metric_0',
      sortDir: 'asc',
    },
  },
  {
    id: 'tpl-tasks-by-priority',
    name: 'Tasks by priority & state',
    description: 'Tasks by how urgent they are and where they have got to.',
    object_type: 'tasks',
    config: {
      chartType: 'stacked_bar',
      groupBy: 'priority',
      breakDownBy: 'work_state',
      metrics: [{ field: 'id', agg: 'count', label: 'Tasks' }],
      filters: [],
      dateRange: { preset: 'all_time', field: 'due_on' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-late-tasks',
    name: 'Late tasks',
    description: 'Tasks past their date and not done, oldest first.',
    object_type: 'tasks',
    config: {
      chartType: 'table',
      columns: ['name', 'project.name', 'due_on', 'priority'],
      filters: [{ field: 'is_done', op: 'is_false' }, { field: 'due_on', op: 'has_passed' }],
      dateRange: { preset: 'all_time', field: 'due_on' },
      sortBy: 'due_on',
      sortDir: 'asc',
      limit: 50,
    },
  },
  {
    id: 'tpl-compliance-status',
    name: 'Compliance by status',
    description: 'How many certificates are in date, asked for, missing or expired.',
    object_type: 'compliance',
    config: {
      chartType: 'donut',
      groupBy: 'status',
      metrics: [{ field: 'id', agg: 'count', label: 'Items' }],
      filters: [],
      dateRange: { preset: 'all_time', field: 'next_due' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-loans-by-lender',
    name: 'Loan balance by lender',
    description: 'What you owe each lender.',
    object_type: 'loans',
    config: {
      chartType: 'hbar',
      groupBy: 'lender',
      metrics: [{ field: 'balance', agg: 'sum', label: 'Balance' }],
      filters: [],
      dateRange: { preset: 'all_time', field: 'fixed_until' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-rent-roll-by-property',
    name: 'Rent roll by property',
    description: 'Rent for each property with a current tenancy.',
    object_type: 'tenancies',
    config: {
      chartType: 'bar',
      groupBy: 'property.name',
      metrics: [{ field: 'rent', agg: 'sum', label: 'Rent' }],
      filters: [{ field: 'status', op: 'in', value: 'current, periodic' }],
      dateRange: { preset: 'all_time', field: 'start_on' },
      sortBy: 'metric_0',
      sortDir: 'desc',
    },
  },
  {
    id: 'tpl-contacts-table',
    name: 'Contacts directory report',
    description: 'Everyone, with their company and next follow-up.',
    object_type: 'contacts',
    config: {
      chartType: 'table',
      columns: ['name', 'kind', 'company.name', 'email', 'phone', 'next_follow_up_on'],
      filters: [],
      dateRange: { preset: 'all_time', field: 'created_at' },
      sortBy: 'name',
      sortDir: 'asc',
      limit: 100,
    },
  },
  {
    id: 'tpl-calls-by-outcome',
    name: 'Calls by outcome & month',
    description: 'Track queued, completed, voicemail, and failed voice calls over time.',
    object_type: 'call_records',
    config: {
      chartType: 'stacked_bar',
      groupBy: 'started_at',
      dateBucket: 'month',
      breakDownBy: 'status',
      metrics: [{ field: 'id', agg: 'count', label: 'Calls' }],
      filters: [],
      dateRange: { preset: 'last_90_days', field: 'started_at' },
      sortBy: 'dimension',
      sortDir: 'asc',
    },
  },
  {
    id: 'tpl-viewings-by-status',
    name: 'Viewings by month & status',
    description: 'Volume of scheduled, completed, and cancelled property viewings.',
    object_type: 'viewings',
    config: {
      chartType: 'bar',
      groupBy: 'scheduled_for',
      dateBucket: 'month',
      breakDownBy: 'status',
      metrics: [{ field: 'id', agg: 'count', label: 'Viewings' }],
      filters: [],
      dateRange: { preset: 'last_90_days', field: 'scheduled_for' },
      sortBy: 'dimension',
      sortDir: 'asc',
    },
  },
];

function customFieldType(defType) {
  switch (defType) {
    case 'number': return 'number';
    case 'currency': return 'currency';
    case 'date': return 'date';
    case 'boolean': return 'boolean';
    case 'select': return 'select';
    case 'multiselect': return 'array';
    default: return 'text';
  }
}

function canReadObject(obj, access) {
  if (!canReport(access, obj.table)) return false;
  if (!access || access.isOwner) return true;
  if (obj.scope === 'owner') return false;
  return true;
}

function canReadAssoc(assocDef, access) {
  if (!canReport(access, assocDef.table)) return false;
  if (!access || access.isOwner) return true;
  return assocDef.scope !== 'owner';
}

function scopedClauseFor(obj, access, addParam, tableAlias = 'base') {
  if (!access || access.isOwner) return null;
  const scope = obj.scope || 'owner';
  if (['shared', 'shared-read', 'config'].includes(scope)) return null;
  if (scope === 'owner') return 'false';
  const ids = addParam([...access.read]);
  if (scope.self) return `${tableAlias}.id = ANY(${ids})`;
  if (scope.via) return `${tableAlias}.${scope.col} IN (SELECT id FROM ${scope.via} WHERE entity_id = ANY(${ids}))`;
  return `${tableAlias}.${scope.col} = ANY(${ids})`;
}

async function resolveObjectFields(db, objectId, access = FULL_ACCESS) {
  const obj = REPORT_OBJECTS[objectId];
  if (!obj) throw badRequest(`Unknown report object type: ${objectId}`);
  if (!canReadObject(obj, access)) throw forbidden('Only an owner can report on this object type');

  const fields = [];
  for (const field of obj.fields) {
    if (field.ownerOnly && !access?.isOwner) continue;
    fields.push({ ...field, source: 'core', group: 'Core fields' });
  }

  if (obj.customType) {
    const defs = (await db.query(
      'SELECT key, label, type, options FROM field_definitions WHERE record_type = $1 AND archived = false ORDER BY position, label',
      [obj.customType],
    )).rows;
    for (const d of defs) {
      if (!IDENT.test(d.key)) continue;
      const type = customFieldType(d.type);
      const raw = `base.custom->>'${d.key}'`;
      let sql = raw;
      if (type === 'number' || type === 'currency') sql = safeNum(raw);
      else if (type === 'boolean') sql = `CASE WHEN ${raw} IN ('true','1') THEN true WHEN ${raw} IN ('false','0') THEN false ELSE NULL END`;
      else if (type === 'array') sql = `ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(base.custom->'${d.key}') = 'array' THEN base.custom->'${d.key}' ELSE '[]'::jsonb END))`;
      fields.push({
        key: `custom.${d.key}`,
        label: d.label,
        type,
        sql,
        options: Array.isArray(d.options)
          ? d.options.map((o) => (typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value }))
          : undefined,
        source: 'custom',
        group: 'Custom fields',
      });
    }
  }

  const joins = [];
  for (const j of obj.joins || []) {
    const assoc = ASSOC_DEFS[j.key];
    if (!assoc || !canReadAssoc(assoc, access)) continue;
    joins.push({ key: j.key, ...assoc, on: j.on });
    for (const af of assoc.fields) {
      fields.push({
        ...af,
        joinKey: j.key,
        source: 'associated',
        group: `Associated: ${assoc.label}`,
      });
    }
  }

  const byKey = Object.fromEntries(fields.map((x) => [x.key, x]));
  return { obj, fields, byKey, joins };
}

export async function getReportSchema(db, access = FULL_ACCESS) {
  const objects = [];
  for (const obj of Object.values(REPORT_OBJECTS)) {
    if (!canReadObject(obj, access)) continue;
    const resolved = await resolveObjectFields(db, obj.id, access);
    objects.push({
      id: obj.id,
      label: obj.label,
      group: obj.group,
      defaultDate: obj.defaultDate,
      primaryField: obj.primaryField,
      recordHref: obj.recordHref,
      supportsEntityScope: Boolean(obj.entityCol),
      associations: resolved.joins.map((j) => ({ key: j.key, label: j.label })),
      fields: resolved.fields.map(({ key, label, type, source, group, options }) => ({
        key,
        label,
        type,
        source,
        group,
        ...(options ? { options } : {}),
      })),
    });
  }

  const visibleTemplates = REPORT_TEMPLATES.filter((t) => {
    const obj = REPORT_OBJECTS[t.object_type];
    return obj && canReadObject(obj, access);
  });

  return {
    objects,
    operators: OPERATORS_BY_TYPE,
    datePresets: [
      { id: 'all_time', label: 'All time' },
      { id: 'last_7_days', label: 'Last 7 days' },
      { id: 'last_30_days', label: 'Last 30 days' },
      { id: 'last_90_days', label: 'Last 90 days' },
      { id: 'this_month', label: 'This month' },
      { id: 'last_month', label: 'Last month' },
      { id: 'this_quarter', label: 'This quarter' },
      { id: 'this_year', label: 'This year' },
      { id: 'uk_tax_year', label: 'UK tax year' },
      { id: 'custom', label: 'Custom range' },
    ],
    dateBuckets: [
      { id: 'none', label: 'Exact value' },
      { id: 'day', label: 'Day' },
      { id: 'week', label: 'Week' },
      { id: 'month', label: 'Month' },
      { id: 'quarter', label: 'Quarter' },
      { id: 'year', label: 'Year' },
    ],
    aggregations: [
      { id: 'count', label: 'Count' },
      { id: 'count_distinct', label: 'Count distinct' },
      { id: 'sum', label: 'Sum' },
      { id: 'avg', label: 'Average' },
      { id: 'min', label: 'Min' },
      { id: 'max', label: 'Max' },
    ],
    templates: visibleTemplates,
  };
}

function resolveDatePreset(dateRange, nowIso = today()) {
  const preset = dateRange?.preset || 'all_time';
  if (!DATE_PRESETS.has(preset)) throw badRequest(`Unknown date range preset: ${preset}`);
  if (preset === 'all_time') return { from: null, to: null };
  if (preset === 'custom') {
    const from = dateRange.from && ISO_DATE.test(dateRange.from) ? dateRange.from : null;
    const to = dateRange.to && ISO_DATE.test(dateRange.to) ? dateRange.to : null;
    return { from, to };
  }

  const [y, m, d] = nowIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const fmt = (date) => date.toISOString().slice(0, 10);
  const addDays = (date, n) => new Date(date.getTime() + n * 86400000);

  if (preset === 'last_7_days') return { from: fmt(addDays(dt, -6)), to: nowIso };
  if (preset === 'last_30_days') return { from: fmt(addDays(dt, -29)), to: nowIso };
  if (preset === 'last_90_days') return { from: fmt(addDays(dt, -89)), to: nowIso };
  if (preset === 'this_month') return { from: fmt(new Date(Date.UTC(y, m - 1, 1))), to: fmt(new Date(Date.UTC(y, m, 0))) };
  if (preset === 'last_month') return { from: fmt(new Date(Date.UTC(y, m - 2, 1))), to: fmt(new Date(Date.UTC(y, m - 1, 0))) };
  if (preset === 'this_quarter') {
    const qStart = Math.floor((m - 1) / 3) * 3;
    return { from: fmt(new Date(Date.UTC(y, qStart, 1))), to: fmt(new Date(Date.UTC(y, qStart + 3, 0))) };
  }
  if (preset === 'this_year') return { from: `${y}-01-01`, to: `${y}-12-31` };
  if (preset === 'uk_tax_year') {
    const startYear = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` >= '04-06' ? y : y - 1;
    return { from: `${startYear}-04-06`, to: `${startYear + 1}-04-05` };
  }
  return { from: null, to: null };
}

function dateExprFor(sql, bucket) {
  switch (bucket) {
    case 'day': return `to_char((${sql})::date, 'YYYY-MM-DD')`;
    case 'week': return `to_char(date_trunc('week', (${sql})::timestamp), 'YYYY-MM-DD')`;
    case 'month': return `to_char((${sql})::date, 'YYYY-MM')`;
    case 'quarter': return `to_char((${sql})::date, 'YYYY-"Q"Q')`;
    case 'year': return `to_char((${sql})::date, 'YYYY')`;
    default: return `(${sql})::date::text`;
  }
}

function dimExpr(field, bucket = 'none') {
  if (field.type === 'date') {
    const safeDate = field.source === 'custom'
      ? `CASE WHEN (${field.sql}) ~ '^\\d{4}-\\d{2}-\\d{2}' THEN (${field.sql})::date ELSE NULL END`
      : field.sql;
    return `COALESCE(${dateExprFor(safeDate, bucket)}, 'Unspecified')`;
  }
  if (field.type === 'boolean') return `CASE WHEN (${field.sql}) IS TRUE THEN 'Yes' WHEN (${field.sql}) IS FALSE THEN 'No' ELSE 'Unspecified' END`;
  if (field.type === 'array') return `COALESCE(NULLIF(array_to_string(${field.sql}, ', '), ''), 'None')`;
  if (field.type === 'number' || field.type === 'currency' || field.type === 'percent') return `COALESCE((${field.sql})::text, 'Unspecified')`;
  return `COALESCE(NULLIF(TRIM((${field.sql})::text), ''), 'Unspecified')`;
}

function applyFilter(where, add, field, rawFilter) {
  const op = String(rawFilter.op || 'eq');
  const val = rawFilter.value;
  const val2 = rawFilter.valueTo;
  const sql = field.sql;

  if (op === 'is_empty') {
    if (field.type === 'array') where.push(`(${sql} IS NULL OR cardinality(${sql}) = 0)`);
    else if (field.type === 'text' || field.type === 'select') where.push(`(${sql} IS NULL OR TRIM((${sql})::text) = '')`);
    else where.push(`(${sql} IS NULL)`);
    return;
  }
  if (op === 'is_not_empty') {
    if (field.type === 'array') where.push(`(${sql} IS NOT NULL AND cardinality(${sql}) > 0)`);
    else if (field.type === 'text' || field.type === 'select') where.push(`(${sql} IS NOT NULL AND TRIM((${sql})::text) <> '')`);
    else where.push(`(${sql} IS NOT NULL)`);
    return;
  }
  if (op === 'is_true') {
    where.push(`(${sql}) IS TRUE`);
    return;
  }
  if (op === 'is_false') {
    where.push(`(${sql}) IS NOT TRUE`);
    return;
  }
  if (op === 'array_contains') {
    if (val === undefined || val === null || val === '') return;
    where.push(`${add(String(val))} = ANY(${sql})`);
    return;
  }

  if (field.type === 'number' || field.type === 'currency' || field.type === 'percent') {
    const n1 = Number(val);
    if (op === 'between') {
      const n2 = Number(val2);
      if (Number.isFinite(n1)) where.push(`(${sql}) >= ${add(n1)}`);
      if (Number.isFinite(n2)) where.push(`(${sql}) <= ${add(n2)}`);
      return;
    }
    if (!Number.isFinite(n1)) return;
    const cmp = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
    if (!cmp) throw badRequest(`Unsupported numeric filter operator: ${op}`);
    where.push(`(${sql}) ${cmp} ${add(n1)}`);
    return;
  }

  if (field.type === 'date') {
    const dateSql = field.source === 'custom'
      ? `CASE WHEN (${sql}) ~ '^\\d{4}-\\d{2}-\\d{2}' THEN (${sql})::date ELSE NULL END`
      : `(${sql})::date`;
    if (op === 'between') {
      if (val && ISO_DATE.test(String(val))) where.push(`${dateSql} >= ${add(String(val))}::date`);
      if (val2 && ISO_DATE.test(String(val2))) where.push(`${dateSql} <= ${add(String(val2))}::date`);
      return;
    }
    if (op === 'has_passed') { // before today, whichever day the report is opened
      where.push(`${dateSql} < ${add(today())}::date`);
      return;
    }
    if (!val || !ISO_DATE.test(String(val))) return;
    const cmp = { eq: '=', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
    if (!cmp) throw badRequest(`Unsupported date filter operator: ${op}`);
    where.push(`${dateSql} ${cmp} ${add(String(val))}::date`);
    return;
  }

  // text / select
  if (op === 'in') {
    const list = Array.isArray(val) ? val.map(String).filter(Boolean) : String(val || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!list.length) return;
    where.push(`(${sql})::text = ANY(${add(list)})`);
    return;
  }
  if (val === undefined || val === null || String(val) === '') return;
  const s = String(val);
  if (op === 'eq') where.push(`LOWER((${sql})::text) = LOWER(${add(s)})`);
  else if (op === 'neq') where.push(`COALESCE(LOWER((${sql})::text), '') <> LOWER(${add(s)})`);
  else if (op === 'contains') where.push(`(${sql})::text ILIKE ${add(`%${s}%`)}`);
  else if (op === 'not_contains') where.push(`COALESCE((${sql})::text, '') NOT ILIKE ${add(`%${s}%`)}`);
  else if (op === 'starts_with') where.push(`(${sql})::text ILIKE ${add(`${s}%`)}`);
  else throw badRequest(`Unsupported filter operator: ${op}`);
}

function metricSql(metric, byKey) {
  const agg = String(metric?.agg || 'count');
  if (!AGGS.has(agg)) throw badRequest(`Unknown aggregation: ${agg}`);
  const fieldKey = metric?.field || 'id';
  const field = byKey[fieldKey];
  if (!field) throw badRequest(`Unknown metric field: ${fieldKey}`);

  if (agg === 'count') {
    return { sql: `COUNT(${field.key === 'id' ? 'base.id' : field.sql})::int`, field, agg };
  }
  if (agg === 'count_distinct') {
    return { sql: `COUNT(DISTINCT ${field.sql})::int`, field, agg };
  }
  if (!['number', 'currency', 'percent'].includes(field.type)) {
    throw badRequest(`Aggregation "${agg}" requires a numeric field (got ${field.label})`);
  }
  if (agg === 'sum') return { sql: `COALESCE(SUM(${field.sql}), 0)::float8`, field, agg };
  if (agg === 'avg') return { sql: `ROUND(COALESCE(AVG(${field.sql}), 0)::numeric, 2)::float8`, field, agg };
  if (agg === 'min') return { sql: `MIN(${field.sql})::float8`, field, agg };
  return { sql: `MAX(${field.sql})::float8`, field, agg };
}

function defaultMetricLabel(agg, field) {
  if (agg === 'count' && field.key === 'id') return 'Count';
  const names = { count: 'Count', count_distinct: 'Unique', sum: 'Sum', avg: 'Avg', min: 'Min', max: 'Max' };
  return `${names[agg] || agg} of ${field.label}`;
}

export function normalizeConfig(obj, raw = {}, byKey) {
  const chartType = CHART_TYPES.has(raw.chartType) ? raw.chartType : 'bar';
  const dateBucket = DATE_BUCKETS.has(raw.dateBucket) ? raw.dateBucket : 'month';
  const breakDownBucket = DATE_BUCKETS.has(raw.breakDownBucket) ? raw.breakDownBucket : 'month';
  const filters = Array.isArray(raw.filters) ? raw.filters.slice(0, 20) : [];
  const limit = Math.min(Math.max(Number(raw.limit) || (chartType === 'table' ? 100 : 50), 1), 5000);
  const sortDir = raw.sortDir === 'asc' ? 'asc' : 'desc';

  const dateRange = raw.dateRange && typeof raw.dateRange === 'object'
    ? {
        preset: DATE_PRESETS.has(raw.dateRange.preset) ? raw.dateRange.preset : 'all_time',
        field: raw.dateRange.field && byKey[raw.dateRange.field]?.type === 'date' ? raw.dateRange.field : obj.defaultDate,
        from: raw.dateRange.from || null,
        to: raw.dateRange.to || null,
      }
    : { preset: 'all_time', field: obj.defaultDate, from: null, to: null };

  const groupBy = raw.groupBy && byKey[raw.groupBy] ? raw.groupBy : null;
  const breakDownBy = raw.breakDownBy && byKey[raw.breakDownBy] && raw.breakDownBy !== groupBy ? raw.breakDownBy : null;

  let metrics = Array.isArray(raw.metrics) && raw.metrics.length
    ? raw.metrics.slice(0, 5).map((m) => ({
        field: m?.field && byKey[m.field] ? m.field : 'id',
        agg: AGGS.has(m?.agg) ? m.agg : 'count',
        label: m?.label ? String(m.label).slice(0, 60) : '',
      }))
    : [{ field: 'id', agg: 'count', label: 'Count' }];

  const defaultCols = [obj.primaryField, ...Object.keys(byKey).filter((k) => k !== 'id' && k !== obj.primaryField && !k.startsWith('custom.')).slice(0, 5)]
    .filter((k, i, a) => k && byKey[k] && a.indexOf(k) === i);
  const columns = Array.isArray(raw.columns) && raw.columns.length
    ? raw.columns.filter((k) => byKey[k]).slice(0, 16)
    : defaultCols;

  return {
    chartType,
    ...(Number.isInteger(raw.rightAxis?.index) && raw.rightAxis.index >= 0 && ['bar', 'line', 'cumulative'].includes(raw.rightAxis.style)
      ? { rightAxis: { index: raw.rightAxis.index, style: raw.rightAxis.style } } : {}),
    groupBy,
    dateBucket,
    breakDownBy,
    breakDownBucket,
    metrics,
    columns,
    filters,
    dateRange,
    sortBy: raw.sortBy ? String(raw.sortBy) : (chartType === 'table' ? obj.defaultDate : 'metric_0'),
    sortDir,
    limit,
  };
}

/**
 * `drill` gives the records behind a report instead of its figures: all of them, or those in one group and one
 * split, named as the report itself names them. The records show the report's own `columns`.
 */
export async function runCustomReport(db, { objectType, config = {}, access = FULL_ACCESS, entityId = null, maxRows = null, drill = null }) {
  const { obj, byKey, joins } = await resolveObjectFields(db, objectType, access);
  const cfg = normalizeConfig(obj, config, byKey);
  if (maxRows != null) cfg.limit = Math.min(cfg.limit, maxRows);
  const charted = cfg.chartType;
  if (drill) Object.assign(cfg, { chartType: 'table', limit: Math.min(Math.max(Number(drill.limit) || 500, 1), 500) });

  const params = [];
  const add = (v) => {
    params.push(v);
    return `$${params.length}`;
  };

  const where = [];
  if (obj.softDelete) where.push('base.deleted_at IS NULL');
  if (obj.baseWhere) where.push(obj.baseWhere);
  const scoped = scopedClauseFor(obj, access, add, 'base');
  if (scoped) where.push(scoped);
  if (entityId && obj.entityCol) where.push(`${obj.entityCol} = ${add(String(entityId))}`);

  const { from, to } = resolveDatePreset(cfg.dateRange);
  if (cfg.dateRange.field && byKey[cfg.dateRange.field] && (from || to)) {
    const df = byKey[cfg.dateRange.field];
    const dateSql = df.source === 'custom'
      ? `CASE WHEN (${df.sql}) ~ '^\\d{4}-\\d{2}-\\d{2}' THEN (${df.sql})::date ELSE NULL END`
      : `(${df.sql})::date`;
    if (from) where.push(`${dateSql} >= ${add(from)}::date`);
    if (to) where.push(`${dateSql} <= ${add(to)}::date`);
  }

  for (const rf of cfg.filters) {
    if (!rf?.field) continue;
    const field = byKey[rf.field];
    if (!field) throw badRequest(`Unknown filter field: ${rf.field}`);
    applyFilter(where, add, field, rf);
  }

  if (drill) {
    const only = (key, bucket, value) => {
      const field = value != null && key ? byKey[key] : null;
      if (field) where.push(`${dimExpr(field, field.type === 'date' ? bucket : 'none')} = ${add(String(value))}`);
    };
    only(cfg.groupBy, cfg.dateBucket, drill.group);
    if (charted !== 'donut') only(cfg.breakDownBy, cfg.breakDownBucket, drill.split);
  }

  const fromSql = [
    `FROM ${obj.table} base`,
    ...joins.map((j) => `LEFT JOIN ${j.table} ${j.alias} ON ${j.on}`),
  ].join('\n');
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // Compile metrics metadata for KPIs and chart formatting.
  const compiledMetrics = cfg.metrics.map((m, i) => {
    const info = metricSql(m, byKey);
    const label = m.label || defaultMetricLabel(info.agg, info.field);
    const format = info.agg === 'count' || info.agg === 'count_distinct'
      ? 'number'
      : (info.field.type === 'currency' ? 'currency' : info.field.type === 'percent' ? 'percent' : 'number');
    return { key: `metric_${i}`, label, agg: info.agg, field: info.field.key, fieldLabel: info.field.label, format, sql: info.sql };
  });

  // Always compute overall totals across the filtered cohort.
  const totalsSql = `SELECT COUNT(base.id)::int AS total_records, ${compiledMetrics.map((m) => `${m.sql} AS ${m.key}`).join(', ')} ${fromSql} ${whereSql}`;
  const totalsRow = (await db.query(totalsSql, params)).rows[0] || { total_records: 0 };
  const totals = { totalRecords: Number(totalsRow.total_records || 0) };
  for (const m of compiledMetrics) totals[m.key] = totalsRow[m.key] ?? 0;

  if (cfg.chartType === 'table') {
    const colDefs = cfg.columns.map((k, i) => ({ key: k, alias: `c_${i}`, ...byKey[k] }));
    const selectCols = ['base.id AS __id', ...colDefs.map((c) => `${c.sql} AS "${c.alias}"`)];
    let orderExpr = byKey[obj.defaultDate]?.sql || 'base.id';
    const sortCol = colDefs.find((c) => c.key === cfg.sortBy);
    if (sortCol) orderExpr = sortCol.sql;
    else if (byKey[cfg.sortBy]) orderExpr = byKey[cfg.sortBy].sql;
    const sql = `SELECT ${selectCols.join(', ')} ${fromSql} ${whereSql} ORDER BY ${orderExpr} ${cfg.sortDir === 'asc' ? 'ASC' : 'DESC'} NULLS LAST, base.id LIMIT ${cfg.limit}`;
    const { rows: rawRows } = await db.query(sql, params);
    const rows = rawRows.map((r) => {
      const out = { __id: r.__id };
      for (const c of colDefs) out[c.key] = r[c.alias];
      return out;
    });
    return {
      mode: 'table',
      objectType: obj.id,
      objectLabel: obj.label,
      recordHref: obj.recordHref,
      config: cfg,
      dateWindow: { from, to },
      totals,
      metrics: compiledMetrics.map(({ sql: _s, ...m }) => m),
      columns: colDefs.map(({ key, label, type, source, group }) => ({ key, label, type, source, group })),
      rows,
    };
  }

  if (cfg.chartType === 'kpi') {
    return {
      mode: 'kpi',
      objectType: obj.id,
      objectLabel: obj.label,
      recordHref: obj.recordHref,
      config: cfg,
      dateWindow: { from, to },
      totals,
      metrics: compiledMetrics.map(({ sql: _s, ...m }) => m),
      rows: [],
      series: [],
    };
  }

  // Grouped / aggregated mode (bar, hbar, stacked_bar, line, area, donut, pivot)
  const gField = cfg.groupBy ? byKey[cfg.groupBy] : null;
  const bField = cfg.breakDownBy && cfg.chartType !== 'donut' ? byKey[cfg.breakDownBy] : null;

  if (!gField) {
    // No dimension picked: return single "All records" row with all metrics.
    const row = { dimension: 'All records' };
    for (const m of compiledMetrics) row[m.key] = totals[m.key];
    return {
      mode: 'aggregate',
      objectType: obj.id,
      objectLabel: obj.label,
      recordHref: obj.recordHref,
      config: cfg,
      dateWindow: { from, to },
      totals,
      metrics: compiledMetrics.map(({ sql: _s, ...m }) => m),
      groupBy: null,
      breakDownBy: null,
      series: compiledMetrics.map((m) => ({ key: m.key, label: m.label, format: m.format })),
      rows: [row],
    };
  }

  const gExpr = dimExpr(gField, gField.type === 'date' ? cfg.dateBucket : 'none');

  if (bField) {
    // Two-dimensional grouping: uses primary metric (metric_0) for series/pivot values.
    const bExpr = dimExpr(bField, bField.type === 'date' ? cfg.breakDownBucket : 'none');
    const primaryMetric = compiledMetrics[0];
    const sql = `SELECT ${gExpr} AS dimension, ${bExpr} AS breakdown, ${primaryMetric.sql} AS value
      ${fromSql} ${whereSql}
      GROUP BY 1, 2
      ORDER BY 1 ASC, 3 DESC
      LIMIT 1000`;
    const { rows: rawRows } = await db.query(sql, params);

    const seriesTotals = new Map();
    const rowMap = new Map();
    for (const r of rawRows) {
      const dim = String(r.dimension ?? 'Unspecified');
      const brk = String(r.breakdown ?? 'Unspecified');
      const val = Number(r.value ?? 0);
      seriesTotals.set(brk, (seriesTotals.get(brk) || 0) + val);
      const entry = rowMap.get(dim) || { dimension: dim, __total: 0 };
      entry[brk] = (entry[brk] || 0) + val;
      entry.__total += val;
      rowMap.set(dim, entry);
    }

    const seriesKeys = [...seriesTotals.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k]) => k);
    let rows = [...rowMap.values()].map((r) => {
      const out = { dimension: r.dimension, __total: Math.round(r.__total * 100) / 100 };
      for (const sk of seriesKeys) out[sk] = r[sk] ?? 0;
      return out;
    });
    if (cfg.sortBy === 'dimension') {
      rows.sort((a, b) => (cfg.sortDir === 'asc' ? a.dimension.localeCompare(b.dimension) : b.dimension.localeCompare(a.dimension)));
    } else {
      rows.sort((a, b) => (cfg.sortDir === 'asc' ? a.__total - b.__total : b.__total - a.__total));
    }
    rows = rows.slice(0, cfg.limit);

    return {
      mode: 'breakdown',
      objectType: obj.id,
      objectLabel: obj.label,
      recordHref: obj.recordHref,
      config: cfg,
      dateWindow: { from, to },
      totals,
      metrics: compiledMetrics.map(({ sql: _s, ...m }) => m),
      groupBy: { key: gField.key, label: gField.label, type: gField.type },
      breakDownBy: { key: bField.key, label: bField.label, type: bField.type },
      series: seriesKeys.map((k) => ({ key: k, label: k, format: primaryMetric.format })),
      rows,
    };
  }

  // Single dimension with up to 5 metrics.
  let orderClause = `2 ${cfg.sortDir === 'asc' ? 'ASC' : 'DESC'}`;
  if (cfg.sortBy === 'dimension') orderClause = `1 ${cfg.sortDir === 'asc' ? 'ASC' : 'DESC'}`;
  else {
    const idx = compiledMetrics.findIndex((m) => m.key === cfg.sortBy);
    if (idx >= 0) orderClause = `${idx + 2} ${cfg.sortDir === 'asc' ? 'ASC' : 'DESC'}`;
  }
  const sql = `SELECT ${gExpr} AS dimension, ${compiledMetrics.map((m) => `${m.sql} AS ${m.key}`).join(', ')}
    ${fromSql} ${whereSql}
    GROUP BY 1
    ORDER BY ${orderClause}, 1 ASC
    LIMIT ${cfg.limit}`;
  const { rows: rawRows } = await db.query(sql, params);
  const rows = rawRows.map((r) => {
    const out = { dimension: String(r.dimension ?? 'Unspecified') };
    for (const m of compiledMetrics) out[m.key] = Number(r[m.key] ?? 0);
    return out;
  });

  return {
    mode: 'aggregate',
    objectType: obj.id,
    objectLabel: obj.label,
    recordHref: obj.recordHref,
    config: cfg,
    dateWindow: { from, to },
    totals,
    metrics: compiledMetrics.map(({ sql: _s, ...m }) => m),
    groupBy: { key: gField.key, label: gField.label, type: gField.type },
    breakDownBy: null,
    series: compiledMetrics.map((m) => ({ key: m.key, label: m.label, format: m.format })),
    rows,
  };
}

// ---------- Saved Custom Reports & Custom Dashboards CRUD ----------

async function attachReportDashboards(db, reports, access = FULL_ACCESS) {
  if (!reports.length) return reports;
  const ids = reports.map((r) => r.id);
  const where = ['cdr.report_id = ANY($1::text[])'];
  if (!access?.isOwner) where.push('d.owner_only = false');
  const { rows } = await db.query(
    `SELECT cdr.report_id, d.id, d.name
       FROM custom_dashboard_reports cdr
       JOIN custom_dashboards d ON d.id = cdr.dashboard_id
      WHERE ${where.join(' AND ')}
      ORDER BY d.is_default DESC, d.created_at ASC, d.id ASC`,
    [ids],
  );
  const byReport = new Map();
  for (const row of rows) {
    if (!byReport.has(row.report_id)) byReport.set(row.report_id, []);
    byReport.get(row.report_id).push({ id: row.id, name: row.name });
  }
  return reports.map((r) => ({ ...r, dashboards: byReport.get(r.id) || [] }));
}

/** The app's own reports can go on a dashboard too. Their ids have a colon (migration 095); the pages draw them. */
const readyMade = (id) => (String(id).includes(':') && !String(id).startsWith('custom:') ? reportCard(String(id)) : null);
/** What is on a dashboard that this person may see: their own reports, and the ready-made ones if they can open Finance. */
function canSeeOnDashboard(row, access) {
  if (readyMade(row.report_id)) return can(access, 'finance');
  const obj = REPORT_OBJECTS[row.object_type];
  return Boolean(obj && canReadObject(obj, access) && (!row.owner_only || access?.isOwner));
}
/** The ids that exist, in the order given. */
async function realReports(db, ids) {
  if (!ids.length) return [];
  const { rows } = await db.query('SELECT id FROM custom_reports WHERE id = ANY($1::text[])', [ids]);
  const saved = new Set(rows.map((r) => r.id));
  return ids.filter((id) => saved.has(id) || readyMade(id));
}

/** Puts a ready-made report on these dashboards and takes it off the others. */
export async function setReadyMadeDashboards(db, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const id = String(body?.report_id || '');
  if (!readyMade(id)) throw badRequest('That report does not exist');
  if (!Array.isArray(body?.dashboard_ids)) throw badRequest('dashboard_ids is required');
  const on = await syncReportDashboards(db, id, body.dashboard_ids);
  await audit(db, { actor: access?.actor || 'owner', action: 'update', recordType: 'custom_dashboards', recordId: id, after: { name: readyMade(id).title, dashboard_ids: on } });
  return { id, dashboard_ids: on };
}

async function syncReportDashboards(db, reportId, dashboardIds) {
  const uniqueIds = [...new Set(
    (Array.isArray(dashboardIds) ? dashboardIds : [])
      .filter((x) => typeof x === 'string' && x.trim())
      .map((x) => x.trim()),
  )];

  const { rows: existingMemberships } = await db.query(
    'SELECT dashboard_id FROM custom_dashboard_reports WHERE report_id = $1',
    [reportId],
  );
  const existingSet = new Set(existingMemberships.map((r) => r.dashboard_id));

  let validIds = [];
  if (uniqueIds.length) {
    const { rows: found } = await db.query(
      'SELECT id FROM custom_dashboards WHERE id = ANY($1::text[])',
      [uniqueIds],
    );
    const foundSet = new Set(found.map((r) => r.id));
    validIds = uniqueIds.filter((id) => foundSet.has(id));
  }
  const validSet = new Set(validIds);

  const toRemove = [...existingSet].filter((id) => !validSet.has(id));
  const toAdd = validIds.filter((id) => !existingSet.has(id));

  if (toRemove.length) {
    await db.query(
      'DELETE FROM custom_dashboard_reports WHERE report_id = $1 AND dashboard_id = ANY($2::text[])',
      [reportId, toRemove],
    );
  }
  if (toAdd.length) {
    await db.query(
      `INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width)
       SELECT d.id, $2, COALESCE((SELECT MAX(r.position) + 1 FROM custom_dashboard_reports r WHERE r.dashboard_id = d.id), 0), 1
       FROM unnest($1::text[]) AS d(id)
       ON CONFLICT (dashboard_id, report_id) DO NOTHING`,
      [toAdd, reportId],
    );
  }
  const touched = [...new Set([...toRemove, ...toAdd])];
  if (touched.length) {
    await db.query(
      'UPDATE custom_dashboards SET updated_at = now() WHERE id = ANY($1::text[])',
      [touched],
    );
  }
  return validIds;
}

export async function listCustomReports(db, { access = FULL_ACCESS, pinned = null, dashboardId = null } = {}) {
  const where = [];
  const params = [];
  if (!access?.isOwner) where.push('owner_only = false');
  if (pinned === true) where.push('pinned_to_dashboard = true');
  else if (pinned === false) where.push('pinned_to_dashboard = false');
  if (dashboardId === '__none__') {
    where.push('NOT EXISTS (SELECT 1 FROM custom_dashboard_reports cdr WHERE cdr.report_id = custom_reports.id)');
  } else if (dashboardId) {
    params.push(String(dashboardId));
    where.push(`EXISTS (SELECT 1 FROM custom_dashboard_reports cdr WHERE cdr.report_id = custom_reports.id AND cdr.dashboard_id = $${params.length})`);
  }
  const { rows } = await db.query(
    `SELECT * FROM custom_reports ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY pinned_to_dashboard DESC, dashboard_position ASC, updated_at DESC`,
    params,
  );
  const filtered = rows.filter((r) => {
    const obj = REPORT_OBJECTS[r.object_type];
    return obj && canReadObject(obj, access);
  });
  return attachReportDashboards(db, filtered, access);
}

export async function getCustomReport(db, id, { access = FULL_ACCESS } = {}) {
  const { rows } = await db.query('SELECT * FROM custom_reports WHERE id = $1', [id]);
  const row = rows[0];
  if (!row) throw notFound('Report not found');
  const obj = REPORT_OBJECTS[row.object_type];
  if (!obj || !canReadObject(obj, access) || (row.owner_only && !access?.isOwner)) {
    throw forbidden('You do not have access to this report');
  }
  const [enriched] = await attachReportDashboards(db, [row], access);
  return enriched;
}

export async function createCustomReport(db, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const name = String(body?.name || '').trim().slice(0, 120);
  if (!name) throw badRequest('Report name is required');
  const objectType = String(body?.object_type || '');
  const { obj, byKey } = await resolveObjectFields(db, objectType, access);
  const config = normalizeConfig(obj, body?.config || {}, byKey);
  const description = body?.description ? String(body.description).trim().slice(0, 500) : null;
  const hasDashIds = Array.isArray(body?.dashboard_ids);
  const pinned = body?.pinned_to_dashboard !== undefined
    ? Boolean(body.pinned_to_dashboard)
    : (hasDashIds ? body.dashboard_ids.length > 0 : false);
  const ownerOnly = obj.scope === 'owner' ? true : Boolean(body?.owner_only);
  const id = newId();
  const pos = Number.isFinite(Number(body?.dashboard_position)) ? Number(body.dashboard_position) : 0;

  const { rows } = await db.query(
    `INSERT INTO custom_reports (id, name, description, object_type, config, pinned_to_dashboard, dashboard_position, owner_only, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [id, name, description, objectType, JSON.stringify(config), pinned, pos, ownerOnly, access.actor || 'owner'],
  );
  if (hasDashIds) {
    const validIds = await syncReportDashboards(db, id, body.dashboard_ids);
    if (body?.pinned_to_dashboard === undefined && (validIds.length > 0) !== pinned) {
      rows[0].pinned_to_dashboard = validIds.length > 0;
      await db.query('UPDATE custom_reports SET pinned_to_dashboard = $2 WHERE id = $1', [id, rows[0].pinned_to_dashboard]);
    }
  }
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'create',
    recordType: 'custom_reports',
    recordId: id,
    after: { id, name, object_type: objectType },
  });
  const [enriched] = await attachReportDashboards(db, rows, access);
  return enriched;
}

export async function updateCustomReport(db, id, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const before = await getCustomReport(db, id, { access });
  const objectType = body?.object_type !== undefined ? String(body.object_type) : before.object_type;
  const { obj, byKey } = await resolveObjectFields(db, objectType, access);

  const name = body?.name !== undefined ? String(body.name).trim().slice(0, 120) : before.name;
  if (!name) throw badRequest('Report name is required');
  const description = body?.description !== undefined ? (body.description ? String(body.description).trim().slice(0, 500) : null) : before.description;
  const config = body?.config !== undefined ? normalizeConfig(obj, body.config, byKey) : before.config;
  const hasDashIds = Array.isArray(body?.dashboard_ids);
  let validDashIds = null;
  if (hasDashIds) {
    validDashIds = await syncReportDashboards(db, id, body.dashboard_ids);
  }
  const pinned = body?.pinned_to_dashboard !== undefined
    ? Boolean(body.pinned_to_dashboard)
    : (hasDashIds ? validDashIds.length > 0 : before.pinned_to_dashboard);
  const pos = body?.dashboard_position !== undefined && Number.isFinite(Number(body.dashboard_position)) ? Number(body.dashboard_position) : before.dashboard_position;
  const ownerOnly = obj.scope === 'owner' ? true : (body?.owner_only !== undefined ? Boolean(body.owner_only) : before.owner_only);

  const { rows } = await db.query(
    `UPDATE custom_reports
       SET name = $2, description = $3, object_type = $4, config = $5,
           pinned_to_dashboard = $6, dashboard_position = $7, owner_only = $8, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [id, name, description, objectType, JSON.stringify(config), pinned, pos, ownerOnly],
  );
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'update',
    recordType: 'custom_reports',
    recordId: id,
    before: { name: before.name, description: before.description, object_type: before.object_type },
    after: { name, description, object_type: objectType },
  });
  const [enriched] = await attachReportDashboards(db, rows, access);
  return enriched;
}

export async function duplicateCustomReport(db, id, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const src = await getCustomReport(db, id, { access });
  return createCustomReport(
    db,
    {
      name: `${src.name} (copy)`,
      description: src.description,
      object_type: src.object_type,
      config: src.config,
      pinned_to_dashboard: false,
      owner_only: src.owner_only,
    },
    { access },
  );
}

export async function deleteCustomReport(db, id, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const before = await getCustomReport(db, id, { access });
  await db.query('DELETE FROM custom_reports WHERE id = $1', [id]);
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'delete',
    recordType: 'custom_reports',
    recordId: id,
    before: { id, name: before.name, object_type: before.object_type },
  });
  return { ok: true, id };
}

// ---------- Custom Dashboards CRUD & Layout ----------

export async function listCustomDashboards(db, { access = FULL_ACCESS } = {}) {
  const where = access?.isOwner ? '' : 'WHERE owner_only = false';
  const { rows: dashboards } = await db.query(
    `SELECT * FROM custom_dashboards ${where} ORDER BY is_default DESC, created_at ASC, id ASC`,
  );
  if (!dashboards.length) return [];

  const dashIds = dashboards.map((d) => d.id);
  const { rows: links } = await db.query(
    `SELECT cdr.dashboard_id, cdr.report_id, r.object_type, r.owner_only
       FROM custom_dashboard_reports cdr
       LEFT JOIN custom_reports r ON r.id = cdr.custom_id
      WHERE cdr.dashboard_id = ANY($1::text[])
      ORDER BY cdr.position ASC, cdr.added_at ASC`,
    [dashIds],
  );

  const byDash = new Map();
  for (const link of links) {
    if (!canSeeOnDashboard(link, access)) continue;
    if (!byDash.has(link.dashboard_id)) byDash.set(link.dashboard_id, []);
    byDash.get(link.dashboard_id).push(link.report_id);
  }

  return dashboards.map((d) => {
    const reportIds = byDash.get(d.id) || [];
    return { ...d, report_count: reportIds.length, report_ids: reportIds };
  });
}

export async function getCustomDashboard(db, id, { access = FULL_ACCESS } = {}) {
  const { rows } = await db.query('SELECT * FROM custom_dashboards WHERE id = $1', [id]);
  const dashboard = rows[0];
  if (!dashboard) throw notFound('Dashboard not found');
  if (dashboard.owner_only && !access?.isOwner) {
    throw forbidden('You do not have access to this dashboard');
  }

  const { rows: linked } = await db.query(
    `SELECT r.*, cdr.report_id, cdr.position, cdr.width, cdr.grid_size, cdr.added_at
       FROM custom_dashboard_reports cdr
       LEFT JOIN custom_reports r ON r.id = cdr.custom_id
      WHERE cdr.dashboard_id = $1
      ORDER BY cdr.position ASC, cdr.added_at ASC`,
    [id],
  );
  const reports = linked.filter((r) => canSeeOnDashboard(r, access)).map(({ report_id: reportId, custom_id: _, ...r }) => (
    r.id ? r : { id: reportId, name: readyMade(reportId).title, ready_made: true, position: r.position, width: r.width, grid_size: r.grid_size, added_at: r.added_at }));

  return {
    ...dashboard,
    report_count: reports.length,
    report_ids: reports.map((r) => r.id),
    reports,
  };
}

/** What a new dashboard opens with, so it says something before you have made any report. */
const STARTER_REPORTS = ['tpl-rent-roll-by-property', 'tpl-deals-by-stage', 'tpl-loans-by-lender', 'tpl-late-tasks'];

/** Their ids, using a report you already have by that name and only making the ones you don't. */
async function starterReports(db, access) {
  const ids = [];
  for (const tpl of STARTER_REPORTS.map((id) => REPORT_TEMPLATES.find((t) => t.id === id))) {
    const { rows } = await db.query('SELECT id FROM custom_reports WHERE name = $1 AND object_type = $2 ORDER BY created_at LIMIT 1', [tpl.name, tpl.object_type]);
    ids.push(rows[0]?.id || (await createCustomReport(db, tpl, { access })).id);
  }
  return ids;
}

export async function createCustomDashboard(db, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const name = String(body?.name || '').trim().slice(0, 120);
  if (!name) throw badRequest('Dashboard name is required');
  const description = body?.description ? String(body.description).trim().slice(0, 500) : null;
  const isDefault = Boolean(body?.is_default);
  const ownerOnly = Boolean(body?.owner_only);
  const id = newId();

  const run = async (tx) => {
    if (isDefault) {
      await tx.query('UPDATE custom_dashboards SET is_default = false WHERE is_default = true');
    }
    await tx.query(
      `INSERT INTO custom_dashboards (id, name, description, is_default, owner_only, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, name, description, isDefault, ownerOnly, access.actor || 'owner'],
    );
    const wanted = body?.starter === true ? await starterReports(tx, access) : body?.report_ids;
    if (Array.isArray(wanted) && wanted.length) {
      const uniqueIds = [...new Set(wanted.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];
      if (uniqueIds.length) {
        const ordered = await realReports(tx, uniqueIds);
        for (let i = 0; i < ordered.length; i += 1) {
          await tx.query(
            `INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width)
             VALUES ($1, $2, $3, 1)
             ON CONFLICT (dashboard_id, report_id) DO NOTHING`,
            [id, ordered[i], i],
          );
        }
      }
    }
    await audit(tx, {
      actor: access?.actor || 'owner',
      action: 'create',
      recordType: 'custom_dashboards',
      recordId: id,
      after: { id, name, description, is_default: isDefault },
    });
  };
  if (typeof db.transaction === 'function') await db.transaction(run);
  else await run(db);

  return getCustomDashboard(db, id, { access });
}

export async function updateCustomDashboard(db, id, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const before = await getCustomDashboard(db, id, { access });
  const name = body?.name !== undefined ? String(body.name || '').trim().slice(0, 120) : before.name;
  if (!name) throw badRequest('Dashboard name is required');
  const description = body?.description !== undefined
    ? (body.description ? String(body.description).trim().slice(0, 500) : null)
    : before.description;
  const isDefault = body?.is_default !== undefined ? Boolean(body.is_default) : before.is_default;
  const ownerOnly = body?.owner_only !== undefined ? Boolean(body.owner_only) : before.owner_only;

  const run = async (tx) => {
    if (isDefault) {
      await tx.query('UPDATE custom_dashboards SET is_default = false WHERE is_default = true AND id <> $1', [id]);
    }
    await tx.query(
      `UPDATE custom_dashboards
          SET name = $2, description = $3, is_default = $4, owner_only = $5, updated_at = now()
        WHERE id = $1`,
      [id, name, description, isDefault, ownerOnly],
    );
    await audit(tx, {
      actor: access?.actor || 'owner',
      action: 'update',
      recordType: 'custom_dashboards',
      recordId: id,
      before: { name: before.name, description: before.description, is_default: before.is_default },
      after: { name, description, is_default: isDefault },
    });
  };
  if (typeof db.transaction === 'function') await db.transaction(run);
  else await run(db);

  return getCustomDashboard(db, id, { access });
}

export async function duplicateCustomDashboard(db, id, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const src = await getCustomDashboard(db, id, { access });
  const newDashId = newId();
  const copyName = `${src.name} (copy)`.slice(0, 120);

  const run = async (tx) => {
    await tx.query(
      `INSERT INTO custom_dashboards (id, name, description, is_default, owner_only, created_by)
       VALUES ($1, $2, $3, false, $4, $5)`,
      [newDashId, copyName, src.description, src.owner_only, access.actor || 'owner'],
    );
    for (let i = 0; i < src.reports.length; i += 1) {
      const r = src.reports[i];
      await tx.query(
        `INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width, grid_size)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (dashboard_id, report_id) DO NOTHING`,
        [newDashId, r.id, r.position ?? i, Number(r.width) === 2 ? 2 : 1, r.grid_size ? JSON.stringify(r.grid_size) : null],
      );
    }
    await audit(tx, {
      actor: access?.actor || 'owner',
      action: 'duplicate',
      recordType: 'custom_dashboards',
      recordId: newDashId,
      after: { id: newDashId, name: copyName, source_id: id },
    });
  };
  if (typeof db.transaction === 'function') await db.transaction(run);
  else await run(db);

  return getCustomDashboard(db, newDashId, { access });
}

export async function deleteCustomDashboard(db, id, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const { rows } = await db.query('SELECT id, name FROM custom_dashboards WHERE id = $1', [id]);
  if (!rows[0]) throw notFound('Dashboard not found');
  await db.query('DELETE FROM custom_dashboards WHERE id = $1', [id]);
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'delete',
    recordType: 'custom_dashboards',
    recordId: id,
    before: { id, name: rows[0].name },
  });
  return { ok: true, id };
}

export async function addReportToDashboard(db, dashboardId, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const { rows: dRows } = await db.query('SELECT id, name FROM custom_dashboards WHERE id = $1', [dashboardId]);
  if (!dRows[0]) throw notFound('Dashboard not found');
  const reportId = String(body?.report_id || '').trim();
  if (!reportId) throw badRequest('report_id is required');
  if (!readyMade(reportId)) await getCustomReport(db, reportId, { access });
  const width = Number(body?.width) === 2 ? 2 : 1;
  const hasPos = body?.position !== undefined && Number.isFinite(Number(body.position));

  if (hasPos) {
    await db.query(
      `INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (dashboard_id, report_id) DO UPDATE SET position = EXCLUDED.position, width = EXCLUDED.width`,
      [dashboardId, reportId, Math.max(0, Math.round(Number(body.position))), width],
    );
  } else {
    await db.query(
      `INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width)
       VALUES ($1, $2, COALESCE((SELECT MAX(position) + 1 FROM custom_dashboard_reports WHERE dashboard_id = $1), 0), $3)
       ON CONFLICT (dashboard_id, report_id) DO UPDATE SET width = EXCLUDED.width`,
      [dashboardId, reportId, width],
    );
  }
  await db.query('UPDATE custom_dashboards SET updated_at = now() WHERE id = $1', [dashboardId]);
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'add_report',
    recordType: 'custom_dashboards',
    recordId: dashboardId,
    after: { name: dRows[0].name, report_id: reportId, width },
  });
  return getCustomDashboard(db, dashboardId, { access });
}

export async function removeReportFromDashboard(db, dashboardId, reportId, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const { rows: dRows } = await db.query('SELECT id, name FROM custom_dashboards WHERE id = $1', [dashboardId]);
  if (!dRows[0]) throw notFound('Dashboard not found');
  await db.query(
    'DELETE FROM custom_dashboard_reports WHERE dashboard_id = $1 AND report_id = $2',
    [dashboardId, reportId],
  );
  await db.query('UPDATE custom_dashboards SET updated_at = now() WHERE id = $1', [dashboardId]);
  await audit(db, {
    actor: access?.actor || 'owner',
    action: 'remove_report',
    recordType: 'custom_dashboards',
    recordId: dashboardId,
    after: { name: dRows[0].name, report_id: reportId },
  });
  return getCustomDashboard(db, dashboardId, { access });
}

export async function updateDashboardLayout(db, dashboardId, body, { access = FULL_ACCESS } = {}) {
  requireOwner(access);
  const { rows: dRows } = await db.query('SELECT id, name FROM custom_dashboards WHERE id = $1', [dashboardId]);
  if (!dRows[0]) throw notFound('Dashboard not found');

  const run = async (tx) => {
    if (Array.isArray(body?.items)) {
      if (!body.items.length) throw badRequest('items cannot be empty');
      for (let i = 0; i < body.items.length; i += 1) {
        const item = body.items[i];
        const rid = String(item?.report_id || '').trim();
        if (!rid) continue;
        const pos = Number.isFinite(Number(item?.position)) ? Math.max(0, Math.round(Number(item.position))) : i;
        const size = item?.grid_size;
        if (size != null && !isGridSize(size)) throw badRequest('Invalid report size');
        const width = Number(item?.width) === 2 ? 2 : 1;
        await tx.query(
          `UPDATE custom_dashboard_reports
              SET position = $3, width = $4, grid_size = $5
            WHERE dashboard_id = $1 AND report_id = $2`,
          [dashboardId, rid, pos, width, size ? JSON.stringify(size) : null],
        );
      }
    } else if (Array.isArray(body?.report_ids)) {
      const uniqueIds = [...new Set(body.report_ids.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];
      const { rows: existing } = await tx.query(
        'SELECT report_id FROM custom_dashboard_reports WHERE dashboard_id = $1',
        [dashboardId],
      );
      const existingSet = new Set(existing.map((r) => r.report_id));

      const validIds = await realReports(tx, uniqueIds);
      const validSet = new Set(validIds);

      const toRemove = [...existingSet].filter((rid) => !validSet.has(rid));
      if (toRemove.length) {
        await tx.query(
          'DELETE FROM custom_dashboard_reports WHERE dashboard_id = $1 AND report_id = ANY($2::text[])',
          [dashboardId, toRemove],
        );
      }

      const toAdd = validIds.filter((rid) => !existingSet.has(rid));
      if (toAdd.length) {
        await tx.query(
          `INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width)
           SELECT $1, v.rid,
                  COALESCE((SELECT MAX(r.position) + 1 FROM custom_dashboard_reports r WHERE r.dashboard_id = $1), 0) + (v.ord - 1),
                  1
           FROM unnest($2::text[]) WITH ORDINALITY AS v(rid, ord)
           ON CONFLICT (dashboard_id, report_id) DO NOTHING`,
          [dashboardId, toAdd],
        );
      }
    } else {
      throw badRequest('Provide items or report_ids to update dashboard layout');
    }
    await tx.query('UPDATE custom_dashboards SET updated_at = now() WHERE id = $1', [dashboardId]);
    await audit(tx, {
      actor: access?.actor || 'owner',
      action: 'update_layout',
      recordType: 'custom_dashboards',
      recordId: dashboardId,
      after: {
        name: dRows[0].name,
        ...(Array.isArray(body?.items) ? { tile_count: body.items.length } : { report_count: body.report_ids.length }),
      },
    });
  };

  if (typeof db.transaction === 'function') await db.transaction(run);
  else await run(db);

  return getCustomDashboard(db, dashboardId, { access });
}

