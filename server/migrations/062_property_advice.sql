-- "What to do" with a property (server/src/domain/advice.js). newRatePercent is the mortgage rate you
-- have been quoted; 0 means not set, and the lender stress rate stands in for it.
INSERT INTO settings (key, value) VALUES
 ('property_advice', '{"closeCallPercent": 5, "minYearlyGainGbp": 250, "refinanceWindowDays": 180, "newRatePercent": 0, "minMonthsOfBooks": 6}');
