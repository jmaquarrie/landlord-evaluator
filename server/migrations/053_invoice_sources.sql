ALTER TABLE invoices ADD COLUMN source_email_id text REFERENCES emails(id) ON DELETE SET NULL;
ALTER TABLE invoices ADD COLUMN source_attachment_id text REFERENCES attachments(id) ON DELETE SET NULL;
CREATE INDEX invoices_source_email ON invoices(source_email_id) WHERE source_email_id IS NOT NULL;
-- Older confirmations recorded the email on the final line of the invoice notes.
UPDATE invoices i SET source_email_id=e.id FROM emails e
WHERE i.status='Received' AND substring(i.comments from 'Extracted from email ([^[:space:]]+)$')=e.id;
