-- One set of "how far ahead" windows for Today, the bell and the weekly review.
-- `...Days` is when a date first appears under Coming up; `...AlertDays` is when it needs attention.
-- Tenancy and company filing windows stay in tenancy_alerts and company_alerts.
INSERT INTO settings (key, value) VALUES ('attention_windows',
  '{"complianceDays": 60, "complianceAlertDays": 30, "taskDays": 14, "loanDays": 180, "loanAlertDays": 90, "insuranceDays": 45, "insuranceAlertDays": 30, "tenancyAlertDays": 30, "followUpDays": 3}')
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS tasks_project ON tasks (project_id);
CREATE INDEX IF NOT EXISTS tasks_open_due ON tasks (due_on) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS compliance_property ON compliance_items (property_id);
CREATE INDEX IF NOT EXISTS ledger_lines_entity_date ON ledger_lines (entity_id, date);
CREATE INDEX IF NOT EXISTS ledger_lines_property ON ledger_lines (property_id, date);
