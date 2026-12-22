-- What the app, the server and other services did, for finding faults (server/src/domain/logs.js).
-- Rows are deleted 24 hours after they happen. The permanent record of changes is audit_log.
CREATE TABLE app_logs (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL CHECK (source IN ('app', 'server', 'job', 'service')),
  level text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warning', 'error')),
  message text NOT NULL,
  actor text,
  ms integer,
  details jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX app_logs_at ON app_logs (at DESC);
