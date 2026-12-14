-- The app is now called NectarOS. Update stored defaults that still carry the old name, but only
-- where nobody has changed them: a Drive folder already in use keeps its name.
UPDATE settings
SET value = jsonb_set(value, '{systemPrompt}',
  to_jsonb(replace(replace(value->>'systemPrompt', 'Property OS', 'NectarOS'), 'property_os tools', 'nectaros tools')))
WHERE key = 'hermes_chat' AND value->>'systemPrompt' LIKE '%Property OS%';

UPDATE settings
SET value = jsonb_set(value, '{folderName}', '"NectarOS"')
WHERE key = 'storage' AND value->>'folderName' = 'Property OS' AND value->>'mode' = 'local';
