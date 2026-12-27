-- The few words about the month beside the greeting on Today, written once a day at 6am (F-603). One row a day.
CREATE TABLE month_notes (
  day date PRIMARY KEY,
  words text NOT NULL,
  by_ai boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
