-- Owner-only personas. Credentials remain on the configured Hermes connection.
CREATE TABLE workshop_agents (
  id text PRIMARY KEY,
  name text NOT NULL,
  icon text NOT NULL,
  colour text NOT NULL,
  context text NOT NULL,
  connection text NOT NULL,
  provider text,
  model text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  sync jsonb NOT NULL DEFAULT '{}',
  archived boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX workshop_active_names ON workshop_agents(lower(name)) WHERE NOT archived;
ALTER TABLE chat_messages ADD COLUMN agent_name text;
INSERT INTO settings (key,effective_from,value) VALUES ('workshop_icons','1900-01-01',
  '{"icons":["⌂","✦","⌕","£","✓","◎","⚑","✉","◆","↗"],"colours":["#11665e","#324682","#7b3990","#91462d","#33513a","#243549"]}'::jsonb)
ON CONFLICT (key,effective_from) DO NOTHING;
