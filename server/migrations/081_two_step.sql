-- Two-step sign-in: a six-digit code from an authenticator app after the password. Kept apart from
-- `users` so the key is never read along with a person's details.
CREATE TABLE user_two_step (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret text NOT NULL,                       -- encrypted when APP_SECRET is set
  enabled_at timestamptz,                     -- null until the first code is checked
  last_step bigint NOT NULL DEFAULT 0,        -- a code works once
  recovery text[] NOT NULL DEFAULT '{}',      -- hashes of the unused recovery codes
  created_at timestamptz NOT NULL DEFAULT now()
);
