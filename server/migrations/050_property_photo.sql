-- The photo that identifies a property. Deleting the file clears it.
ALTER TABLE properties ADD COLUMN photo_id text REFERENCES attachments(id) ON DELETE SET NULL;
