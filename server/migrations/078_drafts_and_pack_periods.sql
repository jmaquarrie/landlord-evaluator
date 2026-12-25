-- A draft can be archived and brought back, as well as deleted for good (F-515).
ALTER TABLE email_drafts DROP CONSTRAINT email_drafts_status_check;
ALTER TABLE email_drafts ADD CONSTRAINT email_drafts_status_check
  CHECK (status IN ('draft', 'proposed', 'queued', 'sent', 'rejected', 'failed', 'archived'));

-- Lender pack: say which months a bank statement covers, and which tax year a tax paper is for (F-512, F-513).
-- `period` on a document: month (the latest `count` full months are needed) or tax_year (`count` different years).
UPDATE settings SET value = jsonb_set(value, '{documents}', (
  SELECT jsonb_agg(CASE
    WHEN d ? 'period' THEN d
    WHEN d->>'key' IN ('company-bank', 'person-bank') THEN d || '{"period": "month"}'
    WHEN d->>'key' IN ('tax', 'tax-overview') THEN d || '{"period": "tax_year"}'
    ELSE d END ORDER BY n)
  FROM jsonb_array_elements(value->'documents') WITH ORDINALITY AS x(d, n)))
WHERE key = 'lender_pack' AND jsonb_typeof(value->'documents') = 'array' AND jsonb_array_length(value->'documents') > 0;
