-- Presentation only. Never change the status or lifetime of the approval.
CREATE TABLE decision_snoozes (
  approval_id text REFERENCES approvals(id) ON DELETE CASCADE,
  account_key text NOT NULL,
  until_at timestamptz NOT NULL,
  PRIMARY KEY (approval_id, account_key)
);
