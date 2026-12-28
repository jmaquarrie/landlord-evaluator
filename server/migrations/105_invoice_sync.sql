-- What FreeAgent says about an invoice after it was sent there (decision 238).
ALTER TABLE invoices
  ADD COLUMN paid_value numeric(14,2),
  ADD COLUMN paid_on date,
  ADD COLUMN written_off_on date,
  -- When it was found to be gone from FreeAgent. Cleared if it comes back.
  ADD COLUMN removed_at timestamptz;

-- The FreeAgent contact it was sent to, to notice if someone changes it there.
ALTER TABLE sales_invoices ADD COLUMN freeagent_contact text;
UPDATE sales_invoices s SET freeagent_contact = i.freeagent_contact FROM invoices i WHERE i.id = s.freeagent_invoice_id;
