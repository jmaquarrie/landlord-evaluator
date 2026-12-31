-- HubSpot workflow parity: recipe folders, goal completion timestamp, and re-enrolment cap index.
-- Note: recipe_versions already exists from 031_recipes_calls.sql.
ALTER TABLE recipes
  ADD COLUMN IF NOT EXISTS folder text;

CREATE INDEX IF NOT EXISTS recipes_folder_idx
  ON recipes (folder)
  WHERE folder IS NOT NULL;

ALTER TABLE recipe_runs
  ADD COLUMN IF NOT EXISTS goal_met_at timestamptz;

CREATE INDEX IF NOT EXISTS recipe_runs_recipe_record_started_idx
  ON recipe_runs (recipe_id, record_type, record_id, started_at DESC)
  WHERE NOT dry_run;
