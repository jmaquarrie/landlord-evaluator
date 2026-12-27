-- An email is urgent by what it says now, with the sender counting too. Every email from a listed domain was marked
-- urgent before, so open ones that say nothing pressing go back to Needs attention.
UPDATE emails SET
  attention_level = CASE WHEN coalesce(subject, '') || ' ' || left(coalesce(body_text, ''), 6000)
    ~* '\m(urgent(ly)?|asap|emergency|overdue|final (demand|reminder)|legal (action|proceedings)|county court|court (order|hearing|date|claim)|tribunal|possession order|section (21|8)|eviction|notice to quit|deadline|boiler|leak(s|ing)?|flood(ed|ing)?|burst pipe|no (heating|hot water|water|electricity|power)|smell (of )?gas|carbon monoxide|by (today|tomorrow|monday|tuesday|wednesday|thursday|friday)|as soon as possible|still waiting|arrears|solicitor|complaint)\M'
    THEN 'urgent' ELSE 'normal' END,
  attention_reason = replace(attention_reason, ', on your urgent list', ', a sender on your list')
WHERE attention_reason LIKE 'From %, on your urgent list' AND NOT resolved;
