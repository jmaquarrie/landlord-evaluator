-- Managers: people who run things for an owner, in the areas the owner switches on (src/lib/areas.js).
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'manager', 'member'));
ALTER TABLE users ADD COLUMN areas text[] NOT NULL DEFAULT '{}';
