-- Amortisation anchor columns on loans plus cached HM Land Registry UK HPI indices.
ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS original_balance numeric(14,2),
  ADD COLUMN IF NOT EXISTS balance_as_of date,
  ADD COLUMN IF NOT EXISTS term_months integer,
  ADD COLUMN IF NOT EXISTS erc_percent numeric(5,2),
  ADD COLUMN IF NOT EXISTS erc_until date;

CREATE TABLE IF NOT EXISTS hpi_indices (
  region text NOT NULL,
  month text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  index_value numeric(10,4) NOT NULL,
  average_price numeric(14,2),
  source text NOT NULL DEFAULT 'hm_land_registry',
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (region, month)
);

INSERT INTO settings (key, effective_from, value)
VALUES ('hpi', '1900-01-01', '{"enabled":true,"defaultRegion":"united-kingdom","cacheHours":168}')
ON CONFLICT (key, effective_from) DO NOTHING;
