-- FreeAgent is the source of truth for money. Sync now reads each bank line's explanations
-- (category, property/project) and mirrors them into ledger_lines with source = 'freeagent'.
-- For an entity connected to FreeAgent, reports use only those lines.
-- Also: deleted contacts go to an archive and are removed for good after a set number of days.

ALTER TABLE bank_transactions ADD COLUMN category text;            -- FreeAgent category name(s), joined
ALTER TABLE bank_transactions ADD COLUMN fa_explained boolean NOT NULL DEFAULT false;

-- Which FreeAgent property (landlord accounts) or project (companies) is this property.
ALTER TABLE properties ADD COLUMN freeagent_ref text;

-- The FreeAgent property/project url on a mirrored line, so relinking a property re-tags its lines.
ALTER TABLE ledger_lines ADD COLUMN external_target text;
CREATE UNIQUE INDEX ledger_lines_source_ref ON ledger_lines (source, external_ref) WHERE external_ref IS NOT NULL AND source = 'freeagent';

ALTER TABLE contacts ADD COLUMN deleted_at timestamptz;
CREATE INDEX contacts_deleted ON contacts (deleted_at) WHERE deleted_at IS NOT NULL;

INSERT INTO settings (key, value) VALUES ('archive', '{"contactDays": 90}');
INSERT INTO settings (key, value) VALUES ('dashboards', '{"widgets": ["kpis", "pnl_months", "freeagent_pnl", "cashflow", "rent_by_property", "costs_by_category", "unexplained"]}');
