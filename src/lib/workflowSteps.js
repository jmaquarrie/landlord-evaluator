// Shared step catalogue. A source is a named adapter, never SQL or a URL supplied by a record.
export const SOURCES = {
  metrics: 'Attached record calculations',
  history: 'Recent activity and calls',
  records: 'Find records or smart list members',
  deals: 'Open deal appraisals',
  prices: 'Listing price changes',
  viewings: 'Upcoming viewings',
  inspection: 'Viewing notes and linked appraisal',
  agents: 'Agent performance',
  questions: 'Agent Watch findings',
  jobs: 'Outstanding jobs',
  repairs: 'Maintenance history',
  assets: 'Property and floor plans',
  certificates: 'Compliance register',
  inbox: 'Recent linked correspondence',
  message: 'Attached email',
  documents: 'Linked documents and OCR',
  loans: 'Mortgage register',
  books: 'Current and previous month',
  lines: 'Recent transactions',
  capital: 'Available capital',
  stress: 'Cash flow stress test',
  locations: 'Postcode coordinates',
};
export const OPERATIONS = {
  store: 'Store a variable',
  calculate: 'Calculate',
  compare: 'Compare two values',
  merge: 'Merge objects',
  transform: 'Transform text',
  aggregate: 'Aggregate rows',
  duplicates: 'Find duplicate values',
  classify: 'Classify by keyword',
  document: 'Generate Markdown report',
  route: 'Order stops by distance',
};
export const DATA_STEPS = [
  {
    type: 'data.read',
    label: 'Read data',
    description: 'Read records, documents or reports. Selected sources run in parallel.',
    defaultConfig: { sources: ['metrics'] },
  },
  {
    type: 'data.process',
    label: 'Process data',
    description: 'Calculate, compare, transform or produce a report without AI.',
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
      return 'Choose between one and five supported data sources.';
    if (cfg.sources.includes('locations') && cfg.allowPostcodes !== true)
      return 'Allow the postcode lookup or remove that source.';
  }
  if (type === 'data.read' && cfg.sources.includes('records') && !cfg.recordType)
    return 'Choose a record type for this search.';
  if (type === 'data.process' && !Object.hasOwn(OPERATIONS, cfg.operation)) return 'Choose a supported data operation.';
  return null;
}
