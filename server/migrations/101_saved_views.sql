-- Server-synced saved list views (per-user or owner-shared) across contacts, properties, deals, and tasks.
CREATE TABLE saved_views (
  id text PRIMARY KEY,
  user_id text,
  scope text NOT NULL CHECK (scope IN ('contacts', 'properties', 'deals', 'tasks')),
  name text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_shared boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX saved_views_owner_scope_name_idx
  ON saved_views (COALESCE(user_id, ''), scope, lower(name));

CREATE INDEX saved_views_scope_order_idx
  ON saved_views (scope, position, name);
