-- Default configuration. Every value here is editable in Settings or through /api/config.
INSERT INTO lists (key, items) VALUES
 ('contact_kinds', '["Estate agent","Letting agent","Tradesperson","Broker","Lender","Solicitor","Surveyor","Accountant","JV partner","Private lender","Vendor","Other"]'),
 ('trades', '["Gas Safe engineer","Plumber","Electrician","Builder","Plasterer","Roofer","Joiner","Decorator","Energy assessor","Locksmith","Cleaner","Damp specialist","Kitchen fitter","Flooring"]'),
 ('cost_categories', '["Rent","Letting agent fees","Repairs","Refurbishment","Mortgage interest","Insurance","Compliance certificates","Council tax","Utilities","Legal and professional","Stamp duty","Other"]'),
 ('entity_colors', '["#7B5CF0","#2563EB","#0B7A5E","#C2410C","#BE185D","#4D7C0F"]');

INSERT INTO pipelines (id, record_type, name, stages, is_default) VALUES
 ('pipeline-deals', 'deal', 'Deals', '["Lead","Viewed","Offered","Accepted","Refurb","Refinanced","Dropped"]', true);

INSERT INTO templates (id, kind, name, version, body) VALUES
 ('tpl-brr-purchase-to-let-v1', 'project', 'BRR purchase to let', 1, '{
  "stages": [
   {"name": "Offer accepted", "expectedDays": 3, "tasks": [
     {"key": "mos", "name": "Memorandum of sale received", "offsetDays": 0, "owner": "Estate agent"},
     {"key": "instruct-solicitor", "name": "Instruct solicitor", "offsetDays": 1, "owner": "You"},
     {"key": "instruct-broker", "name": "Instruct broker", "offsetDays": 1, "owner": "You"},
     {"key": "choose-entity", "name": "Confirm owning entity", "offsetDays": 0, "owner": "You"}]},
   {"name": "Conveyancing and finance", "expectedDays": 70, "tasks": [
     {"key": "searches", "name": "Searches back", "dependsOn": ["instruct-solicitor"], "offsetDays": 21, "owner": "Solicitor"},
     {"key": "survey", "name": "Survey", "dependsOn": ["instruct-broker"], "offsetDays": 14, "owner": "Surveyor"},
     {"key": "mortgage-offer", "name": "Mortgage offer", "dependsOn": ["survey"], "offsetDays": 14, "owner": "Broker"},
     {"key": "insurance", "name": "Buildings insurance from exchange", "offsetDays": 0, "owner": "You"},
     {"key": "exchange", "name": "Exchange", "dependsOn": ["searches", "mortgage-offer"], "offsetDays": 7, "owner": "Solicitor"},
     {"key": "completion", "name": "Completion", "dependsOn": ["exchange"], "offsetDays": 14, "owner": "Solicitor"}]},
   {"name": "Refurb planning", "expectedDays": 14, "tasks": [
     {"key": "scope", "name": "Scope and schedule of works", "dependsOn": ["completion"], "offsetDays": 0, "owner": "You"},
     {"key": "quotes", "name": "Quotes and budget lock", "dependsOn": ["scope"], "offsetDays": 10, "owner": "You"}]},
   {"name": "Refurb", "expectedDays": 56, "tasks": [
     {"key": "strip-out", "name": "Strip-out", "dependsOn": ["quotes"], "offsetDays": 7, "owner": "Builder", "evidence": ["photos"]},
     {"key": "first-fix-electric", "name": "Rewire first fix", "dependsOn": ["strip-out"], "offsetDays": 7, "owner": "Electrician"},
     {"key": "first-fix-plumbing", "name": "Plumbing first fix", "dependsOn": ["strip-out"], "offsetDays": 7, "owner": "Plumber"},
     {"key": "plaster", "name": "Plaster", "dependsOn": ["first-fix-electric", "first-fix-plumbing"], "offsetDays": 7, "owner": "Builder"},
     {"key": "kitchen-bathroom", "name": "Kitchen and bathroom fit", "dependsOn": ["plaster"], "offsetDays": 5, "owner": "Builder"},
     {"key": "second-fix", "name": "Second fix", "dependsOn": ["kitchen-bathroom"], "offsetDays": 5, "owner": "Electrician"},
     {"key": "snagging", "name": "EICR and snagging", "dependsOn": ["second-fix"], "offsetDays": 3, "owner": "You", "evidence": ["certificate", "photos"]}]},
   {"name": "Compliance and handover", "expectedDays": 7, "tasks": [
     {"key": "gas-safety", "name": "Gas safety certificate", "dependsOn": ["snagging"], "offsetDays": 2, "owner": "Gas Safe engineer", "evidence": ["certificate"]},
     {"key": "epc", "name": "EPC", "dependsOn": ["snagging"], "offsetDays": 2, "owner": "Energy assessor", "evidence": ["certificate"]},
     {"key": "alarms", "name": "Smoke and CO alarms", "dependsOn": ["snagging"], "offsetDays": 1, "owner": "You"},
     {"key": "handover", "name": "Handover pack to letting agent", "dependsOn": ["gas-safety", "epc", "alarms"], "offsetDays": 1, "owner": "You"}]},
   {"name": "Let", "expectedDays": 21, "tasks": [
     {"key": "tenant", "name": "Tenant found and moved in", "dependsOn": ["handover"], "offsetDays": 21, "owner": "Letting agent"}]},
   {"name": "Refinance", "expectedDays": 60, "tasks": [
     {"key": "valuation-pack", "name": "Valuation pack with comparables and photos", "dependsOn": ["tenant"], "offsetDays": 0, "owner": "You"},
     {"key": "refi-application", "name": "Refinance application", "dependsOn": ["valuation-pack"], "offsetDays": 7, "owner": "Broker"},
     {"key": "refi-complete", "name": "New loan drawn, capital recycled", "dependsOn": ["refi-application"], "offsetDays": 45, "owner": "Broker"}]}
  ]}');

-- Compliance rules are data, not code: interval in months, which nations, and when a rule starts.
INSERT INTO settings (key, value) VALUES
 ('compliance_rules', '[
  {"key": "gas_safety", "label": "Gas safety certificate", "intervalMonths": 12, "nations": ["england","wales","scotland","ni"], "remindDays": [60, 30, 7]},
  {"key": "eicr", "label": "EICR", "intervalMonths": 60, "nations": ["england","wales","scotland"], "remindDays": [60, 30]},
  {"key": "epc", "label": "EPC", "intervalMonths": 120, "nations": ["england","wales","scotland","ni"], "remindDays": [90]},
  {"key": "alarms", "label": "Smoke and CO alarms", "trigger": "each_tenancy", "nations": ["england","wales","scotland","ni"]},
  {"key": "deposit", "label": "Deposit protected", "trigger": "each_tenancy", "withinDays": 30, "nations": ["england","wales","scotland","ni"]},
  {"key": "prs_database", "label": "Landlord database registration", "trigger": "once_per_landlord", "nations": ["england"], "note": "Rollout from late 2026 under the Renters Rights Act"}
 ]'),
 ('approval_limits', '{"repairGbp": 500}'),
 ('letting_agent_fee', '{"percentOfRent": 12}'),
 ('reserves', '{"perEntityGbp": 10000}');

INSERT INTO automation_rules (id, name, trigger, conditions, action, needs_approval) VALUES
 ('rule-statement', 'Letting agent statement email', 'email.statement', '{}', '{"do": "parse_statement_and_explain"}', true),
 ('rule-gas', 'Gas safety due in 30 days', 'compliance.due', '{"rule": "gas_safety", "days": 30}', '{"do": "email_letting_agent_for_certificate"}', true),
 ('rule-lead', 'Lead scores 85 or more', 'deal.scored', '{"minScore": 85}', '{"do": "add_to_digest"}', false),
 ('rule-chaser', 'No reply from agent in 5 days', 'contact.no_reply', '{"days": 5}', '{"do": "draft_chaser"}', true),
 ('rule-repair', 'Repair on statement over limit', 'statement.repair', '{"overSetting": "approval_limits.repairGbp"}', '{"do": "flag_and_draft_query"}', true),
 ('rule-fix-end', 'Fixed rate ending', 'loan.fix_ending', '{"monthsAhead": [6, 4, 2]}', '{"do": "draft_broker_review"}', true);
