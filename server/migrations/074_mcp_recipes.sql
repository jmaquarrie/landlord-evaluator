-- A recipe an outside agent built. It can't be switched on or run until a person saves it, which empties this.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS agent_key_id text;
ALTER TABLE recipes ADD CONSTRAINT agent_recipes_stay_off CHECK (agent_key_id IS NULL OR NOT enabled);
