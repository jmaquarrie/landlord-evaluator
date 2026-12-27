-- One recipe for many people: each person gets a branch, which is a run of its own under the run that started it.
ALTER TABLE recipe_runs ADD COLUMN parent_run_id text REFERENCES recipe_runs(id) ON DELETE CASCADE;
ALTER TABLE recipe_runs ADD COLUMN parent_step_run_id text REFERENCES recipe_step_runs(id) ON DELETE CASCADE;
ALTER TABLE recipe_runs ADD COLUMN item_label text;
CREATE INDEX recipe_runs_branches ON recipe_runs (parent_run_id) WHERE parent_run_id IS NOT NULL;

-- A recipe can go back to an earlier step, so a step can run more than once.
ALTER TABLE recipe_step_runs ADD COLUMN pass integer NOT NULL DEFAULT 1;

-- An email step the owner approved once, for everyone it goes to and for later runs. It stops counting when the
-- wording, the sender or who it goes to is changed, because the fingerprint no longer matches.
CREATE TABLE recipe_email_approvals (
  id text PRIMARY KEY,
  recipe_id text NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  step_id text NOT NULL,
  fingerprint text NOT NULL,
  approved_by text NOT NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (recipe_id, step_id)
);

-- Minutes before the start, and the ones already sent.
ALTER TABLE recipe_calendar_events ADD COLUMN reminder_minutes jsonb NOT NULL DEFAULT '[]';
ALTER TABLE recipe_calendar_events ADD COLUMN reminders_sent jsonb NOT NULL DEFAULT '[]';
