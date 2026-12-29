INSERT INTO settings(key,value) VALUES ('property_operations','{}') ON CONFLICT DO NOTHING;
CREATE UNIQUE INDEX commitment_source ON tasks ((data->>'promiseKey')) WHERE data ? 'promiseKey';
CREATE UNIQUE INDEX commitments_project ON projects(property_id)
  WHERE data->>'type'='agent_commitments' AND deleted_at IS NULL;
