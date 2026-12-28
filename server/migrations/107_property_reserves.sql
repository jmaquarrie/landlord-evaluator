-- Cash to hold back is now worked out home by home: a share of its value (5% unless changed) or a set figure.
-- perEntityGbp stays as the figure for an owner with no home yet. Homes with their own figure go in `homes`, by property id.
UPDATE settings SET value = '{"basis": "percent", "percent": 5, "gbp": null, "homes": {}}'::jsonb || value
 WHERE key = 'reserves' AND jsonb_typeof(value) = 'object';
