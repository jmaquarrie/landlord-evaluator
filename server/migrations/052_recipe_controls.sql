-- Why a pending step is put off ('call_hours'), and when the owner pressed Run now.
ALTER TABLE recipe_step_runs ADD COLUMN IF NOT EXISTS defer_reason text;
ALTER TABLE recipe_step_runs ADD COLUMN IF NOT EXISTS run_now_at timestamptz;
UPDATE recipe_step_runs SET defer_reason = 'call_hours'
 WHERE status = 'pending' AND error = 'Outside permitted UK call hours; call deferred.';

-- Call hours used to be copied from the defaults into every recipe and run, so changing them in
-- Settings had no effect. Copies of the old default, copies of the current setting, and windows
-- that can never open are removed: the recipe then follows Settings. Hours the owner chose stay.
UPDATE recipes SET limits = limits - 'callHours'
 WHERE limits->'callHours' = '{"start":"09:00","end":"18:00","days":[1,2,3,4,5,6]}'::jsonb
    OR limits->'callHours'->>'end' <= limits->'callHours'->>'start'
    OR limits->'callHours' = (SELECT value->'callHours' FROM settings WHERE key = 'recipe_limits' ORDER BY effective_from DESC LIMIT 1);
UPDATE recipe_runs SET limits = limits - 'callHours'
 WHERE limits->'callHours' = '{"start":"09:00","end":"18:00","days":[1,2,3,4,5,6]}'::jsonb
    OR limits->'callHours'->>'end' <= limits->'callHours'->>'start'
    OR limits->'callHours' = (SELECT value->'callHours' FROM settings WHERE key = 'recipe_limits' ORDER BY effective_from DESC LIMIT 1);

-- Notices a recipe puts on the Today page. They stay until the owner clears them.
CREATE TABLE IF NOT EXISTS today_notices (
  id text PRIMARY KEY,
  title text NOT NULL,
  message text NOT NULL DEFAULT '',
  run_id text REFERENCES recipe_runs(id) ON DELETE SET NULL,
  step_run_id text UNIQUE,
  record_type text,
  record_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  dismissed_at timestamptz
);
CREATE INDEX IF NOT EXISTS today_notices_open ON today_notices (created_at DESC) WHERE dismissed_at IS NULL;
