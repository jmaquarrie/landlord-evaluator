-- "Remind me later" on an email: hidden from To do until this time, then back at the top.
ALTER TABLE emails ADD COLUMN IF NOT EXISTS remind_at timestamptz;
CREATE INDEX IF NOT EXISTS emails_remind_at ON emails (remind_at) WHERE remind_at IS NOT NULL;
