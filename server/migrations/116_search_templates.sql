CREATE TABLE search_templates (
  id uuid PRIMARY KEY, name text NOT NULL, pattern text NOT NULL,
  locations jsonb NOT NULL, version integer NOT NULL DEFAULT 1
);
