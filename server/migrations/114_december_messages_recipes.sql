-- Thread labels survive arrivals, independent of the most recent message.
CREATE TABLE whatsapp_thread_labels (
  thread_phone text PRIMARY KEY,
  tags text[] NOT NULL DEFAULT '{}'
);
ALTER TABLE recipes ADD COLUMN attached_record_ids text[] NOT NULL DEFAULT '{}',
  ADD COLUMN restrict_enrolment boolean NOT NULL DEFAULT false;
UPDATE recipes SET attached_record_ids = ARRAY[attached_record_id] WHERE attached_record_id IS NOT NULL;
