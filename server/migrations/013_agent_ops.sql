-- Phase 4: approval queue, AI token log and monthly cap, document search.

-- Anything an assistant (Hermes, n8n) wants to do that leaves the system or changes money waits
-- here. The app never carries it out: the executor polls for approved items, does them and reports.
CREATE TABLE approvals (
  id text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'other',
  title text NOT NULL,
  summary text,
  payload jsonb NOT NULL DEFAULT '{}',
  record_type text,
  record_id text,
  entity_id text REFERENCES entities(id) ON DELETE SET NULL,
  executor text NOT NULL DEFAULT 'n8n',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'done', 'failed', 'expired')),
  requested_by text NOT NULL DEFAULT 'automation',
  decided_by text,
  decided_at timestamptz,
  decision_note text,
  executed_at timestamptz,
  result jsonb,
  expires_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX approvals_status ON approvals (status, created_at DESC);

-- Every AI call: in-app ones are logged automatically, Hermes and n8n report theirs.
CREATE TABLE ai_usage (
  id text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  job text NOT NULL,
  provider text,
  model text,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  cost_gbp numeric(10,4) NOT NULL DEFAULT 0,
  actor text,
  ok boolean NOT NULL DEFAULT true,
  note text
);
CREATE INDEX ai_usage_at ON ai_usage (at DESC);

-- Text pulled out of attachments (PDF, text), searchable.
ALTER TABLE attachments
  ADD COLUMN text_content text,
  ADD COLUMN text_status text,
  ADD COLUMN search tsvector;
CREATE INDEX attachments_search ON attachments USING gin (search);

INSERT INTO settings (key, value) VALUES
 ('ai_budget', '{"monthlyCapGbp": 5, "warnAtPercent": 80,
   "pricesPerMillionTokensGbp": {"default": {"in": 0, "out": 0}}}'),
 ('approvals', '{"expireAfterDays": 14, "notify": true}');
