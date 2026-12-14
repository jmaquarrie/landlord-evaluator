-- Hermes chat, stored secrets, FreeAgent categories and explanations, area data (EPC, planning,
-- ONS rents), Google Drive storage, sign-in links, approval notifications by webhook.

-- Secrets typed into Settings (Hermes API keys, Google Drive refresh token). Encrypted with
-- APP_SECRET when it is set (see server/src/domain/secrets.js). Never returned by the API.
CREATE TABLE app_secrets (
  name text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Chat with a Hermes agent. One conversation per thread; the agent is the one chosen in Settings
-- when the conversation started (connection id + Hermes profile/model name).
CREATE TABLE chat_conversations (
  id text PRIMARY KEY,
  title text NOT NULL DEFAULT 'New chat',
  agent text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE chat_messages (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user', 'assistant')),
  content text NOT NULL,
  context jsonb,
  ok boolean NOT NULL DEFAULT true,
  prompt_tokens integer,
  completion_tokens integer,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_messages_conversation ON chat_messages (conversation_id, at);

-- FreeAgent categories, read from each entity's own FreeAgent account.
CREATE TABLE freeagent_categories (
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  url text NOT NULL,
  nominal_code text,
  description text NOT NULL,
  kind text NOT NULL,
  allowable_for_tax boolean,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_id, url)
);
-- Explaining a bank line in FreeAgent goes through the approval queue; this records the state.
ALTER TABLE bank_transactions ADD COLUMN explanation_status text NOT NULL DEFAULT 'none'
  CHECK (explanation_status IN ('none', 'proposed', 'explained', 'failed'));
ALTER TABLE bank_transactions ADD COLUMN explanation_result jsonb;

-- Area data: cached lookups (EPC register, planning.data.gov.uk) and ONS private rents by area.
CREATE TABLE area_lookups (
  key text PRIMARY KEY,
  source text NOT NULL,
  data jsonb NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE area_rents (
  id text PRIMARY KEY,
  area_code text,
  area_name text NOT NULL,
  month date NOT NULL,
  bedrooms text NOT NULL DEFAULT 'all',
  rent numeric(14,2) NOT NULL,
  source text NOT NULL DEFAULT 'ONS',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (area_name, month, bedrooms, source)
);
ALTER TABLE properties ADD COLUMN area_data jsonb;

-- Google Drive copies of attachments.
ALTER TABLE attachments ADD COLUMN drive_file_id text;
ALTER TABLE attachments ADD COLUMN local_copy boolean NOT NULL DEFAULT true;

-- Sign-in links (magic links): only a hash of the token is kept.
CREATE TABLE sign_in_links (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO settings (key, value) VALUES
  ('hermes_chat', '{"connections": [], "agent": null, "historyMessages": 20, "sendPageContext": true, "systemPrompt": "You are the assistant inside the owner''s Property OS. Use the property_os tools to look things up before answering. Answer in plain UK English, briefly. Never send, pay or change anything outside the app yourself: propose it with the propose tool so the owner can approve it."}'),
  ('freeagent_categories', '{"map": {}, "explainAfterPosting": true}'),
  ('area_data', '{"epcApiUrl": "https://api.get-energy-performance-data.communities.gov.uk", "planningDatasets": ["article-4-direction-area", "conservation-area", "listed-building-outline", "flood-risk-zone", "tree-preservation-zone"], "cacheDays": 30}'),
  ('storage', '{"mode": "local", "keepLocalCopy": true, "folderName": "Property OS"}'),
  ('sign_in', '{"magicLinks": false, "linkMinutes": 15}'),
  ('notifications', '{"approvalWebhook": true}')
ON CONFLICT DO NOTHING;
