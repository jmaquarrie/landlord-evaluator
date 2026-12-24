-- "Ignore" in the daily brief (F-481): the item stays away until something new joins it. `parts` is what it
-- was made of when it was ignored (for example each certificate and its date), and group_key what it is about.
ALTER TABLE brief_feedback DROP CONSTRAINT brief_feedback_choice_check;
ALTER TABLE brief_feedback ADD CONSTRAINT brief_feedback_choice_check CHECK (choice IN ('later', 'not_useful', 'ignore'));
ALTER TABLE brief_feedback ADD COLUMN group_key text;
ALTER TABLE brief_feedback ADD COLUMN parts text[] NOT NULL DEFAULT '{}';
