-- What a lender or broker asks for (server/src/domain/lenderPack.js). `place` is where the document is
-- filed: company, person, entity, loan, tenancy, insurance, property, or certificate (with its rule).
-- `words` find it by file name when it is filed loosely. `count` is how many; `months` flags older files (0: never).
INSERT INTO settings (key, value) VALUES ('lender_pack', '{
 "valuationMonths": 12,
 "documents": [
  {"key": "accounts", "label": "Company accounts", "place": "company", "count": 2, "months": 0, "words": ["accounts"]},
  {"key": "company-bank", "label": "Company bank statements", "place": "company", "count": 3, "months": 4, "words": ["bank statement"]},
  {"key": "id", "label": "Photo ID", "place": "person", "count": 1, "months": 0, "words": ["passport", "driving licence"]},
  {"key": "address", "label": "Proof of address", "place": "person", "count": 1, "months": 3, "words": ["proof of address", "council tax", "utility bill"]},
  {"key": "tax", "label": "Tax calculations (SA302)", "place": "person", "count": 2, "months": 0, "words": ["sa302", "tax calculation"]},
  {"key": "tax-overview", "label": "Tax year overviews", "place": "person", "count": 2, "months": 0, "words": ["tax year overview"]},
  {"key": "person-bank", "label": "Personal bank statements", "place": "person", "count": 3, "months": 4, "words": ["bank statement"]},
  {"key": "mortgage", "label": "Mortgage statement", "place": "loan", "count": 1, "months": 12, "words": ["mortgage statement", "redemption"]},
  {"key": "tenancy", "label": "Tenancy agreement", "place": "tenancy", "count": 1, "months": 0, "words": ["tenancy agreement", "ast"]},
  {"key": "insurance", "label": "Buildings insurance", "place": "insurance", "count": 1, "months": 0, "words": ["insurance"]},
  {"key": "epc", "label": "EPC", "place": "certificate", "rule": "epc", "count": 1, "months": 0, "words": ["epc", "energy performance"]},
  {"key": "gas", "label": "Gas safety certificate", "place": "certificate", "rule": "gas_safety", "count": 1, "months": 0, "words": ["gas safety", "cp12"]},
  {"key": "eicr", "label": "EICR", "place": "certificate", "rule": "eicr", "count": 1, "months": 0, "words": ["eicr", "electrical installation"]}
 ]}');
