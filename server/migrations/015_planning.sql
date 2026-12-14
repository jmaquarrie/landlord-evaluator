-- Goals and pace, sell vs hold, licensing and Article 4 area rules.
CREATE TABLE goals (
  id text PRIMARY KEY,
  label text NOT NULL,
  metric text NOT NULL CHECK (metric IN ('properties', 'equity', 'portfolio_value', 'monthly_rent', 'monthly_cashflow', 'debt', 'ltv', 'cash')),
  target numeric(14,2) NOT NULL,
  start_value numeric(14,2),
  start_on date NOT NULL DEFAULT CURRENT_DATE,
  target_on date NOT NULL,
  entity_id text REFERENCES entities(id) ON DELETE CASCADE,
  notes text,
  archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES
 ('sell_vs_hold', '{"years": 10, "sellingCostPercent": 1.5, "houseGrowthPercent": 3, "rentGrowthPercent": 3,
   "alternativeReturnPercent": 5, "cgtBasicPercent": 18, "cgtHigherPercent": 24, "cgtAllowanceGbp": 3000}'),
 -- Each rule: { match: postcode prefix, district ("AB1") or sector ("AB1 2"), kind, label, url, until, notes }
 ('area_rules', '[]');
