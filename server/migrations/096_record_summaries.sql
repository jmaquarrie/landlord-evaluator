-- A few sentences by AI at the top of a property, deal, contact or company, written when it is looked at and something
-- has changed, at most once a day. `facts` is a fingerprint of what the AI was given; `tries` counts its failures.
CREATE TABLE record_summaries (
  record_type text NOT NULL CHECK (record_type IN ('property', 'deal', 'contact', 'company')),
  record_id text NOT NULL,
  words text,
  facts text NOT NULL,
  tries integer NOT NULL DEFAULT 0,
  problem text,
  written_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (record_type, record_id)
);
