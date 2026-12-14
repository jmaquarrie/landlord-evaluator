-- Project budgets: planned spend per category, compared with ledger lines tagged to the project.
CREATE TABLE project_budget_lines (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  category text NOT NULL,
  description text,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  capital_or_revenue text CHECK (capital_or_revenue IN ('capital', 'revenue')),
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX project_budget_lines_project ON project_budget_lines (project_id);

ALTER TABLE ledger_lines ADD COLUMN project_id text REFERENCES projects(id) ON DELETE SET NULL;
CREATE INDEX ledger_lines_project ON ledger_lines (project_id);
ALTER TABLE statement_lines ADD COLUMN project_id text REFERENCES projects(id) ON DELETE SET NULL;

-- Warn when a category is this far over budget (percent), and keep a contingency line in mind.
INSERT INTO settings (key, value) VALUES ('project_budget', '{"warnOverPercent": 0, "contingencyPercent": 10}');
