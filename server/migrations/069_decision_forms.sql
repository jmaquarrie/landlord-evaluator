-- The bank payment an invoice was matched to when it was filed (domain/decisionForms.js).
ALTER TABLE invoices ADD COLUMN bank_transaction_id text REFERENCES bank_transactions(id) ON DELETE SET NULL;

-- One question per emailed file (F-375). Extra copies still waiting are withdrawn, keeping the oldest.
UPDATE approvals SET status = 'withdrawn', decided_by = 'app', decided_at = now(), updated_at = now(),
  decision_note = 'Same file, asked more than once'
WHERE id IN (
  SELECT id FROM (
    SELECT a.id, row_number() OVER (PARTITION BY coalesce(e.message_id, a.record_id), f.filename, f.size ORDER BY a.created_at, a.id) AS n
      FROM approvals a
      JOIN attachments f ON f.id = a.payload->>'attachmentId'
      LEFT JOIN emails e ON e.id = a.record_id
     WHERE a.status = 'pending' AND a.payload->>'action' = 'file_document'
  ) copies WHERE n > 1);
