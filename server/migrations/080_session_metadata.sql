-- Session metadata for active-session management (device label, IP, last seen).
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at timestamptz DEFAULT now();
UPDATE sessions SET id = substr(token_hash, 1, 16) WHERE id IS NULL;
CREATE INDEX IF NOT EXISTS sessions_user_seen_idx ON sessions (user_id, last_seen_at DESC);
