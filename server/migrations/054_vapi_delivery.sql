-- Existing calls may already have triggered recipes. Never replay them on upgrade.
ALTER TABLE call_records ADD COLUMN history_only boolean NOT NULL DEFAULT false,
  ADD COLUMN verified_report_at timestamptz;
