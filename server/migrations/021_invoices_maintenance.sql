-- Contact custom fields can be starred (shown on the contact's left panel for everyone),
-- FreeAgent invoices, the Maintenance project template and the words that flag maintenance email.

ALTER TABLE field_definitions ADD COLUMN starred boolean NOT NULL DEFAULT false;

-- Invoices raised in (or read from) each entity's FreeAgent account. FreeAgent is the record;
-- this copy lets a property list its invoices and keeps the property/contact link FreeAgent lacks.
CREATE TABLE invoices (
  id text PRIMARY KEY,
  entity_id text NOT NULL REFERENCES entities(id),
  property_id text REFERENCES properties(id) ON DELETE SET NULL,
  contact_id text REFERENCES contacts(id) ON DELETE SET NULL,
  freeagent_url text UNIQUE,
  freeagent_contact text,
  contact_name text,
  reference text,
  dated_on date NOT NULL,
  due_on date,
  payment_terms_in_days integer NOT NULL DEFAULT 30,
  status text,
  total_value numeric(14,2),
  due_value numeric(14,2),
  currency text,
  items jsonb NOT NULL DEFAULT '[]',
  comments text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX invoices_entity ON invoices (entity_id, dated_on DESC);
CREATE INDEX invoices_property ON invoices (property_id, dated_on DESC);

-- The FreeAgent web address (https://<subdomain>.freeagent.com) to link invoices to.
ALTER TABLE freeagent_connections ADD COLUMN subdomain text;

INSERT INTO templates (id, kind, name, version, body) VALUES
 ('tpl-maintenance-v1', 'project', 'Maintenance', 1, '{
  "type": "maintenance",
  "stages": [
   {"name": "Reported", "expectedDays": 1, "tasks": [
     {"key": "log", "name": "Log the issue and photos", "offsetDays": 0, "owner": "You", "evidence": ["photos"]},
     {"key": "tell-agent", "name": "Agree next step with the letting agent", "offsetDays": 1, "owner": "Letting agent"}]},
   {"name": "Quote", "expectedDays": 5, "tasks": [
     {"key": "quote", "name": "Get a quote", "dependsOn": ["tell-agent"], "offsetDays": 3, "owner": "Tradesperson"},
     {"key": "approve", "name": "Approve the quote", "dependsOn": ["quote"], "offsetDays": 1, "owner": "You"}]},
   {"name": "Work", "expectedDays": 7, "tasks": [
     {"key": "book", "name": "Book the work", "dependsOn": ["approve"], "offsetDays": 1, "owner": "Letting agent"},
     {"key": "done", "name": "Work done, photos back", "dependsOn": ["book"], "offsetDays": 5, "owner": "Tradesperson", "evidence": ["photos"]}]},
   {"name": "Closed", "expectedDays": 7, "tasks": [
     {"key": "invoice", "name": "Invoice received and booked", "dependsOn": ["done"], "offsetDays": 7, "owner": "You", "evidence": ["invoice"]}]}
  ]
 }')
ON CONFLICT DO NOTHING;

INSERT INTO lists (key, items) VALUES
  ('maintenance_words', '["leak","leaking","boiler","no heating","no hot water","repair","broken","damp","mould","mold","blocked","fault","not working","crack","burst","drip","roof","window","door","lock","electrics","tripping","smoke alarm","pest","mice","rats","contractor","works order"]')
ON CONFLICT (key) DO NOTHING;

-- Approvals can be withdrawn: an email reply waiting for approval goes once the email is done,
-- ignored or answered another way, so Today stops showing it.
ALTER TABLE approvals DROP CONSTRAINT IF EXISTS approvals_status_check;
ALTER TABLE approvals ADD CONSTRAINT approvals_status_check
  CHECK (status IN ('pending', 'approved', 'rejected', 'done', 'failed', 'expired', 'withdrawn'));

-- Clear the ones already left behind.
UPDATE approvals a SET status = 'withdrawn', decision_note = 'Email already dealt with', updated_at = now()
  FROM emails e
 WHERE a.status = 'pending' AND a.record_type = 'email' AND a.record_id = e.id
   AND (e.status = 'ignored' OR (e.status = 'done' AND a.kind = 'email'));
UPDATE email_drafts d SET status = 'draft', updated_at = now()
  FROM approvals a WHERE a.id = d.approval_id AND a.status = 'withdrawn' AND d.status = 'proposed';
