-- Invoices you send (decision 233). A sender is a person or an owner, with the details printed on their invoices, their own
-- run of numbers and, if chosen, the FreeAgent account they go to. The `invoices` table stays the copy of FreeAgent's own list.
CREATE TABLE invoice_senders (
  id text PRIMARY KEY,
  -- One or the other. Emptied, not deleted, when that record goes: what was invoiced is kept.
  entity_id text UNIQUE REFERENCES entities(id) ON DELETE SET NULL,
  person_id text UNIQUE REFERENCES people(id) ON DELETE SET NULL,
  name text NOT NULL,
  address text NOT NULL DEFAULT '',
  email text,
  phone text,
  company_number text,
  account_name text,
  sort_code text,
  account_number text,
  prefix text NOT NULL,
  next_number integer NOT NULL DEFAULT 1 CHECK (next_number > 0),
  terms_days integer NOT NULL DEFAULT 14 CHECK (terms_days BETWEEN 0 AND 365),
  vat_registered boolean NOT NULL DEFAULT false,
  vat_number text,
  freeagent_entity_id text REFERENCES entities(id) ON DELETE SET NULL, -- whose FreeAgent account; null: not sent there
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (entity_id IS NULL OR person_id IS NULL)
);
CREATE UNIQUE INDEX invoice_senders_prefix_idx ON invoice_senders (lower(prefix));

CREATE TABLE sales_invoices (
  id text PRIMARY KEY,
  sender_id text NOT NULL REFERENCES invoice_senders(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid', 'void')),
  number text,                                   -- a draft's own choice, or null for the next one
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  company_id text REFERENCES companies(id) ON DELETE SET NULL,
  to_entity_id text REFERENCES entities(id) ON DELETE SET NULL,
  to_name text NOT NULL DEFAULT '',
  to_address text NOT NULL DEFAULT '',
  to_email text,
  property_id text REFERENCES properties(id) ON DELETE SET NULL, -- where the work was, whoever owns it
  dated_on date NOT NULL,
  supplied_on date,
  terms_days integer NOT NULL DEFAULT 14 CHECK (terms_days BETWEEN 0 AND 365),
  due_on date NOT NULL,
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  message text,
  net numeric(12,2) NOT NULL DEFAULT 0,
  vat numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL DEFAULT 0,
  sender jsonb,                                  -- the sender's details as they were when it was issued
  issued_at timestamptz,
  paid_on date,
  void_reason text,
  attachment_id text REFERENCES attachments(id) ON DELETE SET NULL,
  freeagent_invoice_id text REFERENCES invoices(id) ON DELETE SET NULL,
  freeagent_error text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'draft' OR (number IS NOT NULL AND sender IS NOT NULL))
);
-- A number is used once by each sender, void ones included.
CREATE UNIQUE INDEX sales_invoices_number_idx ON sales_invoices (sender_id, lower(number)) WHERE status <> 'draft';
CREATE INDEX sales_invoices_date_idx ON sales_invoices (dated_on DESC);
CREATE INDEX sales_invoices_property_idx ON sales_invoices (property_id) WHERE property_id IS NOT NULL;
CREATE INDEX sales_invoices_contact_idx ON sales_invoices (contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX sales_invoices_freeagent_idx ON sales_invoices (freeagent_invoice_id) WHERE freeagent_invoice_id IS NOT NULL;

INSERT INTO settings (key, value) VALUES ('invoices', '{
  "vatRates": [20, 5, 0],
  "lines": [{"description": "Cleaning"}, {"description": "Labour"}, {"description": "Management fee"}]
}');

-- Files that go with an approved email. Only the app sets it, when a person presses Send with a file attached.
ALTER TABLE approvals ADD COLUMN file_ids text[] NOT NULL DEFAULT '{}';
