-- FreeAgent's own ledger decides what is income and what is a cost, so a refund lowers costs instead
-- of adding income. books_from: the first day read that way; empty means read everything again.
ALTER TABLE ledger_lines ADD COLUMN IF NOT EXISTS flow text CHECK (flow IN ('income', 'cost'));
ALTER TABLE freeagent_connections ADD COLUMN IF NOT EXISTS books_from date;
ALTER TABLE freeagent_connections ADD COLUMN IF NOT EXISTS books_note text;
-- A file on a record can be just a web address (storage 'link').
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS link_url text;
-- The email a deal, event, task, project, contact or other record was made from.
CREATE TABLE IF NOT EXISTS record_emails (
  record_type text NOT NULL,
  record_id text NOT NULL,
  email_id text NOT NULL REFERENCES emails(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_type, record_id, email_id)
);
CREATE INDEX IF NOT EXISTS record_emails_email ON record_emails (email_id);
