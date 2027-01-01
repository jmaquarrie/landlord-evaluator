-- Stable source references for classification and drill-down after a category rename.
ALTER TABLE ledger_lines ADD COLUMN fa_category_url text, ADD COLUMN fa_transaction_url text;
CREATE INDEX ledger_bank_source ON ledger_lines(entity_id,fa_transaction_url) WHERE fa_transaction_url IS NOT NULL;

CREATE TABLE freeagent_expense_rules (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES freeagent_connections(entity_id) ON DELETE CASCADE,
  bank_account_id text NOT NULL REFERENCES bank_accounts(id) ON DELETE CASCADE,
  description text NOT NULL, amount numeric NOT NULL CHECK (amount < 0),
  category_url text NOT NULL, target_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(entity_id,bank_account_id,description,amount)
);
-- Claim once even if the provider accepts a request and the response is lost.
CREATE TABLE freeagent_rule_attempts (
  transaction_id text PRIMARY KEY REFERENCES bank_transactions(id) ON DELETE CASCADE,
  rule_id text NOT NULL, attempted_at timestamptz NOT NULL DEFAULT now(),
  result text NOT NULL DEFAULT 'pending'
);
ALTER TABLE freeagent_connections ADD COLUMN full_books_check date;
