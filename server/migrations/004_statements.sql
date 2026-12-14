-- Letting agent statements: the PDF the agent emails each month, read into lines,
-- checked, reviewed by a person, then posted to the ledger.
CREATE TABLE statements (
  id text PRIMARY KEY,
  agent_contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  period_start date,
  period_end date,
  received_on date NOT NULL DEFAULT CURRENT_DATE,
  filename text,
  attachment_id text,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'posted', 'rejected')),
  parser text NOT NULL DEFAULT 'rules',
  stated_payout numeric(14,2),
  raw_text text,
  problems jsonb NOT NULL DEFAULT '[]',
  posted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE statement_lines (
  id text PRIMARY KEY,
  statement_id text NOT NULL REFERENCES statements(id) ON DELETE CASCADE,
  position integer NOT NULL DEFAULT 0,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  property_hint text,
  date date,
  description text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'Other',
  amount numeric(14,2) NOT NULL,
  capital_or_revenue text CHECK (capital_or_revenue IN ('capital', 'revenue')),
  skip boolean NOT NULL DEFAULT false,
  ledger_line_id text REFERENCES ledger_lines(id) ON DELETE SET NULL
);
CREATE INDEX statement_lines_statement ON statement_lines (statement_id, position);

-- How the free built-in reader turns statement wording into categories. First match wins.
-- sign: "in" = money to you (positive), "out" = money taken (negative). Editable in Settings.
INSERT INTO settings (key, value) VALUES
 ('statement_rules', '{
   "payoutWords": ["paid to you", "paid to landlord", "payment to landlord", "amount remitted", "net payment", "balance paid", "total payable to landlord", "amount paid"],
   "skipWords": ["brought forward", "carried forward", "b/f", "c/f", "subtotal", "sub-total", "total income", "total expenditure", "total deductions", "balance", "page "],
   "keywords": [
     {"match": "management fee", "category": "Letting agent fees", "sign": "out"},
     {"match": "commission", "category": "Letting agent fees", "sign": "out"},
     {"match": "letting fee", "category": "Letting agent fees", "sign": "out"},
     {"match": "tenant find", "category": "Letting agent fees", "sign": "out"},
     {"match": "renewal fee", "category": "Letting agent fees", "sign": "out"},
     {"match": "inventory", "category": "Letting agent fees", "sign": "out"},
     {"match": "gas safe", "category": "Compliance certificates", "sign": "out"},
     {"match": "gas cert", "category": "Compliance certificates", "sign": "out"},
     {"match": "eicr", "category": "Compliance certificates", "sign": "out"},
     {"match": "epc", "category": "Compliance certificates", "sign": "out"},
     {"match": "alarm", "category": "Compliance certificates", "sign": "out"},
     {"match": "insurance", "category": "Insurance", "sign": "out"},
     {"match": "council tax", "category": "Council tax", "sign": "out"},
     {"match": "water", "category": "Utilities", "sign": "out"},
     {"match": "electric", "category": "Utilities", "sign": "out"},
     {"match": "repair", "category": "Repairs", "sign": "out"},
     {"match": "plumb", "category": "Repairs", "sign": "out"},
     {"match": "boiler", "category": "Repairs", "sign": "out"},
     {"match": "contractor", "category": "Repairs", "sign": "out"},
     {"match": "invoice", "category": "Repairs", "sign": "out"},
     {"match": "rent", "category": "Rent", "sign": "in"},
     {"match": "vat", "category": "Letting agent fees", "sign": "out"}
   ],
   "defaultCategory": "Other",
   "defaultSign": "out"
 }');
