-- Built-in e-signature signing requests (with audit certificate PDF) and revocable broker/JV pack share links.
-- Raw tokens are never stored; only SHA-256 hashes are persisted.
CREATE TABLE signing_requests (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  record_type text NOT NULL,
  record_id text NOT NULL,
  attachment_id text NOT NULL REFERENCES attachments(id) ON DELETE RESTRICT,
  title text NOT NULL,
  message text,
  signer_name text NOT NULL,
  signer_email text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'viewed', 'signed', 'declined', 'revoked', 'expired')),
  expires_at timestamptz NOT NULL,
  viewed_at timestamptz,
  signed_at timestamptz,
  signed_ip text,
  signed_user_agent text,
  signature_type text CHECK (signature_type IN ('typed', 'drawn')),
  signature_text text,
  signature_image_data text,
  document_sha256 text NOT NULL,
  certificate_attachment_id text REFERENCES attachments(id) ON DELETE SET NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE share_links (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('lender_pack', 'deal_pack', 'property_pack')),
  record_id text,
  title text NOT NULL,
  recipient_name text,
  recipient_email text,
  token_hash text NOT NULL UNIQUE,
  passcode_hash text,
  allow_download boolean NOT NULL DEFAULT true,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  view_count integer NOT NULL DEFAULT 0,
  last_viewed_at timestamptz,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX signing_requests_entity_idx ON signing_requests (entity_id, created_at DESC);
CREATE INDEX signing_requests_record_idx ON signing_requests (record_type, record_id);
CREATE INDEX share_links_entity_idx ON share_links (entity_id, created_at DESC);
CREATE INDEX share_links_record_idx ON share_links (kind, record_id);
