-- Autopilot scheduling, autonomy tiers/undo windows, magic-link portals,
-- WebAuthn passkeys, and event-driven recipe deduplication.

ALTER TABLE approvals
  ADD COLUMN IF NOT EXISTS auto_approve_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS autonomy_tier TEXT;

CREATE INDEX IF NOT EXISTS approvals_auto_approve_idx
  ON approvals (auto_approve_at)
  WHERE status = 'pending' AND auto_approve_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS portal_links (
  id                TEXT PRIMARY KEY,
  token_hash        TEXT NOT NULL UNIQUE,
  kind              TEXT NOT NULL CHECK (kind IN ('contractor_job', 'tenant_repair', 'compliance_upload')),
  property_id       TEXT REFERENCES properties(id) ON DELETE CASCADE,
  project_id        TEXT REFERENCES projects(id) ON DELETE CASCADE,
  compliance_id     TEXT REFERENCES compliance_items(id) ON DELETE SET NULL,
  contact_id        TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  title             TEXT,
  instructions      TEXT,
  recipient_name    TEXT,
  max_submissions   INTEGER NOT NULL DEFAULT 1,
  submissions_count INTEGER NOT NULL DEFAULT 0,
  expires_at        TIMESTAMPTZ NOT NULL,
  revoked_at        TIMESTAMPTZ,
  created_by        TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS portal_links_active_idx
  ON portal_links (expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS passkeys (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id   TEXT NOT NULL UNIQUE,
  public_key_spki TEXT NOT NULL,
  alg             INTEGER NOT NULL DEFAULT -7,
  sign_count      BIGINT NOT NULL DEFAULT 0,
  transports      JSONB NOT NULL DEFAULT '[]'::jsonb,
  label           TEXT NOT NULL DEFAULT 'Passkey',
  last_used_at    TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS passkeys_user_idx ON passkeys (user_id);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('register', 'login')),
  user_id    TEXT REFERENCES users(id) ON DELETE CASCADE,
  challenge  TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webauthn_challenges_exp_idx ON webauthn_challenges (expires_at);

CREATE TABLE IF NOT EXISTS autopilot_runs (
  job_key      TEXT PRIMARY KEY,
  last_run_at  TIMESTAMPTZ,
  last_ok      BOOLEAN,
  last_summary TEXT,
  last_error   TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recipe_event_dedupe (
  event_key  TEXT PRIMARY KEY,
  recipe_id  TEXT NOT NULL,
  run_id     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
