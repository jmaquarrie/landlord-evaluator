-- Retain the old width for clients using the half/full presets.
ALTER TABLE custom_dashboard_reports ADD COLUMN grid_size jsonb;
