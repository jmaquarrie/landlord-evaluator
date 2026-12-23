-- What the home is like, for the Overview (F-382).
ALTER TABLE properties ADD COLUMN property_type text;
ALTER TABLE properties ADD COLUMN bathrooms integer CHECK (bathrooms BETWEEN 0 AND 30);
ALTER TABLE properties ADD COLUMN receptions integer CHECK (receptions BETWEEN 0 AND 30);
ALTER TABLE properties ADD COLUMN floor_area numeric(8, 1) CHECK (floor_area > 0); -- square metres
ALTER TABLE properties ADD COLUMN furnishing text;
ALTER TABLE properties ADD COLUMN parking text;
ALTER TABLE properties ADD COLUMN outside_space text;
ALTER TABLE properties ADD COLUMN council_tax_band text;

-- Service charge demands and their papers (F-384). A record of what was asked for and when it is due.
-- It never counts in income and costs: those come from FreeAgent only (DECISIONS #61).
CREATE TABLE service_charges (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  charged_by text NOT NULL,
  kind text NOT NULL DEFAULT 'service_charge',
  reference text,
  amount numeric(14, 2) NOT NULL CHECK (amount >= 0),
  period_from date,
  period_to date,
  due_on date,
  paid_on date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_to IS NULL OR period_from IS NULL OR period_to >= period_from)
);
CREATE INDEX service_charges_property ON service_charges (property_id, due_on DESC);
