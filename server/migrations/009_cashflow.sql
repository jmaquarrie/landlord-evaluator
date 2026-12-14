-- Cashflow forecast inputs.
ALTER TABLE loans
  ADD COLUMN repayment_type text NOT NULL DEFAULT 'interest_only' CHECK (repayment_type IN ('interest_only', 'repayment')),
  ADD COLUMN monthly_payment numeric(12,2),
  ADD COLUMN revert_rate numeric(7,4);

-- Cash each entity holds now (typed in, or the FreeAgent bank balance when connected).
ALTER TABLE entities
  ADD COLUMN cash_balance numeric(14,2),
  ADD COLUMN cash_balance_on date;

INSERT INTO settings (key, value) VALUES
 ('cashflow', '{"maintenancePercentOfRent": 5, "compliancePerPropertyGbp": 300, "agentFeeVat": true,
   "stress": {"rateRisePoints": 2, "voidMonthsPerProperty": 1, "rentDropPercent": 0, "bigRepairGbp": 5000}}');
