-- HubSpot-style custom dashboards for organising saved custom reports.
CREATE TABLE IF NOT EXISTS custom_dashboards (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text,
  is_default boolean NOT NULL DEFAULT false,
  owner_only boolean NOT NULL DEFAULT false,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS custom_dashboard_reports (
  dashboard_id text NOT NULL REFERENCES custom_dashboards(id) ON DELETE CASCADE,
  report_id text NOT NULL REFERENCES custom_reports(id) ON DELETE CASCADE,
  position int4 NOT NULL DEFAULT 0,
  width int4 NOT NULL DEFAULT 1 CHECK (width IN (1, 2)),
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (dashboard_id, report_id)
);

CREATE INDEX IF NOT EXISTS custom_dashboard_reports_order_idx
  ON custom_dashboard_reports (dashboard_id, position, added_at);

-- Preserve any previously pinned reports by migrating them into an initial
-- "Custom Reports" dashboard (idempotent).
INSERT INTO custom_dashboards (id, name, description, is_default, created_by)
SELECT 'dash_custom_default', 'Custom Reports', 'Your custom cross-object reports', false, 'system'
WHERE EXISTS (SELECT 1 FROM custom_reports WHERE pinned_to_dashboard = true)
  AND NOT EXISTS (SELECT 1 FROM custom_dashboards);

INSERT INTO custom_dashboard_reports (dashboard_id, report_id, position, width)
SELECT 'dash_custom_default', id, dashboard_position, 1
FROM custom_reports
WHERE pinned_to_dashboard = true
  AND EXISTS (SELECT 1 FROM custom_dashboards WHERE id = 'dash_custom_default')
ON CONFLICT (dashboard_id, report_id) DO NOTHING;
