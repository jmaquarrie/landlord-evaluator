-- When an owner lived in a property. That part of the gain, and the last months of ownership, are exempt (src/lib/finance/capitalGains.js).
CREATE TABLE lived_in_periods (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  person_id text REFERENCES people(id) ON DELETE CASCADE, -- empty: every owner
  moved_in date NOT NULL,
  moved_out date, -- empty: still living there
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (moved_out IS NULL OR moved_out > moved_in)
);
CREATE INDEX lived_in_periods_property ON lived_in_periods (property_id, moved_in);
UPDATE settings SET value = '{"cgtFinalMonths": 9}'::jsonb || value
 WHERE key = 'sell_vs_hold' AND jsonb_typeof(value) = 'object';
