-- A deal or research listing is not yet a portfolio property.
ALTER TABLE emails
  ADD COLUMN deal_id text REFERENCES deals(id) ON DELETE SET NULL,
  ADD COLUMN candidate_id text REFERENCES deal_candidates(id) ON DELETE SET NULL,
  ADD CONSTRAINT email_single_target CHECK (num_nonnulls(property_id, deal_id, candidate_id) <= 1);
CREATE INDEX email_deal_idx ON emails(deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX email_candidate_idx ON emails(candidate_id) WHERE candidate_id IS NOT NULL;
ALTER TABLE email_drafts ADD COLUMN from_mailbox text;
