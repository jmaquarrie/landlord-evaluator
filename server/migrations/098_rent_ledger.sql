-- Monthly rent ledger expected from tenancies, reconciled against agent statements,
-- bank transactions and direct rent lines.
CREATE TABLE rent_ledger_entries (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  tenancy_id text NOT NULL REFERENCES tenancies(id) ON DELETE CASCADE,
  period_month text NOT NULL CHECK (period_month ~ '^\d{4}-\d{2}$'),
  due_on date NOT NULL,
  expected_amount numeric(14,2) NOT NULL DEFAULT 0,
  received_amount numeric(14,2) NOT NULL DEFAULT 0,
  agent_fee_amount numeric(14,2) NOT NULL DEFAULT 0,
  deductions_amount numeric(14,2) NOT NULL DEFAULT 0,
  net_expected numeric(14,2) NOT NULL DEFAULT 0,
  net_received numeric(14,2) NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'due' CHECK (status IN ('upcoming', 'due', 'paid', 'part_paid', 'arrears', 'waived')),
  discrepancy_flags jsonb NOT NULL DEFAULT '[]',
  statement_id text REFERENCES statements(id) ON DELETE SET NULL,
  bank_transaction_id text REFERENCES bank_transactions(id) ON DELETE SET NULL,
  notes text,
  set_by_hand boolean NOT NULL DEFAULT false, -- a person said what was paid, so a later sync leaves it alone
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenancy_id, period_month)
);

CREATE INDEX rent_ledger_entity_month_idx ON rent_ledger_entries (entity_id, period_month DESC);
CREATE INDEX rent_ledger_property_month_idx ON rent_ledger_entries (property_id, period_month DESC);
CREATE INDEX rent_ledger_status_idx ON rent_ledger_entries (status);

INSERT INTO settings (key, effective_from, value)
VALUES ('rent_ledger', '1900-01-01', '{"graceDays":5,"toleranceGbp":1,"defaultAgentFeePct":10,"unexplainedDeductionThresholdGbp":25}')
ON CONFLICT (key, effective_from) DO NOTHING;
