-- When something outside the app last worked, such as the nightly backup (scripts/backup.sh writes here).
CREATE TABLE server_marks (
  name text PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  detail text
);
