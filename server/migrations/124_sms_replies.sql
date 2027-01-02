ALTER TABLE vapi_sms ADD COLUMN IF NOT EXISTS send_status text;
ALTER TABLE vapi_sms ADD COLUMN IF NOT EXISTS provider_message_id text;
CREATE INDEX IF NOT EXISTS sms_thread ON vapi_sms(phone,provider,session_id,sent_at DESC);
