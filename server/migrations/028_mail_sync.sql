CREATE TABLE mail_sync_runs (
  id text PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL CHECK(status IN ('running','complete','failed')),
  agent text NOT NULL,
  added integer NOT NULL DEFAULT 0,
  error text
);
CREATE UNIQUE INDEX one_mail_sync ON mail_sync_runs(status) WHERE status='running';
CREATE INDEX recent_mail_sync ON mail_sync_runs(started_at DESC);
