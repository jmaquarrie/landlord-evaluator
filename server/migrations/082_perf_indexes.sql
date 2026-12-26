-- Targeted partial and expression indexes for hot recipe, enrolment, history, and task paths.

-- Speeds up emitRecipeEvent() on every record create/update, email, call, scan, and invoice.
CREATE INDEX IF NOT EXISTS recipes_event_trigger
  ON recipes ((trigger->>'event'))
  WHERE enabled = true AND NOT is_example AND trigger->>'kind' = 'event';

-- Speeds up bulk enrolment duplicate checks and skipIfRunning guards.
CREATE INDEX IF NOT EXISTS recipe_runs_active_record
  ON recipe_runs (recipe_id, record_type, record_id)
  WHERE NOT dry_run AND status NOT IN ('completed', 'failed', 'cancelled', 'expired');

-- Speeds up listRecipes() one-shot latest-run and 90-day activity lookups.
CREATE INDEX IF NOT EXISTS recipe_runs_one_shot_latest
  ON recipe_runs (recipe_id, dry_run, started_at DESC);

-- Speeds up Recipe History, Errors tab, and Activity feed queries scoped by recipeId.
CREATE INDEX IF NOT EXISTS recipe_audit_recipe_id
  ON recipe_audit_events ((detail->>'recipeId'), at DESC)
  WHERE detail ? 'recipeId';

-- Speeds up idempotency lookup in recipe addTask() step.
CREATE INDEX IF NOT EXISTS tasks_recipe_step_run
  ON tasks ((data->>'recipeStepRun'))
  WHERE data ? 'recipeStepRun';

-- Speeds up idempotency lookup in recipe startAnother() step.
CREATE INDEX IF NOT EXISTS recipe_runs_started_by
  ON recipe_runs ((context->>'startedBy'))
  WHERE context ? 'startedBy';
