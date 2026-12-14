-- Capital allocation planner settings (lender pack needs no new tables).
-- Rental cover (ICR) = annual rent / annual interest at the lender's stress rate.
INSERT INTO settings (key, value) VALUES
 ('capital_planner', '{"targetLtvPercent": 75, "stressRatePercent": 5.5, "icrCompanyPercent": 125,
   "icrPersonalPercent": 145, "refinanceCostGbp": 1500, "minReleaseGbp": 10000, "dealCashNeededGbp": 40000}');
