-- Recipes, Calls and Transcription Inbox schema.
-- Default providers are mock so zero real calls or SMS are placed until explicitly enabled.

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS do_not_call boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS preferred_channel text CHECK (preferred_channel IS NULL OR preferred_channel IN ('email', 'sms', 'call')),
  ADD COLUMN IF NOT EXISTS notes text;

CREATE TABLE IF NOT EXISTS recipes (
  id text PRIMARY KEY,
  slug text UNIQUE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  enabled boolean NOT NULL DEFAULT true,
  is_example boolean NOT NULL DEFAULT false,
  trigger jsonb NOT NULL DEFAULT '{"kind":"manual"}',
  inputs jsonb NOT NULL DEFAULT '[]',
  limits jsonb NOT NULL DEFAULT '{}',
  steps jsonb NOT NULL DEFAULT '[]',
  tags text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recipes_enabled ON recipes (enabled);

CREATE TABLE IF NOT EXISTS recipe_versions (
  id text PRIMARY KEY,
  recipe_id text NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  version integer NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (recipe_id, version)
);

CREATE TABLE IF NOT EXISTS recipe_runs (
  id text PRIMARY KEY,
  recipe_id text NOT NULL,
  recipe_version integer NOT NULL,
  dry_run boolean NOT NULL DEFAULT false,
  mock_scenario text,
  inputs jsonb NOT NULL DEFAULT '{}',
  limits jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'waiting', 'awaiting_approval', 'paused', 'completed', 'failed', 'cancelled', 'expired')),
  current_step_id text,
  context jsonb NOT NULL DEFAULT '{}',
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  expires_at timestamptz,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  created_by text NOT NULL DEFAULT 'owner',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recipe_runs_status ON recipe_runs (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS recipe_runs_recipe ON recipe_runs (recipe_id, started_at DESC);

CREATE TABLE IF NOT EXISTS recipe_step_runs (
  id text PRIMARY KEY,
  run_id text NOT NULL REFERENCES recipe_runs(id) ON DELETE CASCADE,
  step_id text NOT NULL,
  parent_step_run_id text REFERENCES recipe_step_runs(id) ON DELETE CASCADE,
  item_index integer,
  item_value jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'waiting', 'succeeded', 'failed', 'skipped')),
  attempt integer NOT NULL DEFAULT 1,
  wake_at timestamptz,
  waiting_for jsonb,
  resolved_config jsonb,
  output jsonb,
  error text,
  idempotency_key text UNIQUE,
  lease_until timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recipe_step_runs_run ON recipe_step_runs (run_id, created_at ASC);
CREATE INDEX IF NOT EXISTS recipe_step_runs_due ON recipe_step_runs (status, wake_at) WHERE status IN ('pending', 'waiting');

CREATE TABLE IF NOT EXISTS recipe_events (
  id text PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  matched_step_run_id text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);
CREATE INDEX IF NOT EXISTS recipe_events_kind ON recipe_events (kind, received_at DESC);

CREATE TABLE IF NOT EXISTS call_records (
  id text PRIMARY KEY,
  direction text NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  provider text NOT NULL DEFAULT 'mock',
  provider_call_id text NOT NULL,
  from_number text,
  to_number text,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  run_id text REFERENCES recipe_runs(id) ON DELETE SET NULL,
  step_run_id text REFERENCES recipe_step_runs(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  duration_sec integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'no_answer', 'voicemail', 'busy', 'failed')),
  recording_url text,
  recording_expires_at timestamptz,
  transcript jsonb NOT NULL DEFAULT '[]',
  summary text NOT NULL DEFAULT '',
  action_items jsonb NOT NULL DEFAULT '[]',
  extracted jsonb,
  triage jsonb NOT NULL DEFAULT '{"urgency":"normal","category":"other","reasons":[]}',
  inbox_state text NOT NULL DEFAULT 'new' CHECK (inbox_state IN ('new', 'read', 'forwarded', 'actioned', 'archived')),
  forwarded_to text,
  retain_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, provider_call_id)
);
CREATE INDEX IF NOT EXISTS call_records_inbox ON call_records (inbox_state, started_at DESC);
CREATE INDEX IF NOT EXISTS call_records_run ON call_records (run_id);

CREATE TABLE IF NOT EXISTS recipe_audit_events (
  id text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  run_id text,
  step_run_id text,
  actor text NOT NULL,
  type text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS recipe_audit_run ON recipe_audit_events (run_id, at DESC);
CREATE INDEX IF NOT EXISTS recipe_audit_at ON recipe_audit_events (at DESC);

CREATE TABLE IF NOT EXISTS recipe_approval_tokens (
  id text PRIMARY KEY,
  approval_id text NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  decision text NOT NULL CHECK (decision IN ('approve', 'reject')),
  choice_key text,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recipe_mock_emails (
  id text PRIMARY KEY,
  run_id text,
  step_run_id text,
  account text NOT NULL DEFAULT 'personal',
  direction text NOT NULL DEFAULT 'out' CHECK (direction IN ('out', 'in')),
  from_address text,
  to_addresses text[] NOT NULL DEFAULT '{}',
  subject text,
  body text,
  message_id text NOT NULL,
  thread_id text NOT NULL,
  idempotency_key text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recipe_mock_emails_thread ON recipe_mock_emails (thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS recipe_mock_emails_run ON recipe_mock_emails (run_id, created_at ASC);

CREATE TABLE IF NOT EXISTS recipe_calendar_events (
  id text PRIMARY KEY,
  run_id text,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  calendar text NOT NULL DEFAULT 'personal' CHECK (calendar IN ('personal', 'work')),
  title text NOT NULL,
  start_at timestamptz,
  end_at timestamptz,
  tentative boolean NOT NULL DEFAULT true,
  confirmed_at timestamptz,
  confirmation_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS property_log_entries (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  run_id text,
  call_id text,
  entry_type text NOT NULL DEFAULT 'note',
  text text NOT NULL,
  attachments jsonb NOT NULL DEFAULT '[]',
  created_by text NOT NULL DEFAULT 'engine',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS property_log_property ON property_log_entries (property_id, created_at DESC);

CREATE TABLE IF NOT EXISTS recipe_idempotency (
  key text PRIMARY KEY,
  provider text NOT NULL,
  response jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES
  ('recipe_kill_switch', '{"enabled":false,"reason":"","updatedAt":null,"updatedBy":null}'),
  ('recipe_limits', '{"ownerName":"","forwardEmail":"","maxCallsPerDay":10,"maxAttemptsPerContactPerDay":2,"defaultMaxCallsPerRun":5,"defaultMaxCallMinutes":8,"defaultExpiresAfterDays":14,"recordingRetentionDays":90,"callHours":{"start":"09:00","end":"18:00","days":[1,2,3,4,5,6]},"cottageNumber":"","personalCalendar":"personal","workCalendar":"work"}'),
  ('recipe_triage', '{"rules":[{"id":"urgent","label":"Urgent calls","enabled":true,"match":{"urgency":"urgent"},"actions":["push","forward"]},{"id":"property","label":"Property file contacts (agent, tenant, trade)","enabled":true,"match":{"inPropertyFile":true},"actions":["forward","logProperty"]},{"id":"finance_legal","label":"Finance or legal (broker, solicitor, lender)","enabled":true,"match":{"categories":["finance","legal"]},"actions":["forward"]},{"id":"spam","label":"Spam","enabled":true,"match":{"categories":["spam"]},"actions":["archiveSilent"],"retainDays":7},{"id":"default","label":"Everything else","enabled":true,"match":{"always":true},"actions":["inbox","digest"]}]}'),
  ('recipe_providers', '{"calls":"mock","sms":"mock","email":"mock","notify":"mock","vapiPhoneNumberId":"","vapiAssistantId":"","vapiInboundAssistantId":"","twilioFromNumber":"","ntfyUrl":"","ntfyTopic":""}')
ON CONFLICT DO NOTHING;
