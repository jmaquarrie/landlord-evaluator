-- FreeAgent: one connection per owning entity (each company or landlord has its own FreeAgent account).
CREATE TABLE freeagent_connections (
  entity_id text PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  environment text NOT NULL DEFAULT 'live' CHECK (environment IN ('live', 'sandbox')),
  access_token text NOT NULL,   -- encrypted when APP_SECRET is set
  refresh_token text NOT NULL,  -- encrypted when APP_SECRET is set
  expires_at timestamptz NOT NULL,
  company_name text,
  company_type text,
  connected_at timestamptz NOT NULL DEFAULT now(),
  last_sync_at timestamptz,
  last_error text
);

CREATE TABLE freeagent_oauth_states (
  state text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_accounts (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'freeagent',
  external_url text UNIQUE,
  name text NOT NULL,
  account_type text,
  currency text,
  current_balance numeric(14,2),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE bank_transactions (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  bank_account_id text NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  external_url text UNIQUE,
  dated_on date NOT NULL,
  amount numeric(14,2) NOT NULL,
  description text,
  unexplained_amount numeric(14,2),
  statement_id text REFERENCES statements(id) ON DELETE SET NULL,
  match_status text NOT NULL DEFAULT 'unmatched' CHECK (match_status IN ('unmatched', 'matched', 'ignored')),
  matched_by text,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bank_transactions_entity_date ON bank_transactions (entity_id, dated_on);

-- Matching agent payments to statements: how many days after the statement period the money may land.
INSERT INTO settings (key, value) VALUES ('reconciliation', '{"daysBefore": 5, "daysAfter": 21, "alertAfterDays": 14, "toleranceGbp": 0.01}');
