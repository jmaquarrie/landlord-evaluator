-- Indexes for hot unindexed foreign keys, partial lookups and chronological sorting.
CREATE INDEX IF NOT EXISTS properties_entity_idx ON properties (entity_id);
CREATE INDEX IF NOT EXISTS projects_entity_idx ON projects (entity_id);
CREATE INDEX IF NOT EXISTS projects_property_idx ON projects (property_id) WHERE property_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS loans_entity_idx ON loans (entity_id);
CREATE INDEX IF NOT EXISTS loans_property_idx ON loans (property_id) WHERE property_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS insurance_entity_idx ON insurance_policies (entity_id);
CREATE INDEX IF NOT EXISTS insurance_property_idx ON insurance_policies (property_id) WHERE property_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS emails_property_idx ON emails (property_id, received_at DESC) WHERE property_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS emails_contact_idx ON emails (contact_id, received_at DESC) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS record_links_contact_idx ON record_links (contact_id);
CREATE INDEX IF NOT EXISTS record_links_record_idx ON record_links (record_type, record_id);
CREATE INDEX IF NOT EXISTS bank_transactions_unexplained_idx ON bank_transactions (bank_account_id) WHERE coalesce(unexplained_amount, 0) <> 0;
CREATE INDEX IF NOT EXISTS bank_transactions_statement_idx ON bank_transactions (statement_id) WHERE statement_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_log_at_idx ON audit_log (at DESC);
CREATE INDEX IF NOT EXISTS tasks_owner_contact_idx ON tasks (owner_contact_id) WHERE owner_contact_id IS NOT NULL;
