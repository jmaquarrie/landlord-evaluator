-- What the assistant did in a chat (domain/assistant.js): shown as cards with a link and Undo.
CREATE TABLE assistant_actions (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
  message_id text REFERENCES chat_messages(id) ON DELETE CASCADE,
  seq integer GENERATED ALWAYS AS IDENTITY,
  kind text NOT NULL,                  -- record | recipe | report | note | email
  title text NOT NULL,
  path text,                           -- where to open it, such as #/contact/ID
  detail jsonb NOT NULL DEFAULT '{}',  -- what the card shows
  undo jsonb,                          -- how to put it back, null when it can't be
  undone_at timestamptz,
  approval_id text REFERENCES approvals(id) ON DELETE SET NULL,  -- a drafted email waiting for the owner
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assistant_actions_conversation ON assistant_actions (conversation_id, seq);
