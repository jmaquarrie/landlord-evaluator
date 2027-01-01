-- Keep one SMS inbox for historical Vapi sessions and direct Telnyx delivery.
ALTER TABLE vapi_sms ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'vapi';
ALTER TABLE whatsapp_messages ADD COLUMN IF NOT EXISTS remind_at timestamptz;
