ALTER TABLE call_records ADD COLUMN last_polled_at timestamptz;
CREATE INDEX queued_vapi_poll ON call_records (last_polled_at NULLS FIRST, started_at, id)
  WHERE provider='vapi' AND status='queued';
CREATE INDEX signing_certificate ON signing_requests (certificate_attachment_id)
  WHERE certificate_attachment_id IS NOT NULL;
CREATE INDEX whatsapp_recent ON whatsapp_messages (thread_phone, received_at DESC, id DESC);

CREATE TABLE pending_file_removals (
  id text PRIMARY KEY, storage_key text NOT NULL, storage text, drive_file_id text,
  requested_at timestamptz NOT NULL DEFAULT now(), attempts int NOT NULL DEFAULT 0
);

CREATE TABLE ai_reservations (
  id text PRIMARY KEY, amount numeric(14,4) NOT NULL CHECK (amount > 0),
  expires_at timestamptz NOT NULL
);
ALTER TABLE strategy_plans ADD COLUMN revision integer NOT NULL DEFAULT 1;
