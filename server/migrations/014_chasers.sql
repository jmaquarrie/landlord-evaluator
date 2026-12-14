-- Chasers: drafted emails to the letting agent (certificates due, repairs over the limit), sent
-- only after approval. dedupe_key stops the same chaser being drafted twice.
ALTER TABLE approvals ADD COLUMN dedupe_key text;
CREATE INDEX approvals_dedupe ON approvals (dedupe_key) WHERE dedupe_key IS NOT NULL;

INSERT INTO settings (key, value) VALUES
 ('chasers', '{"complianceLeadDays": 30, "repeatAfterDays": 14, "repairLookbackDays": 60, "executor": "n8n"}'),
 ('chaser_templates', '{
   "complianceSubject": "Certificates needed: {{properties}}",
   "complianceBody": "Hi {{agent}},\n\nCould you send me the following, or let me know when they are booked?\n\n{{items}}\n\nThanks,\n{{signoff}}",
   "repairSubject": "Repair over my approval limit: {{property}}",
   "repairBody": "Hi {{agent}},\n\nThe {{period}} statement includes \"{{description}}\" at {{property}} for {{amount}}, which is over my approval limit of {{limit}}.\n\nCould you send the invoice, and next time check with me before going ahead with work over that amount?\n\nThanks,\n{{signoff}}",
   "signoff": ""
 }');
