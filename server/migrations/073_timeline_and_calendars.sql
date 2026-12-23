-- Things put away on a contact's timeline (F-417). They stay on their own pages, and can be shown again.
CREATE TABLE timeline_hidden (
  contact_id text NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  item_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, item_key)
);

-- Emails, calls and calendar events that came from somewhere else and were removed here for good.
-- Without this the next import would bring them straight back. Only the outside id is kept.
CREATE TABLE removed_imports (
  kind text NOT NULL CHECK (kind IN ('email', 'call', 'event')),
  ref text NOT NULL,
  removed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, ref)
);

-- An event belongs to one owner, so each owner has its own calendar and link (F-425).
ALTER TABLE viewings ADD COLUMN entity_id text REFERENCES entities(id) ON DELETE SET NULL;
ALTER TABLE viewings ADD COLUMN all_day boolean NOT NULL DEFAULT false;
CREATE INDEX viewings_entity ON viewings (entity_id, scheduled_for);
UPDATE viewings v SET entity_id = p.entity_id FROM properties p WHERE p.id = v.property_id AND v.entity_id IS NULL;
