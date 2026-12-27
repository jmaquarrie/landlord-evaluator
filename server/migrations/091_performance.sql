-- Finance > Reports: how the overall verdict is reached, which costs are the company's own, and a figure
-- kept for each month so a trend can be drawn. Past loan balances were never kept, so nothing is filled in backwards.
INSERT INTO settings (key, value) VALUES
 ('performance', '{"requiredReturnPercent": 7, "strongAbovePercent": 3, "voidPercent": 4, "ltvLookPercent": 65, "ltvActPercent": 75, "fixLookDays": 183, "fixActDays": 92, "emptyActDays": 60, "oldValueMonths": 18}'),
 ('company_costs', '{"categories": ["Computer Software", "Computer Hardware", "Use Of Home", "Subscriptions", "Web Hosting", "Office Costs", "Office Equipment", "Accountancy Fees", "Formation Costs"], "words": ["prospecting"]}')
ON CONFLICT DO NOTHING;

CREATE TABLE performance_months (
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  month text NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  taken_on date NOT NULL,
  value numeric(14,2) NOT NULL,
  debt numeric(14,2) NOT NULL,
  income numeric(14,2) NOT NULL, -- a year's rent less costs and interest, at that month's pace
  growth numeric(14,2) NOT NULL, -- the growth assumed on the value, a year
  PRIMARY KEY (entity_id, month)
);
