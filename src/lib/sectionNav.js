// The bar at the top of every section page (F-259): the section's name, its tabs (six at most, the
// same pages as the main menu), then related settings on the right. Record pages (one deal,
// property, project...) have their own header instead, so they get no bar.
// A tab is one page, or a few pages that belong together: { id (access), label, pages: [...] }.
// The tab you are on opens a small menu of its pages, so there is never a second row of tabs.
// A page: { label, href, sections: route sections it is active on, when?(route id), hideWithId }.
// A page with `empty` waits under More, at the end of the tabs, until something arrives in it (decision 221).
// An extra with `sections` only shows on those pages, so a bar never carries two gears.
import {showTool} from './workspaceFocus.js';
import { FINANCE_TABS, findSection } from './pageSections.js';

const DEAL_PAGES = ['deals', 'deal-inbox', 'buy-box', 'assumptions', 'outreach'];
const RECIPE_PAGES = ['recipes', 'engagement', 'call'];
const RECIPE_LISTS = ['one-shots', 'runs', 'data', 'marketplace', 'tables'];
const OWNER_IDS = ['entities', 'people'];
const page = (id, label, href, sections, more = {}) => ({ id, label, pages: [{ label, href, sections, ...more }] });

/** Pages of their own that sit beside one of Finance's tabs. */
const BESIDE = {
  borrowing: [{ label: 'Lender pack', href: '#/lender-pack', sections: ['lender-pack'] }, { label: 'Capital and growth', href: '#/growth', sections: ['growth'] }],
};

export const SECTION_BARS = [
  {
    key: 'dashboards',
    title: 'Reports',
    tabs: [
      page('dashboards', 'Dashboards', '#/dashboards', ['dashboards']),
      page('reports', 'Sample reports', '#/reports', ['reports'], { hideWithId: true }),
    ],
    extras: [],
  },
  {
    key:'calendar',title:'Calendar',
    tabs:[page('viewings', 'Calendar', '#/viewings', ['viewings', 'calendar']),],
    extras:[{ label: 'Calendar settings', href: '#/settings/calendar', ownerOnly: true, sections: ['viewings', 'calendar'] },],
  },
  {
    key: 'inbox',
    title: 'Inbox',
    tabs: [
      page('email', 'Inbox', '#/inbox', ['inbox']),
      page('email', 'Email', '#/email', ['email']),
      page('whatsapp', 'WhatsApp', '#/whatsapp', ['whatsapp'], { empty: 'whatsapp' }),
      page('calls', 'Calls & SMS', '#/calls', ['calls'], { empty: 'calls' }),
      page('scan', 'Scans', '#/scan', ['scan'], { hideWithId: true, empty: 'scan' }),
    ],
    extras: [
      { label: 'Email accounts and rules', href: '#/settings/email', ownerOnly: true, sections: ['email'] },
      { label: 'WhatsApp connections', href: '#/settings/connections', ownerOnly: true, sections: ['whatsapp'] },
      { label: 'Phone settings', href: '#/settings/recipes', ownerOnly: true, sections: ['calls'] },
      { label: 'Scan settings', href: '#/settings/drive', ownerOnly: true, sections: ['scan'] },
    ],
  },
  {
    key: 'portfolio',
    title: 'Portfolio',
    tabs: [
      page('portfolio', 'Properties', '#/portfolio', ['portfolio'], { when: (id) => !OWNER_IDS.includes(id) }),
      page('strategy', 'Strategy', '#/strategy', ['strategy']),
      page('rental-rules', 'Rental rules', '#/rental-rules', ['rental-rules']),
      page('owners', 'Owners', '#/owners', ['owners', 'portfolio'], { when: (id) => !id || OWNER_IDS.includes(id) }),
    ],
    extras: [
      { label: 'Portfolio settings', href: '#/settings/portfolio', ownerOnly: true, sections: ['portfolio', 'rental-rules', 'owners'] },
    ],
  },
  {
    key: 'opportunities',
    title: 'Opportunities',
    tabs: [
      page('deal-inbox', 'Opportunities', '#/deal-inbox', ['deal-inbox'], { empty: 'deal-inbox' }),
      { id: 'areas', label: 'Research', pages: [{ label: 'Area finder', href: '#/areas', sections: ['areas'] }, { label: 'Rents', href: '#/rents', sections: ['rents'] }] },
    ],
    extras: [{label:'Opportunity settings',href:'#/settings/deals',ownerOnly:true}],
  },
  {
    key: 'deals',
    title: 'Deals',
    tabs: [
      page('deals', 'Pipeline', '#/deals', ['deals']),
      page('deals', 'Buy box', '#/buy-box', ['buy-box', 'assumptions']),
      page('deals', 'Outreach', '#/outreach', ['outreach'], { hideWithId: true, empty: 'outreach' }),
    ],
    extras: [
      { label: 'Deal settings', href: '#/settings/deals', ownerOnly: true, sections: DEAL_PAGES },
    ],
  },
  {
    key: 'work',
    title: 'Work',
    tabs: [
      // One list. Which kind of project shows is a choice on the page, and each choice keeps its address.
      { id: 'projects', label: 'Projects & tasks', pages: [
        { label: 'Projects & tasks', href: '#/tasks', sections: ['tasks'] },
        { label: 'Tenant projects', href: '#/tenant-projects', sections: ['tenant-projects'] },
        { label: 'Maintenance projects', href: '#/maintenance', sections: ['maintenance'] },
      ] },
    ],
    extras: [{ label: 'Work settings', href: '#/settings/work', ownerOnly: true }],
  },
  {
    key: 'finance',
    title: 'Finance',
    tabs: [...FINANCE_TABS.map((t) => ({ id: t.nav, label: t.label, pages: [
      { label: t.label, href: t.id === 'overview' ? '#/finance' : `#/finance/${t.id}`, sections: ['finance'], when: (id) => findSection(FINANCE_TABS, id).tab.id === t.id },
      ...(BESIDE[t.id] || []),
    ] }))],
    extras: [{ label: 'Finance settings', href: '#/settings/finance', ownerOnly: true, sections: ['finance', 'growth'] }],
  },
  {
    key: 'contacts',
    title: 'Contacts',
    ownTabs: true, // its views, companies and smart lists are the first menu over the list (ContactViews.jsx)
    tabs: [
      page('contacts', 'Contacts', '#/contacts', ['contacts']),
      page('tenants', 'Tenants', '#/tenants', ['tenants']),
      page('lists', 'Smart lists', '#/lists', ['lists']),
      page('companies', 'Companies', '#/companies', ['companies']),
    ],
    extras: [{ label: 'Contact settings', href: '#/settings/fields', ownerOnly: true }],
  },
  {
    key: 'automations',
    title: 'Automations',
    tabs: [
      page('recipes','Recipes','#/recipes',['recipes','engagement'],{when:id=>!RECIPE_LISTS.includes(id)}),
      page('one-shots', 'One-shots', '#/recipes/one-shots', ['recipes', 'call'], { when: (id) => id === 'one-shots' || !id }),
      page('recipes','All runs','#/recipes/runs',['recipes'],{when:id=>id==='runs'}),
      page('queue', 'Scheduled', '#/queue', ['queue']),
      page('workshop', 'Agents', '#/workshop', ['workshop']),
      // Marketplace opens from Create. Its direct address still has a back route to Recipes.
      {id:'data-automation',label:'Data automation',pages:[
        {label:'Data automation',href:'#/recipes/data',sections:['recipes'],when:id=>id==='data'},
        {label:'Tables',href:'#/recipes/tables',sections:['recipes'],when:id=>id==='tables'},
      ]},
    ],
    extras: [
      { label: 'Approvals and safety', href: '#/settings/sending', ownerOnly: true, sections: RECIPE_PAGES },
    ],
  },
  {
    key: 'ask',
    title: 'Ask',
    tabs: [
      page('chat', 'Chat', '#/chat', ['chat']),
      page('ask', 'Search documents', '#/ask', ['ask']),
    ],
    extras: [{ label: 'AI and Hermes settings', href: '#/settings/ai', ownerOnly: true }],
  },
  {
    key: 'history',
    title: 'History',
    tabs: [
      page('history', 'Activity', '#/history', ['history'], { when: (id) => id !== 'logs' }),
      page('history', 'Logs', '#/history/logs', ['history'], { when: (id) => id === 'logs' }),
    ],
    extras: [],
  },
];

/**
 * The bar for a route, or null when the page has no section bar (Today, Settings and record pages).
 * @param {string} section first route part
 * @param {string|undefined} id second route part
 * @param {{ canNavigate?: (id: string) => boolean, isOwner?: boolean, unused?: Set<string> }} [opts]
 */
export function sectionBarFor(section, id, { canNavigate = () => true, isOwner = true, unused = new Set(), tools = null } = {}) {
  const key = section || '';
  if(key==='recipes' && id==='marketplace') return sectionBarFor('recipes',undefined,{canNavigate,isOwner,unused,tools});
  for (const bar of SECTION_BARS) {
    const on = (p) => p.sections.includes(key) && (!p.when || p.when(id));
    const active = bar.tabs.find((t) => t.pages.some(on));
    if (!active) continue;
    const current = active.pages.find(on);
    if ((current.hideWithId && id) || !canNavigate(active.id)) return null;
    const mine = bar.tabs.map(t => {
      if(!tools || bar.key!=='finance' || t!==active)return t;
      return {...t,pages:t.pages.filter(p=>on(p)||showTool({workspaceTools:tools},p.href.split('/').pop()))};
    }).filter((t) => (isOwner || t.id !== 'workshop') && canNavigate(t.id));
    const waits = (t) => t !== active && unused.has(t.pages[0].empty);
    return {
      key: bar.key,
      title: bar.title,
      page: current.label,
      ownTabs: Boolean(bar.ownTabs),
      more: mine.filter(waits).map((t) => ({ label: t.label, href: t.pages[0].href })),
      tabs: mine.filter((t) => !waits(t)).map((t) => ({
        id: t.id,
        label: t.label,
        href: t.pages[0].href,
        active: t.id === active.id && t.pages.some(on),
        ...(t.pages.some(on) && t.pages.length > 1 && { pages: t.pages.map((p) => ({ label: p.label, href: p.href, active: p === current })) }),
      })),
      extras: bar.extras.filter((x) => (isOwner || !x.ownerOnly) && (!x.sections || x.sections.includes(key))),
    };
  }
  return null;
}
