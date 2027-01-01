ALTER TABLE sales_invoices ADD COLUMN purpose text, ADD COLUMN pay_note text,
  ADD COLUMN repeat_months integer NOT NULL DEFAULT 0 CHECK (repeat_months IN (0,1,3,12)),
  ADD COLUMN next_repeat date, ADD COLUMN series_id text, ADD COLUMN occurrence date,
  ADD COLUMN repeat_error text, ADD COLUMN target_account text,
  ADD UNIQUE(series_id, occurrence);
CREATE INDEX sales_due_repeats ON sales_invoices(next_repeat) WHERE next_repeat IS NOT NULL;
