-- Email section: mail from the domains the owner lists in Settings > Email (letting agent, tenants,
-- gas engineer...). Hermes (or n8n) reads the mailboxes and posts each message here. Senders are
-- added to Contacts. The AI drafts replies; the owner edits, saves, sends, accepts or rejects them,
-- and what they keep teaches later drafts. Sending goes through the approval queue.

CREATE TABLE emails (
  id text PRIMARY KEY,
  message_id text NOT NULL UNIQUE,
  thread_ref text,
  mailbox text,
  direction text NOT NULL DEFAULT 'in' CHECK (direction IN ('in', 'out')),
  from_address text NOT NULL,
  from_name text,
  to_addresses text[] NOT NULL DEFAULT '{}',
  cc_addresses text[] NOT NULL DEFAULT '{}',
  subject text,
  received_at timestamptz NOT NULL DEFAULT now(),
  body_text text,
  domain text,
  domain_type text,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'done', 'ignored')),
  summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX emails_received ON emails (received_at DESC);
CREATE INDEX emails_domain ON emails (domain, received_at DESC);

CREATE TABLE email_drafts (
  id text PRIMARY KEY,
  email_id text REFERENCES emails(id) ON DELETE CASCADE,
  to_addresses text[] NOT NULL DEFAULT '{}',
  subject text,
  body text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'ai' CHECK (source IN ('ai', 'owner')),
  -- draft: being worked on; proposed: AI suggestion waiting on the owner; queued: approved, waiting
  -- for Hermes/n8n to send; sent; rejected.
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'proposed', 'queued', 'sent', 'rejected', 'failed')),
  ai_body text,             -- what the AI first wrote, to learn from the owner's edits
  feedback text,            -- why it was rejected, or a note to do better
  approval_id text,
  domain_type text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_drafts_email ON email_drafts (email_id);

-- Attachments can wait on an email until the owner files them on a property.
ALTER TABLE attachments ADD COLUMN email_id text;

INSERT INTO lists (key, items) VALUES
  ('email_domain_types', '["Letting agent","Tenant","Gas engineer","Electrician","Builder","Solicitor","Broker","Lender","Insurer","Council","Accountant","Other"]')
ON CONFLICT (key) DO NOTHING;

INSERT INTO settings (key, value) VALUES
  ('email', '{"domains": [], "addContacts": true, "autoDraft": true, "sendVia": "hermes", "lookbackDays": 2, "examples": 6, "replyInstructions": "Write as the landlord. Short, polite, plain UK English. Never agree to spend over the repair limit or to legal changes without saying you will confirm. Ask for documents or quotes when needed.", "signature": ""}')
ON CONFLICT DO NOTHING;
