-- Concurrency guard for newly launched one-shot recipes. Dry runs never claim a slot.
ALTER TABLE recipe_runs ADD COLUMN single_use_id text UNIQUE;
