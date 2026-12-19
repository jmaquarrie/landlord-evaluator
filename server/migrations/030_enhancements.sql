-- NectarOS enhancements migration: companies, viewings, email tags, engagement agent,
-- deal candidate photos & undoable dismiss, weekly AI summaries, and new settings defaults.

CREATE TABLE IF NOT EXISTS companies (
  id text PRIMARY KEY,
  name text NOT NULL,
  kind text,
  website text,
  email text,
  phone text,
  address text,
  notes text,
  tags text[] NOT NULL DEFAULT '{}',
  custom jsonb NOT NULL DEFAULT '{}',
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS companies_name ON companies (name);

ALTER TABLE contacts ADD COLUMN IF NOT EXISTS company_id text REFERENCES companies(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS contacts_company_id ON contacts (company_id);

CREATE TABLE IF NOT EXISTS viewings (
  id text PRIMARY KEY,
  deal_id text REFERENCES deals(id) ON DELETE SET NULL,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  title text NOT NULL,
  address text,
  postcode text,
  scheduled_for timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'completed', 'cancelled')),
  checklist jsonb NOT NULL DEFAULT '{}',
  notes text,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  company_id text REFERENCES companies(id) ON DELETE SET NULL,
  custom jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS viewings_scheduled ON viewings (scheduled_for);

ALTER TABLE emails ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS emails_tags ON emails USING gin (tags);

ALTER TABLE engagement_plans ADD COLUMN IF NOT EXISTS agent text;

ALTER TABLE deal_candidates ADD COLUMN IF NOT EXISTS photos jsonb NOT NULL DEFAULT '[]';
ALTER TABLE deal_candidates ADD COLUMN IF NOT EXISTS dismissed_at timestamptz;
ALTER TABLE deal_candidates ADD COLUMN IF NOT EXISTS dismiss_batch_id text;

CREATE TABLE IF NOT EXISTS weekly_summaries (
  id text PRIMARY KEY,
  week_key text NOT NULL UNIQUE,
  generated_at timestamptz NOT NULL DEFAULT now(),
  summary text NOT NULL,
  metrics jsonb NOT NULL DEFAULT '{}'
);

INSERT INTO settings (key, value) VALUES
  ('agent_defaults', '{"chat":"","deals":"","research":"","email_sync":"","engagement":"","finance":""}'),
  ('model_costs', '{}'),
  ('engagement_autofill', '[]'),
  ('calendar_sync', '{"webhookUrl":"","enabled":false,"syncViewings":true,"syncTasks":true}')
ON CONFLICT DO NOTHING;
