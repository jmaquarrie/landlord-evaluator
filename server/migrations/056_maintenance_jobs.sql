-- A maintenance job from report to paid invoice. The tasks stay the plan; this holds the evidence
-- the app has read (quote, completion, invoice, payment) and what it is waiting for.
CREATE TABLE maintenance_jobs (
  project_id text PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  state jsonb NOT NULL DEFAULT '{}',
  needs text,                              -- set when only the owner can move it on
  paused boolean NOT NULL DEFAULT false,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX maintenance_jobs_open ON maintenance_jobs (updated_at) WHERE closed_at IS NULL;
CREATE INDEX emails_linked_project ON emails (linked_project_id) WHERE linked_project_id IS NOT NULL;

INSERT INTO settings (key, value) VALUES
 ('maintenance', '{"chaseAfterDays": 5, "photosNeeded": 1, "toleranceGbp": 1, "vatPercent": 20}')
ON CONFLICT DO NOTHING;

INSERT INTO lists (key, items) VALUES
 ('maintenance_quote_words', '["quote","quoted","quotation","estimate","estimated","price","cost","charge","total"]'),
 ('maintenance_booked_words', '["booked","booked in","scheduled","arranged","attending","will attend","going out"]'),
 ('maintenance_done_words', '["completed","complete","all done","job done","work done","been done","fixed","repaired","resolved","finished"]')
ON CONFLICT (key) DO NOTHING;

-- Wording joins the other emails to the agent. Anything already edited is kept.
UPDATE settings SET value = '{
  "quoteSubject": "Quote please: {{job}}, {{property}}",
  "quoteBody": "Hi {{agent}},\n\nThanks for letting me know about {{job}} at {{property}}.\n\nCould you get a quote for the work, including VAT, and check with me before anyone starts? A photo of the problem would help too.\n\nThanks,\n{{signoff}}",
  "acceptSubject": "Go ahead: {{job}}, {{property}}",
  "acceptBody": "Hi {{agent}},\n\nI accept the quote of {{amount}} for {{job}} at {{property}}. Please go ahead and let me know the date it is booked for.\n\nWhen it is finished, could you send photos and the invoice? Please check with me first if the cost changes.\n\nThanks,\n{{signoff}}",
  "jobChaseSubject": "Any update? {{job}}, {{property}}",
  "jobChaseBody": "Hi {{agent}},\n\nIs there any news on {{waiting}} for {{job}} at {{property}}?\n\nThanks,\n{{signoff}}",
  "photosSubject": "Photos please: {{job}}, {{property}}",
  "photosBody": "Hi {{agent}},\n\nThanks for confirming {{job}} at {{property}} is finished. Could you send photos of the completed work, and the invoice when you have it?\n\nThanks,\n{{signoff}}",
  "invoiceQuerySubject": "Invoice query: {{job}}, {{property}}",
  "invoiceQueryBody": "Hi {{agent}},\n\nThe invoice for {{job}} at {{property}} is {{invoice}}, but I agreed {{amount}}. Could you explain the difference before it is paid?\n\nThanks,\n{{signoff}}"
}'::jsonb || value
WHERE key = 'chaser_templates';
