-- AI triage of imported mail (Settings > Email > Let AI decide). One verdict per message and
-- mailbox, so n8n's check pass and its later post with files cost one AI call. Only the sender
-- and subject are kept, so the owner can review what was skipped.
CREATE TABLE IF NOT EXISTS email_triage (
  message_id text NOT NULL,
  mailbox text NOT NULL DEFAULT '',
  from_address text,
  subject text,
  property boolean NOT NULL,
  needs_attention boolean NOT NULL DEFAULT false,
  urgent boolean NOT NULL DEFAULT false,
  reason text,
  method text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (message_id, mailbox)
);
CREATE INDEX IF NOT EXISTS email_triage_recent ON email_triage (created_at DESC) WHERE NOT property;
