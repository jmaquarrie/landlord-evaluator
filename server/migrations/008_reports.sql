-- Profit and loss and MTD settings (editable in Settings > Rules).
INSERT INTO settings (key, value) VALUES
 ('pnl', '{"financeCategories": ["Mortgage interest"]}'),
 -- MTD for Income Tax: qualifying income threshold by the tax year it applies from (start year).
 ('mtd_thresholds', '{"2026": 50000, "2027": 30000, "2028": 20000}');
