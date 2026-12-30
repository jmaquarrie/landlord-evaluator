// Shared topic extraction and cross-topic invalidation rules for real-time updates.
// Pure ES module used by both the server (/api/events + onResponse) and client (api.js + liveEvents.js).

const IGNORED_WRITE_PREFIXES = [
  '/api/auth',
  '/api/logs',
  '/api/health',
  '/api/events',
  '/api/search',
  '/api/chat',
  '/api/hermes',
  '/api/maestro',
  '/api/voice',
  '/api/ai',
  '/api/dev',
  '/api/public',
  '/api/report-builder/run',
  '/api/email/capture-contact',
];

const IGNORED_READ_PREFIXES = [
  '/api/health',
  '/api/events',
  '/api/auth',
];

// Read-only or compute POST endpoints that must never trigger live revalidation (prevents loops).
const IGNORED_POST_SUFFIX_RE = /\/(?:preview|dry-run|suggest|summary|match|prefill|simulate|test|draft-from-prompt|ask|render|export|pdf|csv|search|check|verify)$/i;

const EVENT_TYPE_MAP = {
  email: { type: 'email', resource: 'email' },
  whatsapp: { type: 'whatsapp', resource: 'whatsapp' },
  calls: { type: 'call', resource: 'calls' },
  call: { type: 'call', resource: 'calls' },
  'direct-calls': { type: 'call', resource: 'calls' },
  'incoming-calls': { type: 'call', resource: 'calls' },
  approvals: { type: 'approval', resource: 'approvals' },
  approval: { type: 'approval', resource: 'approvals' },
  notifications: { type: 'notification', resource: 'notifications' },
  notification: { type: 'notification', resource: 'notifications' },
  captures: { type: 'scan', resource: 'scans' },
  scan: { type: 'scan', resource: 'scans' },
  scans: { type: 'scan', resource: 'scans' },
  'share-target': { type: 'scan', resource: 'scans' },
  autopilot: { type: 'autopilot', resource: 'autopilot' },
  calendar: { type: 'record', resource: 'viewings' },
  viewings: { type: 'record', resource: 'viewings' },
};

const DERIVED_TOPICS = {
  email: ['notifications', 'inbox-counts', 'today', 'activity', 'history'],
  whatsapp: ['notifications', 'today', 'activity', 'history'],
  calls: ['notifications', 'inbox-counts', 'today', 'activity', 'history'],
  approvals: ['notifications', 'today', 'runs', 'email', 'whatsapp', 'calls'],
  scans: ['notifications', 'today', 'history'],
  autopilot: ['notifications', 'today', 'history'],
  notifications: ['today'],
  properties: ['notifications', 'today', 'reports', 'history', 'property-ownership'],
  'property-ownership': ['properties', 'reports', 'today', 'history'],
  tenancies: ['properties', 'rent-ledger', 'notifications', 'today', 'reports', 'history'],
  compliance: ['properties', 'notifications', 'today', 'history'],
  'property-visits': ['properties', 'notifications', 'today', 'history'],
  'service-charges': ['properties', 'reports', 'history'],
  loans: ['properties', 'reports', 'notifications', 'today', 'history'],
  insurance: ['properties', 'reports', 'notifications', 'today', 'history'],
  valuations: ['properties', 'reports', 'today', 'history'],
  'lived-in-periods': ['properties', 'reports', 'history'],
  ledger: ['properties', 'projects', 'reports', 'notifications', 'today', 'history'],
  'rent-ledger': ['properties', 'tenancies', 'reports', 'notifications', 'today', 'history'],
  statements: ['properties', 'ledger', 'reports', 'notifications', 'today', 'history'],
  invoices: ['properties', 'reports', 'notifications', 'today', 'history'],
  freeagent: ['ledger', 'reports', 'notifications', 'today'],
  goals: ['reports', 'today', 'history'],
  tasks: ['projects', 'properties', 'deals', 'today', 'notifications', 'history'],
  projects: ['tasks', 'properties', 'deals', 'reports', 'today', 'notifications', 'history'],
  'project-budget': ['projects', 'reports', 'history'],
  deals: ['today', 'notifications', 'history', 'reports'],
  'outreach-campaigns': ['deals', 'history'],
  'outreach-targets': ['deals', 'outreach-campaigns', 'history'],
  research: ['deals', 'notifications', 'today', 'history'],
  'rent-comparables': ['deals', 'properties', 'history'],
  contacts: ['companies', 'history', 'properties', 'deals'],
  companies: ['contacts', 'history'],
  'contact-activities': ['contacts', 'companies', 'properties', 'deals', 'history'],
  viewings: ['today', 'notifications', 'history', 'deals', 'properties'],
  recipes: ['runs', 'today', 'notifications', 'history'],
  runs: ['recipes', 'today', 'notifications', 'history'],
  attachments: ['properties', 'deals', 'contacts', 'companies', 'projects', 'tasks', 'email'],
  'record-links': ['properties', 'deals', 'contacts', 'companies', 'projects', 'tasks', 'email', 'calls'],
  'record-owners': ['properties', 'deals', 'contacts', 'companies', 'projects', 'tasks'],
  signing: ['properties', 'deals', 'notifications', 'today'],
  'share-links': ['properties', 'deals'],
  entities: ['people', 'properties', 'reports', 'today', 'history'],
  people: ['entities', 'reports', 'history'],
  'entity-shares': ['entities', 'people', 'reports', 'history'],
  dashboards: ['report-builder', 'today'],
  'report-builder': ['dashboards', 'today'],
  settings: ['config'],
  config: ['settings'],
  'message-approval': ['config', 'settings', 'approvals'],
  import: ['*'],
};

function cleanPath(url) {
  if (typeof url !== 'string') return '';
  return url.split('?')[0].replace(/\/+$/, '');
}

/**
 * Return `{ type, resource }` for a mutating API route, or `null` if it should not broadcast.
 */
export function topicForApiPath(url, method = 'POST') {
  const path = cleanPath(url);
  if (!path.startsWith('/api/')) return null;
  if (IGNORED_WRITE_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  if (String(method).toUpperCase() === 'POST' && IGNORED_POST_SUFFIX_RE.test(path)) return null;

  const segs = path.split('/').filter(Boolean); // ['api', seg1, ...]
  const seg = segs[1];
  if (!seg) return null;
  if (EVENT_TYPE_MAP[seg]) return EVENT_TYPE_MAP[seg];
  // Nested mutations under /api/properties/:id/floor-plan or /api/properties/:id/log still belong to properties.
  return { type: 'record', resource: seg };
}

/**
 * Normalize an incoming SSE `{ event, payload }` pair into one or more resource topic keys.
 */
export function topicsFromLiveEvent(event, payload) {
  const resource = payload?.resource ? String(payload.resource) : '';
  if (resource) return [EVENT_TYPE_MAP[resource]?.resource || resource];
  if (EVENT_TYPE_MAP[event]) return [EVENT_TYPE_MAP[event].resource];
  if (event === 'update' || event === 'record') return ['today', 'notifications'];
  return [];
}

/**
 * Return the topic keys that a GET request depends on (used by useLoad for targeted revalidation).
 */
export function readTopicsForApiPath(url) {
  const path = cleanPath(url);
  if (!path.startsWith('/api/')) return [];
  if (IGNORED_READ_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return [];
  const segs = path.split('/').filter(Boolean); // ['api', seg1, seg2, seg3...]
  const seg = segs[1];
  if (!seg) return [];

  if (seg === 'today') return ['today'];
  if (seg === 'reports') return ['reports'];
  if (seg === 'email' && segs[2] === 'counts') return ['email', 'inbox-counts'];
  if (seg === 'calls' && segs[2] === 'summary') return ['calls', 'inbox-counts'];
  if (seg === 'properties' && segs[3] === 'log') return ['properties', 'activity'];
  if (seg === 'properties' && segs[3] === 'floor-plan') return ['properties', 'tasks'];
  if (seg === 'properties' && segs[3] === 'hpi-estimate') return ['properties', 'valuations'];
  if (seg === 'properties' && segs[3] === 'area-data') return ['properties'];
  if (seg === 'history') return ['history'];
  if (seg === 'logs') return ['logs'];

  const mapped = EVENT_TYPE_MAP[seg]?.resource || seg;
  return [mapped];
}

/**
 * Expand changed resource topics into the full set of dependent topics to revalidate.
 */
export function expandChangedTopics(topics) {
  const out = new Set();
  for (const raw of topics || []) {
    if (!raw) continue;
    const t = EVENT_TYPE_MAP[raw]?.resource || String(raw);
    if (t === '*') {
      out.add('*');
      return out;
    }
    out.add(t);
    const extra = DERIVED_TOPICS[t];
    if (extra) {
      for (const dep of extra) out.add(dep);
    }
  }
  return out;
}

/**
 * True if a loader's tracked read topics intersect the expanded changed topics.
 */
export function shouldReloadForTopics(readTopics, expandedChanged) {
  if (!readTopics || !readTopics.size) return false;
  if (!expandedChanged || !expandedChanged.size) return false;
  if (expandedChanged.has('*')) return true;
  for (const t of readTopics) {
    if (expandedChanged.has(t)) return true;
  }
  return false;
}
