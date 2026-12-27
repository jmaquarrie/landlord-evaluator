-- The plain-words summary at the top of a recipe (F-551). It is written again only when the recipe changes.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS ai_summary jsonb;
