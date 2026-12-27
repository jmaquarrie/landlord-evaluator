-- The few words about the month beside the greeting on Today, written by AI once a day from 6am (F-603).
-- One row a day for everything, and one for each owner or property looked at. `tries` counts the AI's failures.
CREATE TABLE month_notes (
  day date NOT NULL,
  scope_type text NOT NULL DEFAULT 'all',
  scope_id text NOT NULL DEFAULT '',
  words text NOT NULL,
  by_ai boolean NOT NULL DEFAULT false,
  tries integer NOT NULL DEFAULT 0,
  problem text,
  written_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, scope_type, scope_id)
);
