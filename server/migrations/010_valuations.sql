-- Valuations over time, purchase price and costs (capital gains base cost), for equity and LTV.
ALTER TABLE properties
  ADD COLUMN purchase_price numeric(14,2),
  ADD COLUMN purchase_costs numeric(14,2);

CREATE TABLE valuations (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  valued_on date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  source text NOT NULL DEFAULT 'estimate' CHECK (source IN ('purchase', 'surveyor', 'lender', 'agent', 'estimate', 'index')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX valuations_property ON valuations (property_id, valued_on DESC);
