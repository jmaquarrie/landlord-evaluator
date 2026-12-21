-- Internal property subrecords. Access follows the parent through property routes.
CREATE TABLE property_plans (
  property_id text PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  revision integer NOT NULL,
  floors jsonb NOT NULL
);
ALTER TABLE tasks ADD COLUMN plan_location jsonb, ADD COLUMN fix_notes text;
CREATE INDEX tasks_plan_property ON tasks ((plan_location->>'propertyId')) WHERE plan_location IS NOT NULL;

-- Keep the evidence even after a task is reopened or a project is deleted.
CREATE TABLE property_repairs (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  entity_id text NOT NULL REFERENCES entities(id),
  task_id text REFERENCES tasks(id) ON DELETE SET NULL,
  project_name text NOT NULL,
  title text NOT NULL,
  location jsonb NOT NULL,
  fixed_on date NOT NULL,
  notes text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX repairs_by_property ON property_repairs (property_id, fixed_on DESC);
