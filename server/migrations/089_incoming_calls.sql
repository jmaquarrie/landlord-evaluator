-- Calls to the owner's number that ring in the browser before the AI assistant takes them.
-- One browser signed in to answer. Each has its own Telnyx sign-in, so they can all ring at once.
CREATE TABLE phone_lines (
  device text PRIMARY KEY,
  user_id text,
  connection_id text NOT NULL,
  credential_id text NOT NULL,
  sip_username text NOT NULL,
  seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- One row for each call while it is being routed. The call itself is kept in call_records.
CREATE TABLE incoming_calls (
  id text PRIMARY KEY,
  call_sid text NOT NULL UNIQUE,
  from_number text,
  to_number text,
  devices text[] NOT NULL DEFAULT '{}',
  ring_seconds int NOT NULL DEFAULT 0,
  state text NOT NULL CHECK (state IN ('ringing', 'answered', 'passed', 'missed')),
  call_id text,
  dial_status text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX incoming_calls_recent ON incoming_calls(created_at);
