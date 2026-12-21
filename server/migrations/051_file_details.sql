-- What AI read out of an email attachment (type, summary, fields), kept so it is paid for once.
ALTER TABLE attachments ADD COLUMN details jsonb;
