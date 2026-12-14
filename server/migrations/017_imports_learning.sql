-- Learned statement wording, email logging, imports, capital vs revenue, OCR, property strategies.

-- Statement wording learned from your corrections. A phrase is applied once accepted, or
-- automatically after the same correction is made `autoAcceptAfter` times.
CREATE TABLE learned_wording (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('category', 'property')),
  phrase text NOT NULL,
  category text,
  capital_or_revenue text CHECK (capital_or_revenue IN ('capital', 'revenue')),
  property_id text REFERENCES properties(id) ON DELETE CASCADE,
  times integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'accepted', 'rejected')),
  last_seen timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, phrase)
);

-- Emails logged on a contact's timeline (deduped by the email's Message-ID).
ALTER TABLE contact_activities ADD COLUMN external_ref text;
CREATE UNIQUE INDEX contact_activities_ref ON contact_activities (contact_id, external_ref) WHERE external_ref IS NOT NULL;

-- Ledger lines imported from a CSV are deduped by a fingerprint per entity.
CREATE UNIQUE INDEX ledger_lines_external_ref ON ledger_lines (entity_id, source, external_ref) WHERE external_ref IS NOT NULL;

-- Property strategy: decides which compliance checks apply.
ALTER TABLE properties ADD COLUMN strategy text NOT NULL DEFAULT 'single_let'
  CHECK (strategy IN ('single_let', 'hmo', 'sa', 'commercial', 'other'));

INSERT INTO settings (key, value) VALUES
 ('statement_learning', '{"autoAcceptAfter": 2}'),
 -- Your own addresses (so emails you send are logged as "out"), and domains never logged.
 ('email_logging', '{"ownAddresses": [], "ignoreDomains": ["rightmove.co.uk", "zoopla.co.uk", "onthemarket.com"], "summaryChars": 400}'),
 -- Suggested capital vs revenue. Words are matched in the description, categories exactly.
 ('capital_revenue', '{"capitalCategories": ["Stamp duty"], "revenueCategories": ["Rent", "Letting agent fees", "Mortgage interest", "Insurance", "Compliance certificates", "Council tax", "Utilities"],
   "capitalWords": ["extension", "conversion", "loft conversion", "new build", "purchase", "acquisition", "improvement", "additional bedroom", "en suite", "ensuite", "stamp duty"],
   "revenueWords": ["repair", "like for like", "replace", "service", "certificate", "cleaning", "garden", "decorat", "call out", "callout", "maintenance", "unblock", "leak", "fix", "drain"],
   "projectBeforeLetIsCapital": true}'),
 ('ocr', '{"enabled": true, "maxPages": 10, "language": "eng"}');

-- Compliance checks for other strategies. `strategies` limits a rule to those property strategies;
-- rules without it apply to every property.
UPDATE settings SET value = value || '[
  {"key": "hmo_licence", "label": "HMO licence", "intervalMonths": 60, "nations": ["england","wales","scotland","ni"], "strategies": ["hmo"], "remindDays": [120, 60]},
  {"key": "fire_risk_assessment", "label": "Fire risk assessment", "intervalMonths": 12, "nations": ["england","wales","scotland","ni"], "strategies": ["hmo", "sa", "commercial"], "remindDays": [30]},
  {"key": "fire_alarm_service", "label": "Fire alarm service", "intervalMonths": 6, "nations": ["england","wales","scotland","ni"], "strategies": ["hmo", "sa"], "remindDays": [30]},
  {"key": "emergency_lighting", "label": "Emergency lighting test", "intervalMonths": 12, "nations": ["england","wales","scotland","ni"], "strategies": ["hmo", "sa", "commercial"], "remindDays": [30]},
  {"key": "pat", "label": "PAT testing", "intervalMonths": 12, "nations": ["england","wales","scotland","ni"], "strategies": ["hmo", "sa"], "remindDays": [30]},
  {"key": "legionella", "label": "Legionella risk assessment", "intervalMonths": 24, "nations": ["england","wales","scotland","ni"], "strategies": ["hmo", "sa", "commercial"], "remindDays": [30]},
  {"key": "asbestos", "label": "Asbestos survey", "trigger": "once_per_property", "nations": ["england","wales","scotland","ni"], "strategies": ["commercial"]}
]'::jsonb
WHERE key = 'compliance_rules' AND jsonb_typeof(value) = 'array' AND NOT (value @> '[{"key": "hmo_licence"}]'::jsonb);

INSERT INTO templates (id, kind, name, version, body) VALUES
 ('tpl-hmo-conversion-v1', 'project', 'HMO conversion', 1, '{
  "stages": [
   {"name": "Checks before offer", "expectedDays": 14, "tasks": [
     {"key": "article4", "name": "Article 4 and licensing check with the council", "offsetDays": 0, "owner": "You"},
     {"key": "room-sizes", "name": "Room sizes against the council''s HMO standards", "offsetDays": 3, "owner": "You"},
     {"key": "fire-plan", "name": "Fire safety plan from a fire risk assessor", "offsetDays": 7, "owner": "Fire risk assessor"}]},
   {"name": "Purchase", "expectedDays": 70, "tasks": [
     {"key": "solicitor", "name": "Instruct solicitor", "offsetDays": 1, "owner": "You"},
     {"key": "finance", "name": "HMO mortgage or bridge agreed", "offsetDays": 30, "owner": "Broker"},
     {"key": "completion", "name": "Completion", "dependsOn": ["solicitor", "finance"], "offsetDays": 40, "owner": "Solicitor"}]},
   {"name": "Planning and licence", "expectedDays": 56, "tasks": [
     {"key": "planning", "name": "Planning permission (if Article 4 or over six people)", "dependsOn": ["completion"], "offsetDays": 0, "owner": "You"},
     {"key": "building-control", "name": "Building control application", "dependsOn": ["completion"], "offsetDays": 7, "owner": "Builder"}]},
   {"name": "Works", "expectedDays": 84, "tasks": [
     {"key": "strip-out", "name": "Strip-out", "dependsOn": ["building-control"], "offsetDays": 7, "owner": "Builder", "evidence": ["photos"]},
     {"key": "fire-doors", "name": "Fire doors, alarms and emergency lighting", "dependsOn": ["strip-out"], "offsetDays": 28, "owner": "Electrician", "evidence": ["certificate"]},
     {"key": "ensuites", "name": "En suites and kitchen", "dependsOn": ["strip-out"], "offsetDays": 35, "owner": "Builder"},
     {"key": "furnish", "name": "Furnish rooms and communal areas", "dependsOn": ["ensuites"], "offsetDays": 7, "owner": "You", "evidence": ["photos"]},
     {"key": "sign-off", "name": "Building control sign-off", "dependsOn": ["fire-doors", "ensuites"], "offsetDays": 7, "owner": "Builder", "evidence": ["certificate"]}]},
   {"name": "Compliance and licence", "expectedDays": 30, "tasks": [
     {"key": "gas-eicr", "name": "Gas safety, EICR, PAT and EPC", "dependsOn": ["sign-off"], "offsetDays": 3, "owner": "You", "evidence": ["certificate"]},
     {"key": "fra", "name": "Fire risk assessment", "dependsOn": ["sign-off"], "offsetDays": 5, "owner": "Fire risk assessor", "evidence": ["certificate"]},
     {"key": "licence", "name": "Apply for the HMO licence", "dependsOn": ["gas-eicr", "fra"], "offsetDays": 2, "owner": "You", "evidence": ["certificate"]}]},
   {"name": "Let", "expectedDays": 45, "tasks": [
     {"key": "rooms-let", "name": "All rooms let", "dependsOn": ["furnish", "licence"], "offsetDays": 45, "owner": "Letting agent"}]},
   {"name": "Refinance", "expectedDays": 60, "tasks": [
     {"key": "valuation", "name": "Commercial valuation pack (rent roll, licence, comparables)", "dependsOn": ["rooms-let"], "offsetDays": 0, "owner": "You"},
     {"key": "refi", "name": "HMO refinance complete", "dependsOn": ["valuation"], "offsetDays": 60, "owner": "Broker"}]}
  ]}'),
 ('tpl-sa-setup-v1', 'project', 'Serviced accommodation setup', 1, '{
  "stages": [
   {"name": "Checks", "expectedDays": 14, "tasks": [
     {"key": "permissions", "name": "Lease, mortgage and insurance allow short lets", "offsetDays": 0, "owner": "You"},
     {"key": "local-rules", "name": "Local short-let rules (planning, registration, 90-night limit in London)", "offsetDays": 3, "owner": "You"},
     {"key": "business-rates", "name": "Business rates or council tax position", "offsetDays": 7, "owner": "Accountant"}]},
   {"name": "Set up", "expectedDays": 30, "tasks": [
     {"key": "fra", "name": "Fire risk assessment and fire kit", "dependsOn": ["permissions"], "offsetDays": 7, "owner": "Fire risk assessor", "evidence": ["certificate"]},
     {"key": "furnish", "name": "Furnish and stock", "dependsOn": ["permissions"], "offsetDays": 14, "owner": "You", "evidence": ["photos"]},
     {"key": "insurance", "name": "Short-let insurance and public liability", "dependsOn": ["permissions"], "offsetDays": 7, "owner": "You", "evidence": ["certificate"]},
     {"key": "photos", "name": "Professional photos", "dependsOn": ["furnish"], "offsetDays": 3, "owner": "You"},
     {"key": "cleaner", "name": "Cleaner and linen service booked", "dependsOn": ["furnish"], "offsetDays": 5, "owner": "Cleaner"}]},
   {"name": "Go live", "expectedDays": 14, "tasks": [
     {"key": "listings", "name": "Listings live on booking sites", "dependsOn": ["photos", "fra", "insurance"], "offsetDays": 2, "owner": "You"},
     {"key": "first-guest", "name": "First guest stay and review", "dependsOn": ["listings", "cleaner"], "offsetDays": 14, "owner": "You"}]}
  ]}')
ON CONFLICT (id) DO NOTHING;
