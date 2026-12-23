-- Visits to check on a property, and reminders to visit one that is standing empty (domain/attention.js).
CREATE TABLE property_visits (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  visited_on date NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX property_visits_latest ON property_visits (property_id, visited_on DESC);

UPDATE settings SET value = '{"emptyVisitDays": 14}'::jsonb || value WHERE key = 'attention_windows';
UPDATE settings SET value = jsonb_set(value, '{points}', '{"empty_visit": 18}'::jsonb || coalesce(value->'points', '{}'::jsonb)) WHERE key = 'daily_brief';
