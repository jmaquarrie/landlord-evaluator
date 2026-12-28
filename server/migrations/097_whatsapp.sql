-- WhatsApp message logging and reply approval threads.
-- Inbound messages arrive via webhook (Meta Cloud API or n8n) or authenticated intake;
-- outbound replies always go through the approval queue before dispatch.
CREATE TABLE whatsapp_messages (
  id text PRIMARY KEY,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  wa_message_id text UNIQUE,
  thread_phone text NOT NULL,
  from_phone text,
  to_phone text,
  sender_name text,
  body text NOT NULL DEFAULT '',
  media_url text,
  media_mime text,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  entity_id text REFERENCES entities(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'replied', 'archived')),
  approval_id text REFERENCES approvals(id) ON DELETE SET NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX whatsapp_messages_thread_idx ON whatsapp_messages (thread_phone, received_at DESC);
CREATE INDEX whatsapp_messages_contact_idx ON whatsapp_messages (contact_id, received_at DESC);
CREATE INDEX whatsapp_messages_status_idx ON whatsapp_messages (status, received_at DESC);

INSERT INTO settings (key, effective_from, value)
VALUES ('whatsapp', '1900-01-01', '{"enabled":false,"mode":"n8n","n8n_outbound_url":"","cloud_phone_number_id":"","verify_token":"","webhook_secret":""}')
ON CONFLICT (key, effective_from) DO NOTHING;
