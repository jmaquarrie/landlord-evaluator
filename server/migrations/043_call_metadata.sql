-- Add caller attribution, assistant name, deal/company links, and Vapi sync timestamp to call_records.
ALTER TABLE call_records
  ADD COLUMN IF NOT EXISTS initiated_by text,
  ADD COLUMN IF NOT EXISTS assistant_name text,
  ADD COLUMN IF NOT EXISTS deal_id text REFERENCES deals(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS company_id text REFERENCES companies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS synced_at timestamptz;

CREATE INDEX IF NOT EXISTS call_records_started_idx ON call_records (started_at DESC);
CREATE INDEX IF NOT EXISTS call_records_deal_idx ON call_records (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS call_records_company_idx ON call_records (company_id) WHERE company_id IS NOT NULL;
