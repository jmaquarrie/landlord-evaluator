-- Migration 115: Scheduled emails, AI call scheduling/retries, email thread summaries, and per-account auto-signatures
-- Covers F-708, F-713, F-715, F-719, F-720, F-721

CREATE TABLE IF NOT EXISTS scheduled_emails (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text,
  to_addr text NOT NULL,
  cc_addr text,
  bcc_addr text,
  subject text NOT NULL DEFAULT '',
  body text NOT NULL DEFAULT '',
  thread_id text,
  reply_to_message_id text,
  record_type text,
  record_id text,
  send_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  error text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_scheduled_emails_status_send_at ON scheduled_emails (status, send_at);

ALTER TABLE call_records
  ADD COLUMN IF NOT EXISTS scheduled_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_retries integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS retry_gap_hours numeric(6,2) NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS notify_owner boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_call_records_scheduled ON call_records (status, scheduled_at) WHERE scheduled_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS email_thread_summaries (
  thread_key text PRIMARY KEY,
  summary text NOT NULL,
  message_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
