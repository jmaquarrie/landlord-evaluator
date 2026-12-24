-- How a FreeAgent line came to be tied to a property (F-499): null = FreeAgent's own property or project,
-- 'match' = its description names the property, 'hand' = the owner chose, including "not for one property"
-- (property_id null). A choice made by hand is kept when FreeAgent is read again.
ALTER TABLE ledger_lines ADD COLUMN property_by text CHECK (property_by IN ('match', 'hand'));
