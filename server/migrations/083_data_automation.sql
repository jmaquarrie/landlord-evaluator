-- Owner-only definitions. Editing a list takes a new baseline without replaying the whole portfolio.
CREATE TABLE data_rules (
 id text PRIMARY KEY, kind text NOT NULL, name text NOT NULL, record_type text NOT NULL,
 spec jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 checked_at timestamptz, last_error text, members text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX data_rules_due ON data_rules(kind,checked_at);
CREATE TABLE data_changes (
 id text PRIMARY KEY, rule_id text, record_type text NOT NULL, record_id text NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(), source text NOT NULL, detail jsonb NOT NULL,
 undone_at timestamptz
);
CREATE INDEX data_changes_recent ON data_changes(changed_at DESC);
CREATE INDEX data_changes_record ON data_changes(record_type,record_id);
INSERT INTO templates (id,kind,name,version,body)
SELECT 'play-'||k,'project',n,1,jsonb_build_object('type',k,'stages',jsonb_build_array(jsonb_build_object(
 'name',n,'tasks',(SELECT jsonb_agg(jsonb_build_object('key','step'||i,'name',title,'offsetDays',0,'evidence',jsonb_build_array(doc)) ORDER BY i)
 FROM unnest(tasks) WITH ORDINALITY AS t(title,i)))))
FROM (VALUES
 ('purchase-review','New acquisition',ARRAY['Review appraisal and comparables','Confirm offer and instruct solicitor','Check searches and funding','Record completion through the purchase form'],'Completion statement'),
 ('move-in','New tenancy',ARRAY['Check references and compliance','Confirm agreement and deposit protection','Check inventory and first rent'],'Signed tenancy'),
 ('move-out','Tenant departure',ARRAY['Arrange checkout','Review deposit and final accounts','Plan repairs and re-letting'],'Checkout report'),
 ('maintenance','Maintenance',ARRAY['Check warranty and past repairs','Request quotes and agree scope','Confirm completion and match invoice'],'Invoice'),
 ('rent-review','Annual rent review',ARRAY['Check local market rents','Check tenancy dates and notice requirements','Review agent recommendation and confirm outcome'],'Rent notice'),
 ('remortgage','Mortgage renewal',ARRAY['Review balance and early repayment charges','Request valuations and compare products','Confirm completion and update loan'],'Mortgage offer'),
 ('policy-review','Insurance renewal',ARRAY['Verify rebuild cost and cover','Compare renewal quotations','Record policy and expiry date'],'Policy schedule'),
 ('works','Refurbishment',ARRAY['Set budget and scope','Review quotes and agree milestones','Inspect work and reconcile invoices'],'Works schedule')
) AS p(k,n,tasks,doc)
WHERE NOT EXISTS (SELECT 1 FROM templates WHERE kind='project' AND (body->>'type'=k OR lower(name)=lower(n)));
-- Editable evidence-based indicators. No trained probability is implied.
INSERT INTO data_rules (id,kind,name,record_type,spec) VALUES
('health','score','Property health','property','{"conditions":[{"field":"metrics.overdue","op":"eq","value":"0","weight":1},{"field":"metrics.openRepairs","op":"eq","value":"0","weight":1},{"field":"metrics.insuranceDays","op":"gte","value":"0","weight":1}]}'),
('risk','score','Portfolio risk indicators','property','{"conditions":[{"field":"metrics.overdue","op":"gt","value":"0","weight":1},{"field":"metrics.monthlyNet","op":"lt","value":"0","weight":1},{"field":"metrics.ltv","op":"gt","value":"75","weight":1}]}'),
('repairRisk','score','Maintenance risk','property','{"conditions":[{"field":"metrics.openRepairs","op":"gt","value":"0","weight":1},{"field":"metrics.overdue","op":"gt","value":"0","weight":1}]}'),
('negotiation','score','Negotiation signals','deal','{"conditions":[{"field":"metrics.daysOpen","op":"gte","value":"90","weight":1},{"field":"metrics.discount","op":"gt","value":"0","weight":1}]}'),
('refi','score','Refinance readiness','property','{"conditions":[{"field":"metrics.ltv","op":"lte","value":"75","weight":1},{"field":"metrics.renewalDays","op":"lte","value":"180","weight":1}]}');
-- Only one schedule, off until the owner selects which deterministic changes to allow.
INSERT INTO data_rules(id,kind,name,record_type,spec) VALUES
  ('quality','quality','Automatic corrections','contact','{}');
INSERT INTO data_rules (id,kind,name,record_type,spec)
SELECT 'book-'||id,'playbook',name,CASE WHEN id='play-purchase-review' THEN 'deal' ELSE 'property' END,
  jsonb_build_object('template',id,'recipes','[]'::jsonb,'required','[]'::jsonb)
FROM templates WHERE kind='project' AND (id LIKE 'play-%' OR body->>'type'='maintenance')
AND NOT EXISTS (SELECT 1 FROM templates newer WHERE newer.kind='project' AND newer.name=templates.name AND newer.version>templates.version);
