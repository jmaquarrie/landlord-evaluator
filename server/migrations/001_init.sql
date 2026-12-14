-- Phase 0 schema: the system of record.
-- Conventions: text ids (uuid strings, or ids carried over from the browser app),
-- created_at/updated_at on every record, `custom jsonb` for user-defined fields
-- (validated against field_definitions), and every write recorded in audit_log.

-- People who own shares in entities (you, your wife, JV partners).
CREATE TABLE people (
  id text PRIMARY KEY,
  name text NOT NULL,
  email text,
  phone text,
  notes text,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Owning entities: a joint personal holding, a sole holding, a Ltd company, a JV.
CREATE TABLE entities (
  id text PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('sole', 'joint', 'ltd_company', 'llp', 'partnership', 'trust', 'other')),
  color text,
  company_number text,
  freeagent_account text,
  married_couple boolean NOT NULL DEFAULT false, -- joint holdings: 50/50 income tax rule unless Form 17
  notes text,
  custom jsonb NOT NULL DEFAULT '{}',
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Dated shares. Beneficial interest for personal holdings, shareholding for companies.
CREATE TABLE entity_shares (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id),
  person_id text NOT NULL REFERENCES people(id),
  share numeric(9,6) NOT NULL CHECK (share > 0 AND share <= 1),
  kind text NOT NULL DEFAULT 'beneficial' CHECK (kind IN ('beneficial', 'shareholding')),
  effective_from date NOT NULL,
  effective_to date,
  form17_signed_on date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id),
  name text NOT NULL,
  address text,
  postcode text,
  uprn text,
  nation text NOT NULL DEFAULT 'england' CHECK (nation IN ('england', 'scotland', 'wales', 'ni')),
  tenure text,
  status text NOT NULL DEFAULT 'owned',
  acquired_on date,
  letting_agent_id text,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Ownership history, so a transfer into a company keeps past years correct.
CREATE TABLE property_ownership (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  entity_id text NOT NULL REFERENCES entities(id),
  owned_from date NOT NULL,
  owned_to date,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Deals keep the browser app's deal object in `data` so the BRR engine reads it unchanged.
CREATE TABLE deals (
  id text PRIMARY KEY,
  entity_id text REFERENCES entities(id),
  property_id text REFERENCES properties(id),
  stage text NOT NULL DEFAULT 'Lead',
  data jsonb NOT NULL DEFAULT '{}',
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE contacts (
  id text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'other',
  name text NOT NULL,
  company text,
  email text,
  phone text,
  trades text[] NOT NULL DEFAULT '{}',
  tags text[] NOT NULL DEFAULT '{}',
  core_team boolean NOT NULL DEFAULT false,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- A contact's role on any record (selling agent on a deal, builder on a project).
CREATE TABLE record_links (
  id text PRIMARY KEY,
  contact_id text NOT NULL REFERENCES contacts(id),
  record_type text NOT NULL,
  record_id text NOT NULL,
  role text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id text PRIMARY KEY,
  entity_id text REFERENCES entities(id),
  property_id text REFERENCES properties(id),
  deal_id text REFERENCES deals(id),
  name text NOT NULL,
  template_id text, -- a specific template version: editing a template never changes a running project
  stage text,
  data jsonb NOT NULL DEFAULT '{}',
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE tasks (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id),
  name text NOT NULL,
  stage text,
  owner_contact_id text REFERENCES contacts(id),
  depends_on text[] NOT NULL DEFAULT '{}',
  offset_days integer NOT NULL DEFAULT 0,
  due_on date,
  done_at timestamptz,
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE loans (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id),
  property_id text REFERENCES properties(id),
  lender text NOT NULL,
  product text,
  balance numeric(14,2),
  rate numeric(7,4),
  rate_type text,
  fixed_until date,
  term_end date,
  erc text,
  personal_guarantee_by text[] NOT NULL DEFAULT '{}',
  notes text,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE insurance_policies (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id),
  property_id text REFERENCES properties(id),
  insurer text NOT NULL,
  policy_number text,
  renews_on date,
  sum_insured numeric(14,2),
  rebuild_cost numeric(14,2),
  premium numeric(12,2),
  notes text,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE compliance_items (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id),
  rule_key text NOT NULL,
  last_done date,
  next_due date,
  status text NOT NULL DEFAULT 'ok',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Every amount belongs to one entity, and usually one property.
CREATE TABLE ledger_lines (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id),
  property_id text REFERENCES properties(id),
  date date NOT NULL,
  amount numeric(14,2) NOT NULL,
  category text NOT NULL,
  capital_or_revenue text CHECK (capital_or_revenue IN ('capital', 'revenue')),
  source text,
  external_ref text,
  description text,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Files and photos on any record. Stored on disk (Phase 0); Google Drive later.
CREATE TABLE attachments (
  id text PRIMARY KEY,
  record_type text NOT NULL,
  record_id text NOT NULL,
  filename text NOT NULL,
  mime text,
  size integer,
  storage text NOT NULL DEFAULT 'local',
  storage_key text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_record ON attachments (record_type, record_id);

-- ---------- Configuration: everything the user can change in Settings ----------
CREATE TABLE field_definitions (
  id text PRIMARY KEY,
  record_type text NOT NULL,
  key text NOT NULL,
  label text NOT NULL,
  type text NOT NULL CHECK (type IN ('text', 'number', 'currency', 'date', 'boolean', 'select', 'multiselect', 'url', 'email')),
  options jsonb NOT NULL DEFAULT '[]',
  required boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (record_type, key)
);

CREATE TABLE pipelines (
  id text PRIMARY KEY,
  record_type text NOT NULL,
  name text NOT NULL,
  stages jsonb NOT NULL DEFAULT '[]',
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Versioned templates (project templates, checklists, email templates).
-- A new version is a new row; old versions stay for projects that use them.
CREATE TABLE templates (
  id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  version integer NOT NULL,
  body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, name, version)
);

-- Editable lists: trades, contact kinds, cost categories, tags.
CREATE TABLE lists (
  key text PRIMARY KEY,
  items jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Settings and rate tables, each with an effective date.
CREATE TABLE settings (
  key text NOT NULL,
  effective_from date NOT NULL DEFAULT '1900-01-01',
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, effective_from)
);

CREATE TABLE automation_rules (
  id text PRIMARY KEY,
  name text NOT NULL,
  trigger text NOT NULL,
  conditions jsonb NOT NULL DEFAULT '{}',
  action jsonb NOT NULL DEFAULT '{}',
  needs_approval boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The browser app's non-deal state (assumptions, buy box, settings, area rents).
CREATE TABLE app_state (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Who changed what, including the AI agent (actor = 'hermes').
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  action text NOT NULL,
  record_type text NOT NULL,
  record_id text NOT NULL,
  before jsonb,
  after jsonb
);
CREATE INDEX audit_record ON audit_log (record_type, record_id);
