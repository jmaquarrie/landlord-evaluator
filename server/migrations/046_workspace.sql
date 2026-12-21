ALTER TABLE projects ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS created_by text;
ALTER TABLE recipe_step_runs ADD COLUMN IF NOT EXISTS countdown_until timestamptz;
CREATE INDEX IF NOT EXISTS recipe_countdowns ON recipe_step_runs(countdown_until) WHERE countdown_until IS NOT NULL;
ALTER TABLE recipe_step_runs ADD COLUMN IF NOT EXISTS countdown_type text;
UPDATE recipes r SET created_by = (
  SELECT actor FROM recipe_audit_events WHERE type='recipe.created' AND detail->>'recipeId'=r.id ORDER BY at LIMIT 1
) WHERE created_by IS NULL;
