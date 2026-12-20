-- Saved custom reports for the HubSpot-style cross-object Report Builder.
CREATE TABLE IF NOT EXISTS custom_reports (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text,
  object_type text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  pinned_to_dashboard boolean NOT NULL DEFAULT false,
  dashboard_position int4 NOT NULL DEFAULT 0,
  owner_only boolean NOT NULL DEFAULT false,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS custom_reports_pinned_idx
  ON custom_reports (pinned_to_dashboard, dashboard_position, updated_at DESC);

CREATE INDEX IF NOT EXISTS custom_reports_object_idx
  ON custom_reports (object_type, updated_at DESC);
