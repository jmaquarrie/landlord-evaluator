// Shared step catalogue. A source is a named adapter, never SQL or a URL supplied by a record.
export const SOURCES = {
  metrics: 'Figures for this record',
  history: 'Recent activity and calls',
  records: 'Your records or a smart list',
  deals: 'Open deal appraisals',
  prices: 'Listing price changes',
  viewings: 'Upcoming viewings',
  inspection: 'Viewing notes and the deal',
  agents: 'How agents are doing',
  questions: 'Agent Watch findings',
  jobs: 'Outstanding jobs',
  repairs: 'Maintenance history',
  assets: 'Property and floor plans',
  certificates: 'Certificates',
  inbox: 'Recent emails about it',
  message: 'The email it started from',
  documents: 'Its documents',
  loans: 'Mortgages',
  books: 'Money this month and last',
  lines: 'Recent payments',
  capital: 'Cash available',
  stress: 'What if costs go up?',
  locations: 'Places on a map',
};
export const OPERATIONS = {
  store: 'Remember something',
  calculate: 'Do a sum',
  compare: 'Compare two things',
  merge: 'Put two results together',
  transform: 'Tidy up text',
  aggregate: 'Add up a list',
  duplicates: 'Find repeats in a list',
  classify: 'Sort by keyword',
  document: 'Make a report',
  route: 'Plan a route',
};
export const DATA_STEPS = [
  {
    type: 'data.read',
    label: 'Look things up',
    description: 'Reads your records, documents or figures, for a later step to use.',
    defaultConfig: { sources: ['metrics'] },
  },
  {
    type: 'data.process',
    label: 'Work something out',
    description: 'Do a sum, compare two things or make a report. No AI needed.',
    defaultConfig: { operation: 'store', value: '' },
  },
];
export function dataProblem(type, cfg) {
  if (type === 'data.read') {
    if (
      !Array.isArray(cfg.sources) ||
      !cfg.sources.length ||
      cfg.sources.length > 5 ||
      cfg.sources.some((s) => typeof s !== 'string' || !Object.hasOwn(SOURCES, s))
    )
      return 'Choose one to five things to look up.';
    if (cfg.sources.includes('locations') && cfg.allowPostcodes !== true)
      return 'Allow the postcode lookup or remove that source.';
  }
  if (type === 'data.read' && cfg.sources.includes('records') && !cfg.recordType)
    return 'Choose which kind of record to look for.';
  if (type === 'data.process' && !Object.hasOwn(OPERATIONS, cfg.operation)) return 'Choose what to work out.';
  return null;
}
