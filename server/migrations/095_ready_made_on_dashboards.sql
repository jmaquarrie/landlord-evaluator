-- Dashboards can hold the app's own reports (Finance, Deals) as well as the ones you make.
-- A ready-made one has a colon in its id, such as finance:pnl/figures, and has no row in custom_reports.
-- Your own stay tied to theirs through custom_id, so deleting a report still takes it off every dashboard.
ALTER TABLE custom_dashboard_reports DROP CONSTRAINT IF EXISTS custom_dashboard_reports_report_id_fkey;
ALTER TABLE custom_dashboard_reports
  ADD COLUMN IF NOT EXISTS custom_id text
  GENERATED ALWAYS AS (CASE WHEN position(':' in report_id) > 0 THEN NULL ELSE report_id END) STORED
  REFERENCES custom_reports(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS custom_dashboard_reports_custom_idx ON custom_dashboard_reports (custom_id);
