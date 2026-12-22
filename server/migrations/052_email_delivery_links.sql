-- Explicit links allow an owner to reply from another inbox without treating
-- provider thread IDs as globally unique.
ALTER TABLE email_drafts ADD COLUMN sent_email_id text REFERENCES emails(id) ON DELETE SET NULL;
CREATE INDEX email_drafts_delivery ON email_drafts(sent_email_id) WHERE sent_email_id IS NOT NULL;

-- Match historical receipts only by message ID and sending account.
UPDATE email_drafts d SET sent_email_id = sent.id
FROM approvals a, emails sent
WHERE d.approval_id = a.id AND d.status = 'sent' AND a.status = 'done'
  AND a.payload->>'draftId' = d.id AND sent.direction = 'out'
  AND sent.message_id = coalesce(nullif(a.result->>'rfcMessageId',''), nullif(a.result->>'messageId',''), 'delivery-' || a.id)
  AND lower(coalesce(sent.mailbox,'')) = lower(coalesce(nullif(a.result->>'mailbox',''), a.payload->>'mailbox',''));
