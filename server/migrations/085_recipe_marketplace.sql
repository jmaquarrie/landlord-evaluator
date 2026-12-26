-- Keep installation provenance separate from user-editable recipe tags.
ALTER TABLE recipes ADD COLUMN marketplace_source text;
WITH turned_off AS (
  UPDATE recipes SET enabled=false,updated_at=now() WHERE is_example AND enabled RETURNING id
)
INSERT INTO audit_log(actor,action,record_type,record_id,before,after)
SELECT 'migration-085','update','recipes',id,'{"enabled":true}'::jsonb,'{"enabled":false}'::jsonb FROM turned_off;
