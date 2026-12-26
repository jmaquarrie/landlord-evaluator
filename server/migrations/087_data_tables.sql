-- Data tables: named tables with their own columns. Recipes add a row for each reply, and people can edit them.
CREATE TABLE data_tables (
  id text PRIMARY KEY,
  name text NOT NULL,
  columns jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE TABLE data_table_rows (
  id text PRIMARY KEY,
  table_id text NOT NULL REFERENCES data_tables(id) ON DELETE CASCADE,
  label text,
  "values" jsonb NOT NULL DEFAULT '{}',
  -- 'reading' while AI has still to read `raw`, 'failed' when it could not.
  status text NOT NULL DEFAULT 'ready' CHECK (status IN ('ready', 'reading', 'failed')),
  raw text,
  tries int NOT NULL DEFAULT 0,
  lease_until timestamptz,
  -- Kept as text so a row outlives the run it came from.
  run_id text,
  row_key text,
  source jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
-- A second reply from the same person in the same run changes their row instead of adding one.
CREATE UNIQUE INDEX data_table_rows_key ON data_table_rows(table_id, run_id, row_key) WHERE row_key IS NOT NULL;
CREATE INDEX data_table_rows_table ON data_table_rows(table_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX data_table_rows_reading ON data_table_rows(run_id) WHERE status = 'reading';
