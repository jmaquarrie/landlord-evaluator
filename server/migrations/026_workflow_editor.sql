-- The editor loads in the owner's browser. This value contains no API credentials.
INSERT INTO settings (key,effective_from,value)
VALUES ('workflows','1900-01-01','{"url":"http://localhost:5678"}'::jsonb)
ON CONFLICT (key,effective_from) DO NOTHING;
