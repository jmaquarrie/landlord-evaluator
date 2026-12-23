-- Approved emails wait here for n8n or Hermes to collect them (F-378). claimed_at: handed to a sender,
-- so it is never handed out twice. queued_at: when the owner last asked for it to go, if not when approved.
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS claimed_by text;
ALTER TABLE approvals ADD COLUMN IF NOT EXISTS queued_at timestamptz;
UPDATE settings SET value = jsonb_set(value, '{points}', '{"email_unsent": 45}'::jsonb || coalesce(value->'points', '{}'::jsonb)) WHERE key = 'daily_brief';
