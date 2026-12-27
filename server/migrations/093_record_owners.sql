-- Every record says whose it is: one of the accounts that can sign in (src/lib/recordOwners.js).
ALTER TABLE users ADD COLUMN can_change_owner boolean NOT NULL DEFAULT false;

-- Whose a record is when nobody signed in made it: an import, a recipe, a calendar feed.
CREATE FUNCTION first_owner_user() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT id FROM users WHERE role = 'owner' AND NOT disabled ORDER BY created_at, id LIMIT 1 $$;

-- Whose a record is when all that is known is who acted: their account, by its email address.
CREATE FUNCTION owner_user_for(actor text) RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT COALESCE((SELECT id FROM users WHERE email = lower(actor)), first_owner_user()) $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['people', 'entities', 'properties', 'deals', 'companies', 'contacts', 'viewings', 'projects', 'tasks',
    'loans', 'insurance_policies', 'compliance_items', 'tenancies', 'service_charges', 'goals', 'outreach_campaigns', 'recipes', 'data_tables']
  LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN owner_user_id text REFERENCES users(id) ON DELETE SET NULL', t);
    -- Records from before this belong to the first owner's account.
    EXECUTE format('UPDATE %I SET owner_user_id = first_owner_user() WHERE first_owner_user() IS NOT NULL', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN owner_user_id SET DEFAULT first_owner_user()', t);
  END LOOP;
END $$;
CREATE INDEX viewings_owner_user ON viewings (owner_user_id);
