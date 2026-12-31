ALTER TABLE call_records ADD COLUMN IF NOT EXISTS remind_at timestamptz;

-- Keep text messages out of call analytics, recordings and voice workflows.
CREATE TABLE IF NOT EXISTS vapi_sms (
  id text PRIMARY KEY, session_id text NOT NULL, phone text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  body text NOT NULL, sent_at timestamptz NOT NULL,
  inbox_state text NOT NULL CHECK (inbox_state IN ('new','read','archived')),
  remind_at timestamptz
);
CREATE INDEX IF NOT EXISTS vapi_sms_recent ON vapi_sms(sent_at DESC);
