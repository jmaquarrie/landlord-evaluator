// Interactive feature walkthrough registry, progress storage, and spotlight geometry helpers.
// Adding a new tutorial is as simple as appending an entry to WALKTHROUGHS.

export const WALKTHROUGH_STORAGE_KEY = 'nectar:walkthroughs';

export const WALKTHROUGH_GROUPS = [
  'Getting started',
  'Home',
  'Inbox',
  'Portfolio',
  'Work',
  'Finance',
  'Contacts',
  'Automations',
  'Admin',
];

/**
 * Each walkthrough:
 * - id: unique slug
 * - group: label in the Help & walkthroughs modal
 * - title: short human name
 * - summary: 1-line description
 * - route: hash route to open when starting (e.g. '#/calls')
 * - sections: router section names that match this tour ("This page")
 * - page: the menu page it is about. Left out for people who can't open that page
 * - steps: array of { id, title, body, selectors, placement?, route? }
 */
export const WALKTHROUGHS = [
  {
    id: 'getting-started',
    page: 'today',
    group: 'Getting started',
    title: 'App basics',
    summary: 'Workspace switcher, search, quick actions, alerts, and navigation.',
    route: '#/',
    sections: [],
    steps: [
      {
        id: 'workspace',
        title: 'Switch entity or property',
        body: 'Filter the whole app to your household, a single company/entity, or one specific property using the workspace switcher.',
        selectors: ['[data-tour="workspace"]', '[data-tour="mobile-more"]'],
        placement: 'auto',
      },
      {
        id: 'search',
        title: 'Find anything instantly',
        body: 'Search properties, deals, contacts, emails, and settings from here — or press Cmd/Ctrl+K on a computer.',
        selectors: ['[data-tour="search"]', '[data-tour="search-mobile"]'],
        placement: 'bottom',
      },
      {
        id: 'quick-create',
        title: 'Quick create from anywhere',
        body: 'Jump straight into creating a scan, deal, task, viewing, or contact without leaving your current screen.',
        selectors: ['[data-tour="quick-create"]', '[data-tour="mobile-more"]'],
        placement: 'bottom',
      },
      {
        id: 'notifications',
        title: 'Notification centre',
        body: 'Urgent emails, calls, due tasks, and pending approvals collect here so nothing slips through the cracks.',
        selectors: ['[data-tour="notifications"]', '[data-tour="notifications-mobile"]'],
        placement: 'bottom',
      },
      {
        id: 'help',
        title: 'Help & walkthroughs anytime',
        body: 'Open Help (or press ? on your keyboard) whenever you want a shortcut reminder or to replay any feature walkthrough.',
        selectors: ['[data-tour="help"]', '[data-tour="mobile-more"]'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'today',
    page: 'today',
    group: 'Home',
    title: 'Today briefing',
    summary: 'Priorities, approvals, cash snapshot, and customisable dashboard cards.',
    route: '#/',
    sections: ['', 'today'],
    steps: [
      {
        id: 'intro',
        title: 'Your daily command centre',
        body: 'Today pulls together items needing your attention, upcoming viewings, pending approvals, and headline figures for the active entity.',
        selectors: ['main'],
        placement: 'center',
      },
      {
        id: 'kpis',
        title: 'Headline figures',
        body: 'Tap any KPI card to jump straight into the underlying report, or fold and customise which cards appear on your Today view.',
        selectors: ['main section.panel', 'main'],
        placement: 'bottom',
      },
      {
        id: 'alerts',
        title: 'Approvals & notifications',
        body: 'Use the bell icon in the top bar to approve, snooze, or dismiss urgent actions as they arrive in real time.',
        selectors: ['[data-tour="notifications"]', '[data-tour="notifications-mobile"]'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'dashboards',
    page: 'dashboards',
    group: 'Home',
    title: 'Dashboards & reports',
    summary: 'Build custom cross-object charts, tables, and shareable dashboards.',
    route: '#/dashboards',
    sections: ['dashboards', 'reports'],
    steps: [
      {
        id: 'bar',
        title: 'Switch dashboards or reports',
        body: 'Use the top bar to jump between your custom dashboards and the report builder, or override the date range for every tile at once.',
        selectors: ['[data-tour="section-bar"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'add-report',
        title: 'Add and rearrange tiles',
        body: 'Add a saved report, or make a new one by finishing a sentence such as “Show the number of deals by stage”. Toggle Edit layout to resize or reorder tiles.',
        selectors: ['[data-tour="section-actions"]', 'main button'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'email',
    page: 'email',
    group: 'Inbox',
    title: 'Email inbox',
    summary: 'Triage property mail, AI reply drafts, reminders, and sending.',
    route: '#/email',
    sections: ['email'],
    steps: [
      {
        id: 'sync',
        title: 'Refresh mail',
        body: 'New emails arrive automatically when connected via Google Direct, n8n, or Hermes. Tap Refresh to check right away.',
        selectors: ['[data-tour="section-actions"]', 'main button'],
        placement: 'bottom',
      },
      {
        id: 'filters',
        title: 'Filter by status, inbox & tags',
        body: 'Switch between To do, Unread, Later, Drafts, Sent, and Archived — or narrow down by sending inbox, sender type, or tag.',
        selectors: ['main input[type="search"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'list',
        title: 'Open, draft & approve replies',
        body: 'Select any thread to see linked properties and contacts, ask AI to draft a reply, edit it, and send safely through your chosen sender.',
        selectors: ['main .panel', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'calls',
    page: 'calls',
    group: 'Inbox',
    title: 'Calls inbox',
    summary: 'Review Vapi AI calls, transcripts, recordings, callbacks, and follow-ups.',
    route: '#/calls',
    sections: ['calls'],
    steps: [
      {
        id: 'sync-call',
        title: 'Refresh, log or place calls',
        body: 'Pull recent call history from Vapi, log a phone call from your device, or launch an AI call or one-shot recipe from the Action menu.',
        selectors: ['[data-tour="section-actions"]', 'main button'],
        placement: 'bottom',
      },
      {
        id: 'filters',
        title: 'Filter calls quickly',
        body: 'Search transcripts and summaries, toggle Inbound/Outbound, or focus on Unread and Urgent calls with one tap.',
        selectors: ['main input[type="search"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'detail',
        title: 'Transcripts, notes & next steps',
        body: 'Open any call to read chat-style transcript bubbles, play the recording, link related records, add tasks, or trigger an AI callback.',
        selectors: ['main aside + *', 'main .grid', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'viewings',
    page: 'viewings',
    group: 'Inbox',
    title: 'Calendar & viewings',
    summary: 'Track upcoming viewings, inspections, and synced calendar events.',
    route: '#/viewings',
    sections: ['viewings', 'calendar'],
    steps: [
      {
        id: 'overview',
        title: 'Viewings & property events',
        body: 'Every viewing, inspection, and follow-up date lives here alongside synced Google Calendar events.',
        selectors: ['[data-tour="section-bar"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'create',
        title: 'Schedule & link records',
        body: 'Create new viewings or calendar events linked directly to a deal, property, or contact so reminders and checklists stay attached.',
        selectors: ['[data-tour="section-actions"]', 'main'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'scan',
    page: 'scan',
    group: 'Inbox',
    title: 'Scans & documents',
    summary: 'Snap certificates, bills, or letters and review extracted updates.',
    route: '#/scan',
    sections: ['scan'],
    steps: [
      {
        id: 'capture',
        title: 'Snap or upload documents',
        body: 'Use Take photo on site or Choose files to upload PDFs and images. Multi-page uploads are read together as one document.',
        selectors: ['main .panel', 'main'],
        placement: 'bottom',
      },
      {
        id: 'review',
        title: 'Check before saving',
        body: 'NectarOS extracts key dates, amounts, and matching properties so you can confirm every update before it changes your records.',
        selectors: ['main [role="radiogroup"]', 'main [role="tablist"]', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'portfolio',
    page: 'portfolio',
    group: 'Portfolio',
    title: 'Properties & portfolio',
    summary: 'Manage properties, tenancies, compliance certificates, and documents.',
    route: '#/portfolio',
    sections: ['portfolio', 'property', 'owners', 'entity'],
    steps: [
      {
        id: 'bar',
        title: 'Properties, owners & entities',
        body: 'Switch between your properties, owning companies/entities, and individual owners from the top bar.',
        selectors: ['[data-tour="section-bar"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'records',
        title: 'Open a property profile',
        body: 'Tap any property to view its valuation, tenancy, compliance certificates, repair projects, ledger lines, emails, and uploaded files.',
        selectors: ['main .panel', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'deals',
    page: 'deals',
    group: 'Portfolio',
    title: 'Deals pipeline',
    summary: 'Screen BRR/BTL deals across Board, Map, and Table views.',
    route: '#/deals',
    sections: ['deals', 'deal', 'buy-box', 'assumptions', 'outreach'],
    steps: [
      {
        id: 'views',
        title: 'Board, Map & Table views',
        body: 'Drag cards between pipeline stages on the Board, compare locations on the Map, or sort metrics in Table view.',
        selectors: ['[data-tour="section-actions"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'new-deal',
        title: 'Add a deal & check your buy box',
        body: 'Use New deal to add a listing URL or address. Toggle Pass buy box to focus only on deals that meet your target criteria.',
        selectors: ['main button', 'main'],
        placement: 'bottom',
      },
      {
        id: 'evaluate',
        title: 'Model BRR, BTL & offers',
        body: 'Click any deal to open its full analysis — direct mortgage vs refinance figures, rent comparables, value-add plans, and offer pack.',
        selectors: ['main .panel', 'main'],
        placement: 'center',
      },
    ],
  },
  {
    id: 'deal-inbox',
    page: 'deal-inbox',
    group: 'Portfolio',
    title: 'Opportunities inbox',
    summary: 'Review automated property findings before promoting them to Deals.',
    route: '#/deal-inbox',
    sections: ['deal-inbox'],
    steps: [
      {
        id: 'overview',
        title: 'Screen new listings fast',
        body: 'Review properties discovered by your saved searches, spot price drops or auction flags, and blacklist postcodes you want to skip.',
        selectors: ['main .panel', 'main'],
        placement: 'bottom',
      },
      {
        id: 'actions',
        title: 'Shortlist, dismiss or convert',
        body: 'Switch between List and Map views, dismiss unwanted listings in bulk (with 30-minute undo), or convert winners straight into Deals.',
        selectors: ['[data-tour="section-actions"]', 'main'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'areas',
    page: 'areas',
    group: 'Portfolio',
    title: 'Research & rents',
    summary: 'Compare postcodes, sold prices, and local rental comparables.',
    route: '#/areas',
    sections: ['areas', 'rents'],
    steps: [
      {
        id: 'search',
        title: 'Compare UK areas & rents',
        body: 'Look up HM Land Registry sold prices, EPC data, and local rent listings to benchmark deals before making an offer.',
        selectors: ['main input[type="search"]', 'main input', 'main'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'rental-rules',
    page: 'rental-rules',
    group: 'Portfolio',
    title: 'Rental rules',
    summary: 'Track compliance rules, deposit checks, and statutory notices.',
    route: '#/rental-rules',
    sections: ['rental-rules'],
    steps: [
      {
        id: 'overview',
        title: 'Stay compliant automatically',
        body: 'See upcoming deadlines, missing tenant paperwork, and regional rental law checklists worked out from GOV.UK rules.',
        selectors: ['main .panel', 'main'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'tasks',
    page: 'projects',
    group: 'Work',
    title: 'Projects & tasks',
    summary: 'Manage refurbishments, maintenance jobs, subtasks, and Gantt timelines.',
    route: '#/tasks',
    sections: ['tasks', 'projects', 'project', 'maintenance'],
    steps: [
      {
        id: 'views',
        title: 'List, Board, Calendar & Gantt',
        body: 'Switch layouts from the header to manage day-to-day checklists or plan longer refurbishment schedules on a timeline.',
        selectors: ['[data-tour="section-actions"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'filters',
        title: 'Search & filter tasks',
        body: 'Show only tenant or maintenance projects, or filter by status and assignee. Completed tasks can be shown from Actions.',
        selectors: ['main input[type="search"]', 'main'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'finance',
    page: 'finance',
    group: 'Finance',
    title: 'Finance & books',
    summary: 'Track bank transactions, statements, invoices, borrowing, and tax reports.',
    route: '#/finance',
    sections: ['finance', 'growth', 'statement', 'invoice', 'lender-pack'],
    steps: [
      {
        id: 'tabs',
        title: 'One hub for every figure',
        body: 'Use the top bar to switch between Overview, Transactions, Reports, Borrowing and insurance, Invoices and Agents.',
        selectors: ['[data-tour="section-bar"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'content',
        title: 'Reconcile & refresh FreeAgent',
        body: 'Post agent statements, match supplier bills, refresh connected FreeAgent entities, and generate lender packs straight from live numbers.',
        selectors: ['main .panel', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'contacts',
    page: 'contacts',
    group: 'Contacts',
    title: 'Contacts & companies',
    summary: 'Organise trades, letting agents, solicitors, tenants, and companies.',
    route: '#/contacts',
    sections: ['contacts', 'contact', 'companies', 'company'],
    steps: [
      {
        id: 'search',
        title: 'Filter people, trades & views',
        body: 'The row along the top holds your views, companies and smart lists. Search by name or trade, or change between List, Table, and Cards layouts.',
        selectors: ['main input[type="search"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'bulk',
        title: 'Bulk tagging & history',
        body: 'Select multiple contacts to tag trades or add them to your core team, or open any person to view every linked call, email, and task.',
        selectors: ['main .panel', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'recipes',
    page: 'recipes',
    group: 'Automations',
    title: 'Recipes & automations',
    summary: 'Automate follow-ups, AI phone calls, approvals, and event workflows.',
    route: '#/recipes',
    sections: ['recipes', 'engagement'],
    steps: [
      {
        id: 'overview',
        title: 'Automate repetitive chasing',
        body: 'Create multi-step recipes or quick one-shots for emails, AI voice calls, reminders, and tasks — with built-in approval safety.',
        selectors: ['[data-tour="section-bar"]', 'main'],
        placement: 'bottom',
      },
      {
        id: 'run',
        title: 'Review before running',
        body: 'Every recipe lets you preview its steps, test safely in test mode, and track live outcomes in the step timeline.',
        selectors: ['main .panel', 'main'],
        placement: 'top',
      },
    ],
  },
  {
    id: 'history',
    page: 'history',
    group: 'Admin',
    title: 'History log',
    summary: 'Audit every user action, automation step, and AI model call.',
    route: '#/history',
    sections: ['history'],
    steps: [
      {
        id: 'stats',
        title: 'Monitor activity & AI spend',
        body: 'Track total actions, AI model calls, estimated token cost, and any failures in one place.',
        selectors: ['main .grid', 'main'],
        placement: 'bottom',
      },
      {
        id: 'filters',
        title: 'Filter by type, AI usage & date',
        body: 'Expand any one-line entry to inspect the verbose details, or filter down to AI-only actions and errors.',
        selectors: ['main input[type="search"]', 'main'],
        placement: 'bottom',
      },
    ],
  },
  {
    id: 'settings',
    page: 'settings',
    group: 'Admin',
    title: 'Settings & security',
    summary: 'Configure accounts, passkeys, active devices, automatic rules, and integrations.',
    route: '#/settings/account',
    sections: ['settings'],
    steps: [
      {
        id: 'account',
        title: 'Account, passkeys & devices',
        body: 'Manage your password, Face ID / Touch ID passkeys, and sign out any other active devices signed in to your account.',
        selectors: ['main .panel', 'main'],
        placement: 'bottom',
      },
      {
        id: 'nav',
        title: 'Explore all settings',
        body: 'Connect Google, FreeAgent, Vapi, automatic rules, custom fields, and notification preferences from the Settings menu.',
        selectors: ['aside', 'main select', 'main'],
        placement: 'right',
      },
    ],
  },
];

export function findWalkthrough(id) {
  return WALKTHROUGHS.find((w) => w.id === id) || null;
}

export function availableWalkthroughs(canOpen = () => true) {
  return WALKTHROUGHS.filter((w) => canOpen(w.page));
}

export function walkthroughForSection(section, canOpen) {
  const s = String(section || '');
  return availableWalkthroughs(canOpen).find(
    (w) => Array.isArray(w.sections) && w.sections.includes(s),
  ) || null;
}

export function readWalkthroughProgress() {
  try {
    const raw = localStorage.getItem(WALKTHROUGH_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function markWalkthroughDone(id, status = 'done') {
  if (!id) return {};
  const next = {
    ...readWalkthroughProgress(),
    [id]: { status: status === 'skipped' ? 'skipped' : 'done', at: new Date().toISOString() },
  };
  try {
    localStorage.setItem(WALKTHROUGH_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private browsing or quota full.
  }
  return next;
}

export function resetWalkthroughProgress(id = null) {
  if (!id) {
    try {
      localStorage.removeItem(WALKTHROUGH_STORAGE_KEY);
    } catch {
      // Ignore storage errors.
    }
    return {};
  }
  const next = { ...readWalkthroughProgress() };
  delete next[id];
  try {
    localStorage.setItem(WALKTHROUGH_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  return next;
}

/** Find the first matching element that is actually visible on screen. */
export function resolveVisibleTarget(selectors = []) {
  if (typeof document === 'undefined') return null;
  for (const sel of selectors) {
    if (!sel) continue;
    let nodes = [];
    try {
      nodes = [...document.querySelectorAll(sel)];
    } catch {
      continue;
    }
    for (const el of nodes) {
      const rect = el.getBoundingClientRect();
      if (rect.width >= 4 && rect.height >= 4) {
        return el;
      }
    }
  }
  return null;
}

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

/**
 * Pure layout calculator for the coachmark popup relative to a spotlight rect.
 * Returns { left, top, width, centered, actualPlacement }.
 */
export function computePopoverPosition(
  targetRect,
  viewport = { width: 1280, height: 800 },
  card = { width: 340, height: 210 },
  placement = 'auto',
) {
  const margin = 12;
  const gap = 14;
  const vw = Math.max(280, viewport.width || 1280);
  const vh = Math.max(320, viewport.height || 800);
  const width = Math.min(card.width || 340, vw - margin * 2);
  const height = Math.min(card.height || 210, vh - margin * 2);

  if (!targetRect || placement === 'center' || targetRect.height >= vh * 0.72) {
    return {
      left: Math.round((vw - width) / 2),
      top: Math.round(clamp((vh - height) / 2, margin, vh - height - margin)),
      width: Math.round(width),
      centered: true,
      actualPlacement: 'center',
    };
  }

  const spaceBelow = vh - targetRect.bottom - gap - margin;
  const spaceAbove = targetRect.top - gap - margin;
  const spaceRight = vw - targetRect.right - gap - margin;
  const spaceLeft = targetRect.left - gap - margin;

  let actual = placement;
  if (actual === 'auto') {
    if (spaceBelow >= height) actual = 'bottom';
    else if (spaceAbove >= height) actual = 'top';
    else if (spaceRight >= width) actual = 'right';
    else if (spaceLeft >= width) actual = 'left';
    else actual = spaceBelow >= spaceAbove ? 'bottom' : 'top';
  }

  let left;
  let top;
  if (actual === 'bottom') {
    top = targetRect.bottom + gap;
    left = targetRect.left + targetRect.width / 2 - width / 2;
  } else if (actual === 'top') {
    top = targetRect.top - gap - height;
    left = targetRect.left + targetRect.width / 2 - width / 2;
  } else if (actual === 'right') {
    left = targetRect.right + gap;
    top = targetRect.top + targetRect.height / 2 - height / 2;
  } else {
    left = targetRect.left - gap - width;
    top = targetRect.top + targetRect.height / 2 - height / 2;
  }

  return {
    left: Math.round(clamp(left, margin, Math.max(margin, vw - width - margin))),
    top: Math.round(clamp(top, margin, Math.max(margin, vh - height - margin))),
    width: Math.round(width),
    centered: false,
    actualPlacement: actual,
  };
}
