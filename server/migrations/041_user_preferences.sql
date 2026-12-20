-- Per-user account preferences (e.g. mobile bottom navigation tabs).
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS preferences jsonb NOT NULL DEFAULT '{}'::jsonb;
