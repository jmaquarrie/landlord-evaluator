-- The transaction a person tied a month's rent to (F-626). A sync never counts it again for another month.
ALTER TABLE rent_ledger_entries ADD COLUMN ledger_line_id text REFERENCES ledger_lines(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX rent_ledger_line_idx ON rent_ledger_entries (ledger_line_id) WHERE ledger_line_id IS NOT NULL;
