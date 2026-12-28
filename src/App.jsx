import DataBackground from './components/DataBackground.jsx';
import { applyAppearance, savedAppearance } from './lib/appearance.js';
import Countdowns from './os/components/Countdowns.jsx';
import { Component, Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { settingsGroups, settingsSection } from './lib/settingsMenu.js';
import { menuIcon } from './lib/menuIcons.js';
import { SettingsResults, useSettingsSearch } from './os/components/SettingsSearch.jsx';
import { goBack, navigate } from './router.js';
import { rememberSearch, useLastSearch } from './lib/lastSearch.js';
import ObjectActions from './os/components/ObjectActions.jsx';
import { api, openFile, useLoad } from './os/api.js';
import { StoreProvider, useStore } from './state/store.jsx';
import { useRoute } from './router.js';
import { useDialogFocus } from './lib/dialogFocus.js';
import { RecordTile, hasTile, Button, EmptyState, Modal, Segmented, Tag, TextInput, cx, IconButton, TextButton, Heading, Glyph, tabClass, useTabInView, Input, LogoLoader, Toggle, Chip, Tooltip, StarButton } from './components/ui.jsx';
import { PageOwner, usePagesWithDocked } from './lib/dockedModals.js';
import { ConfirmProvider } from './os/ConfirmDialog.jsx';
import { DirectCallHost } from './os/components/DirectCall.jsx';
import { OneShotHost } from './os/components/OneShotChooser.jsx';
import { SessionProvider, useSession } from './os/session.jsx';
import { useVersion } from './os/useVersion.js';
import { useLiveEvents } from './os/liveEvents.js';
import AppStatusBar from './os/components/AppStatusBar.jsx';
import { WalkthroughProvider, useWalkthrough } from './os/components/Walkthrough.jsx';
import { WALKTHROUGH_GROUPS, availableWalkthroughs, walkthroughForSection } from './lib/walkthroughs.js';
import { logEvent } from './os/appLog.js';
import { AccountMenu } from './os/Account.jsx';
import { useInboxCounts } from './os/inboxCounts.js';
import { useUnusedPages } from './os/pagesInUse.js';
import FormModal, { More } from './os/components/FormModal.jsx';
import { ActionsMenu, PhoneBarContext, TopActionsContext, RecordNameContext, SectionBarContext, SignInLink, SkeletonCards, SkeletonList } from './os/components.jsx';
import { sectionBarFor } from './lib/sectionNav.js';
import { FINANCE_TABS, SECTION_LINKS, findSection } from './lib/pageSections.js';
import { COMPUTER_ONLY, DESTINATIONS, activeTab, menuPage } from './lib/destinations.js';
import { MAX_MOBILE_NAV_ITEMS, MOBILE_NAV_BY_ID, resolveMobileNavIds } from './lib/mobileNav.js';
import {
  entriesToPreference,
  moveEntry,
  readLocalSidebarNav,
  resolveEditableSidebarEntries,
  resolveVisibleSidebarEntries,
  writeLocalSidebarNav,
} from './lib/sidebarNav.js';
import { useMobileKeyboardOpen } from './os/useMobileKeyboard.js';
import {
  NotificationBellButton,
  NotificationCenterPanel,
  NotificationCenterProvider,
} from './os/components/NotificationCenter.jsx';

// Each page loads when first opened, so the first screen starts fast.
import { MAX_PINNED, pinIcon, pinnedFor, togglePin } from './lib/pinned.js';
import { showToast } from './os/toast.js';
import { useResearchSummary } from './os/research.js';
import { useStageMeta } from './os/stageMeta.js';
import { isOpenDeal } from './lib/dealRetention.js';
const DealInbox = lazy(() => import('./pages/DealInbox.jsx'));
const InboxPage = lazy(() => import('./pages/InboxPage.jsx'));
const AreasPage = lazy(() => import('./pages/AreasPage.jsx'));
const DealPage = lazy(() => import('./pages/DealPage.jsx'));
const AssumptionsPage = lazy(() => import('./pages/AssumptionsPage.jsx'));
const OfferPackPage = lazy(() => import('./pages/OfferPackPage.jsx'));
const Investor = lazy(() => import('./os/pages/Investor.jsx'));
const TodayPage = lazy(() => import('./os/pages/TodayPage.jsx'));
const PortfolioPage = lazy(() => import('./os/pages/PortfolioPage.jsx'));
const PropertyPage = lazy(() => import('./os/pages/PropertyPage.jsx'));
const OwnersPage = lazy(() => import('./os/pages/PortfolioPage.jsx').then((m) => ({ default: m.OwnersPage })));
const EntityPage = lazy(() => import('./os/pages/EntityPage.jsx'));
const ContactsPage = lazy(() => import('./os/pages/ContactsPage.jsx'));
const ListsPage = lazy(() => import('./os/pages/ListsPage.jsx'));
const ContactPage = lazy(() => import('./os/pages/ContactPage.jsx'));
const CompanyPage = lazy(() => import('./os/pages/CompanyPage.jsx'));
const ViewingsPage = lazy(() => import('./os/pages/ViewingsPage.jsx'));
const TasksPage = lazy(() => import('./os/pages/TasksPage.jsx'));
const ProjectPage = lazy(() => import('./os/pages/ProjectPage.jsx'));
const FinancePage = lazy(() => import('./os/pages/FinancePage.jsx'));
const DashboardsPage = lazy(() => import('./os/pages/DashboardsPage.jsx'));
const ReportBuilderPage = lazy(() => import('./os/pages/ReportBuilderPage.jsx'));
const CallsInboxPage = lazy(() => import('./os/pages/CallsInboxPage.jsx'));
const HistoryPage = lazy(() => import('./os/pages/HistoryPage.jsx'));
const LogsPage = lazy(() => import('./os/pages/LogsPage.jsx'));
const StatementPage = lazy(() => import('./os/pages/StatementsPage.jsx'));
const SettingsPage = lazy(() => import('./os/pages/SettingsPage.jsx'));
const LenderPackPage = lazy(() => import('./os/pages/LenderPackPage.jsx'));
const LenderFigures = lazy(() => import('./os/pages/LendingPage.jsx'));
const RentsPage = lazy(() => import('./os/pages/RentsPage.jsx'));
const StrategyPage = lazy(() => import('./os/strategy/StrategyPage.jsx'));
const RentalRulesPage = lazy(() => import('./os/pages/RentalRulesPage.jsx'));
const AskPage = lazy(() => import('./os/pages/AssistantPage.jsx'));
const ChatPage = lazy(() => import('./os/pages/ChatPage.jsx'));
const EmailPage = lazy(() => import('./os/pages/EmailPage.jsx'));
const WhatsappPage = lazy(() => import('./os/pages/WhatsappPage.jsx'));
const PublicSignPage = lazy(() => import('./os/pages/PublicSignPage.jsx'));
const PublicSharePage = lazy(() => import('./os/pages/PublicSharePage.jsx'));
const ScanPage = lazy(() => import('./os/pages/ScanPage.jsx'));
const ChatLauncher = lazy(() => import('./os/pages/ChatPage.jsx').then((m) => ({ default: m.ChatLauncher })));
const FeedbackTab = lazy(() => import('./os/Feedback.jsx'));
const OutreachPage = lazy(() => import('./os/pages/OutreachPage.jsx'));
const OutreachLetters = lazy(() => import('./os/pages/OutreachPage.jsx').then((m) => ({ default: m.OutreachLetters })));
const RecipeMarketplace = lazy(() => import('./os/pages/RecipeMarketplace.jsx'));
const TablesPage = lazy(() => import('./os/pages/TablesPage.jsx'));
const DataAutomationPage = lazy(() => import('./os/pages/DataAutomationPage.jsx'));
const RecipesPage = lazy(() => import('./os/pages/RecipesPage.jsx'));

const icon = (d) => (
  <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const RecordDecisions = lazy(() => import('./os/components/CallsInbox.jsx').then(m=>({default:m.PendingApprovalsStrip})));
const NAV = [
  { id: 'growth', label: 'Capital and growth', href: '#/growth', icon: icon(<path d="M2 18l7-7 4 4 9-10M14 5h8v8" />) },
  { id: 'today', label: 'Today', href: '#/', icon: icon(<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />) },
  { id: 'dashboards', label: 'Dashboards', href: '#/dashboards', icon: icon(<><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>) },
  { id: 'reports', label: 'Reports', href: '#/reports', icon: icon(<><path d="M3 3v18h18" /><rect x="7" y="12" width="3" height="6" rx="0.5" /><rect x="12" y="8" width="3" height="10" rx="0.5" /><rect x="17" y="5" width="3" height="13" rx="0.5" /></>) },
  { id: 'calls', label: 'Calls', href: '#/calls', icon: icon(<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />) },
  { id: 'history', label: 'History', href: '#/history', icon: icon(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></>) },
  { id: 'deal-inbox', label: 'Opportunities', href: '#/deal-inbox', icon: icon(<><path d="M3 12h4l2 3h6l2-3h4" /><path d="M5.4 5h13.2a2 2 0 0 1 2 1.7L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6l1.4-5.3A2 2 0 0 1 5.4 5Z" /></>) },
  { id: 'deals', label: 'Deals', href: '#/deals', icon: icon(<path d="M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z" />) },
  { id: 'areas', label: 'Research', href: '#/areas', icon: icon(<><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z" /><circle cx="12" cy="11" r="2.2" /></>) },
  { id: 'rents', label: 'Rents', href: '#/rents', icon: icon(<><path d="M3 10.5 12 3l9 7.5" /><path d="M5 10v10h14V10" /><path d="M9.5 15h5M12 12.5v5" /></>) },
  { id: 'rental-rules', label: 'Rental rules', href: '#/rental-rules', icon: icon(<><path d="M12 4v16M7 20h10M5 7h14" /><path d="M5 7l-2.5 6h5L5 7ZM19 7l-2.5 6h5L19 7Z" /></>) },
  { id: 'viewings', label: 'Calendar', href: '#/viewings', icon: icon(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M8 2v4M16 2v4M3 10h18" /><path d="m9 15 2 2 4-4" /></>) },
  { id: 'projects', label: 'Projects and tasks', href: '#/tasks', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></>) },
  { id: 'tenant-projects', label: 'Tenant projects', href: '#/tenant-projects', icon: icon(<><circle cx="8" cy="8" r="3" /><path d="M2.5 19a5.5 5.5 0 0 1 11 0" /><path d="M15 12h7m-3-3 3 3-3 3" /></>) },
  { id: 'maintenance', label: 'Maintenance projects', href: '#/maintenance', icon: icon(<path d="M14.7 6.3a4 4 0 0 0-5.4 5.2L3.5 17.3a2.1 2.1 0 0 0 3 3l5.8-5.8a4 4 0 0 0 5.2-5.4l-2.7 2.7-2.5-.6-.6-2.5Z" />) },
  { id: 'portfolio', label: 'Properties', href: '#/portfolio', icon: icon(<path d="M5 20V9l7-5 7 5v11zM10 20v-5h4v5" />) },
  { id: 'strategy', label: 'Strategy', href: '#/strategy', icon: icon(<><path d="M5 20V5M5 5h11l-2.5 3.5L16 12H5" /><path d="M12 20h8m-3-3 3 3-3 3" /></>) },
  { id: 'contacts', label: 'Contacts', href: '#/contacts', icon: icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></>) },
  { id: 'lists', label: 'Smart lists', href: '#/lists', icon: icon(<><path d="M4 6h10M4 11h7M4 16h5" /><path d="M20 8h-6l2.4 4.2V18l1.2-1v-4.8L20 8Z" /></>) },
  { id: 'companies', label: 'Companies', href: '#/companies', icon: icon(<><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h2M13 7h2M9 11h2M13 11h2M9 15h2M13 15h2M10 21v-3h4v3" /></>) },
  { id: 'email', label: 'Email', href: '#/email', icon: icon(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>) },
  { id: 'whatsapp', label: 'WhatsApp', href: '#/whatsapp', icon: icon(<path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5Z" />) },
  { id: 'scan', label: 'Scans', href: '#/scan', icon: icon(<><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></>) },
  { id: 'chat', label: 'Chat', href: '#/chat', icon: icon(<><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9.5h8M8 12.5h5" /></>) },
  { id: 'ask', label: 'Search documents', href: '#/ask', icon: icon(<><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.2M12 16.5h0" /></>) },
  { id: 'finance', label: 'Finance', href: '#/finance', icon: icon(<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />) },
  { id: 'finance-transactions', label: 'Transactions', href: '#/finance/transactions', icon: icon(<path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" />) },
  { id: 'finance-reports', label: 'Finance reports', href: '#/finance/reports', icon: icon(<><path d="M6 3h9l4 4v14H6z" /><path d="M9 17v-3M12 17v-6M15 17v-4" /></>) },
  { id: 'finance-borrowing', label: 'Borrowing and insurance', href: '#/finance/borrowing', icon: icon(<><path d="M3 9 12 4l9 5H3ZM5 9v8M10 9v8M14 9v8M19 9v8M3 20h18" /></>) },
  { id: 'finance-suppliers', label: 'Agents and invoices', href: '#/finance/suppliers', icon: icon(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" /><path d="M9 8h6M9 12h6" /></>) },
  { id: 'owners', label: 'Owners', href: '#/owners', icon: icon(<><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M16 7l3 3" /></>) },
  { id: 'recipes', label: 'Recipes', href: '#/recipes', icon: icon(<><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M8.5 6h7M7.5 8l3.5 7.5M16.5 8l-3.5 7.5" /></>) },
  { id: 'one-shots', label: 'One-shots', href: '#/recipes/one-shots', icon: icon(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>) },
  { id: 'tables', label: 'Tables', href: '#/recipes/tables', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9.5h18M3 14.5h18M9 9.5V20" /></>) },
  { id: 'data-automation', label: 'Data automation', href: '#/recipes/data', icon: icon(<><ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" /><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" /></>) },
  { id: 'settings', label: 'Settings', href: '#/settings', icon: icon(<><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></>) },
];

const SECTION_NAV = {
  'buy-box': 'deals', workflows: 'settings', recipes: 'recipes', call: 'one-shots', calls: 'calls', deal: 'deals', deals: 'deals', 'deal-inbox': 'deal-inbox', viewings: 'viewings', owners: 'owners', calendar: 'viewings', areas: 'areas', rents: 'rents', 'rental-rules': 'rental-rules', outreach: 'deals', assumptions: 'deals',
  project: 'projects', projects: 'projects', tasks: 'projects', maintenance: 'maintenance', 'tenant-projects': 'tenant-projects',
  portfolio: 'portfolio', strategy: 'strategy', property: 'portfolio', entity: 'owners',
  lists: 'lists', contacts: 'contacts', contact: 'contacts', companies: 'companies', company: 'companies', engagement:'engagement',
  growth:'growth', 'lender-pack': 'finance-borrowing', finance: 'finance', statement: 'finance-suppliers', dashboards: 'dashboards', reports: 'reports', history: 'history', settings: 'settings', ask: 'ask', chat: 'chat', workshop: 'settings', email: 'email', whatsapp: 'whatsapp', scan: 'scan',
};

// Pages of their own whose addresses start #/recipes, so links saved earlier still open them.
const UNDER_RECIPES = { tables: 'tables', data: 'data-automation', 'one-shots': 'one-shots' };

/** The menu page an address belongs to. */
function activePage(section, id) {
  if (section === 'recipes' && UNDER_RECIPES[id]) return UNDER_RECIPES[id];
  if (section === 'finance') return findSection(FINANCE_TABS, id).tab.nav;
  if (section === 'portfolio' && ['entities', 'people'].includes(id)) return 'owners';
  return SECTION_NAV[section] ?? 'today';
}

// Breadcrumbs: [label, href] pairs, every part a link (F-263). Record pages add the list they belong to.
const GROUP_HOME = {
  Home: '#/', Inbox: '#/email', Portfolio: '#/portfolio', Work: '#/tasks', Finance: '#/finance',
  Deals: '#/deals', Contacts: '#/contacts', Automations: '#/recipes', Data: '#/recipes/tables', Ask: '#/chat', System: '#/settings',
};
const BREADCRUMB_LABELS = {
  '': ['Home', 'Today'],
  today: ['Home', 'Today'],
  history: ['Home', 'History'],
  email: ['Inbox', 'Email'],
  whatsapp: ['Inbox', 'WhatsApp'],
  calls: ['Inbox', 'Calls'],
  scan: ['Inbox', 'Scans'],
  portfolio: ['Portfolio', 'Properties'],
  property: ['Portfolio', 'Properties', 'Property'],
  entity: ['Portfolio', 'Owners', 'Entity'],
  owners: ['Portfolio', 'Owners'],
  deals: ['Deals', 'Pipeline'],
  deal: ['Deals', 'Pipeline', 'Deal'],
  'deal-inbox': ['Deals', 'Opportunities'],
  'buy-box': ['Deals', 'Buy box'],
  assumptions: ['Deals', 'Assumptions'],
  outreach: ['Deals', 'Outreach'],
  areas: ['Deals', 'Area finder'],
  rents: ['Deals', 'Rents'],
  'rental-rules': ['Portfolio', 'Rental rules'],
  strategy: ['Portfolio', 'Strategy'],
  tasks: ['Work', 'Projects & tasks'],
  maintenance: ['Work', 'Maintenance projects'],
  'tenant-projects': ['Work', 'Tenant projects'],
  project: ['Work', 'Projects & tasks', 'Project'],
  viewings: ['Inbox', 'Calendar'],
  calendar: ['Inbox', 'Calendar'],
  recipes: ['Automations', 'Recipes'],
  tables: ['Data', 'Tables'],
  data: ['Data', 'Data automation'],
  engagement: ['Automations', 'Engagement'],
  'one-shots': ['Automations', 'One-shots'],
  call: ['Automations', 'One-shots'],
  finance: ['Finance', 'Overview'],
  statement: ['Finance', 'Agents and invoices', 'Statement'],
  growth: ['Finance', 'Capital and growth'],
  'lender-pack': ['Finance', 'Borrowing', 'Lender pack'],
  dashboards: ['Home', 'Dashboards'],
  reports: ['Home', 'Reports'],
  contacts: ['Contacts', 'People'],
  contact: ['Contacts', 'People', 'Contact'],
  lists: ['Contacts', 'Smart lists'],
  companies: ['Contacts', 'Companies'],
  company: ['Contacts', 'Companies', 'Company'],
  chat: ['Ask', 'Chat'],
  ask: ['Ask', 'Search documents'],
  settings: ['System', 'Settings'],
};
const CRUMB_HREF = {
  Today: '#/', Dashboards: '#/dashboards', 'Reports': '#/reports', Calls: '#/calls', History: '#/history',
  Pipeline: '#/deals', Opportunities: '#/deal-inbox', Calendar: '#/viewings', 'Buy box': '#/buy-box', 'Area finder': '#/areas',
  Rents: '#/rents', 'Rental rules': '#/rental-rules', Strategy: '#/strategy', Outreach: '#/outreach', Assumptions: '#/buy-box', 'Projects & tasks': '#/tasks', 'Maintenance projects': '#/maintenance', 'Tenant projects': '#/tenant-projects', 'Smart lists': '#/lists',
  'Properties': '#/portfolio', Recipes: '#/recipes', 'One-shots': '#/recipes/one-shots', Tables: '#/recipes/tables', 'Data automation': '#/recipes/data', Engagement: '#/engagement', Overview: '#/finance',
  'Capital and growth': '#/growth', 'Agents and invoices': '#/finance/suppliers', Borrowing: '#/finance/borrowing', Owners: '#/owners', People: '#/contacts', Companies: '#/companies', Email: '#/email', Chat: '#/chat',
  'Search documents': '#/ask', Settings: '#/settings',
};
/** @returns {Array<[string, string]>} breadcrumb labels with links for a route */
function breadcrumbs(section, id) {
  if (section === 'finance') {
    const { tab } = findSection(FINANCE_TABS, id);
    return [['Finance', '#/finance'], [tab.label, tab.id === 'overview' ? '#/finance' : `#/finance/${tab.id}`]];
  }
  const owners = section === 'portfolio' && ['entities', 'people'].includes(id);
  if (!section) return [['Today', '#/']];
  const labels = BREADCRUMB_LABELS[owners ? 'owners' : section === 'recipes' && UNDER_RECIPES[id] ? id : section || ''] || ['Home', section || 'Today'];
  return labels.map((label, i) => {
    if (i === 0) return [label, GROUP_HOME[label] || '#/'];
    // The last part of a record page links to the record itself.
    if (i === labels.length - 1 && labels.length === 3) return [label, `#/${section}/${id || ''}`];
    return [label, CRUMB_HREF[label] || `#/${section}`];
  });
}

class PageErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  // A page that stays mounted between addresses gets another try at the next address.
  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  componentDidCatch(error, info) {
    console.error('Page render error:', error, info);
    logEvent(`Page error: ${error?.message || error}`, { level: 'error', details: { stack: error?.stack, component: info?.componentStack } });
  }
  render() {
    if (this.state.error) {
      return (
        <div role="alert" className="mx-auto my-4 max-w-xl rounded-xl border border-rose-200 bg-surface p-4 shadow-card">
          <Heading as="h2">This page ran into an error</Heading>
          <p className="mt-1 break-words text-xs text-muted">{this.state.error?.message || String(this.state.error)}</p>
          <div className="mt-3 flex gap-2">
            <Button variant="primary" onClick={() => window.location.reload()}>Reload page</Button>
            <Button onClick={() => { this.setState({ error: null }); navigate('/'); }}>Go to Today</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/** An address that moved. */
function Redirect({ to }) {
  useEffect(() => { window.location.replace(`#${to}`); }, [to]);
  return <PageLoading />;
}

function PageLoading() {
  return (
    <div role="status" className="space-y-4" aria-busy="true" aria-label="Loading">
      <div className="h-7 w-48 animate-pulse rounded-lg bg-surface/80" />
      <SkeletonCards count={3} />
      <SkeletonList rows={4} />
    </div>
  );
}

/** The logo: a honeycomb building with a door, shaded in three greys on black, whatever the colour scheme. */
function NectarMark({ className }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#000" />
      <g transform="translate(3.2 3.2) scale(.9)">
        <path d="M32 31.98L54.5 18.99L54.5 44.99L32 57.98z" fill="#6A6A71" stroke="#6A6A71" strokeWidth=".2" />
        <path d="M9.5 18.99L32 31.98L32 57.98L25.7 54.34L25.7 38.22L15.8 32.51L15.8 48.63L9.5 44.99z" fill="#C9C9CE" stroke="#C9C9CE" strokeWidth=".2" />
        <path d="M32 6L54.5 18.99L32 31.98L9.5 18.99z" fill="#fff" stroke="#fff" strokeWidth=".2" />
      </g>
    </svg>
  );
}

function Logo({ small }) {
  return (
    <a href="#/" className="flex items-center gap-2">
      <NectarMark className={small ? 'h-7 w-7' : 'h-9 w-9'} />
      <span className={cx('font-display font-semibold tracking-tight text-menu-ink', small ? 'text-base' : 'text-xl')}>NectarOS</span>
    </a>
  );
}

function StatusCard() {
  const session = useSession();
  const { server } = useStore();
  const version = useVersion();
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1 text-xs text-muted">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={cx('h-2 w-2 shrink-0 rounded-full', session.status === 'ready' ? 'bg-emerald-500' : 'bg-muted')} aria-hidden="true" />
        {server.status === 'error' && session.status === 'ready' ? `Deals not synced: ${server.error}` : session.status === 'ready' ? 'Connected' : 'Not connected'}
      </span>
      {version && <a href="https://github.com/jmaquarrie/landlord-evaluator" target="_blank" rel="noreferrer" className="tabular-nums hover:text-ink hover:underline">v{version}</a>}
    </div>
  );
}

/** Whose figures the app shows: everyone, one owner or one property. `top` is the house icon in the phone's top bar (F-368). */
function SidebarWorkspaceCard({ onNavigate, top }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (e) => {
      if (!boxRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const activeKey_ = () => (session.property ? 'property' : session.entity ? 'entity' : 'household');
  const label = session.property
    ? session.property.name
    : session.entity
      ? session.entity.name
      : 'Household';
  if (top && activeKey_() === 'household') return null; // everything is what it shows unless you narrowed it
  const hasEntities = session.status === 'ready' && session.entities.length > 0;
  const activeKey = session.property
    ? `p:${session.property.id}`
    : session.entity
      ? `e:${session.entity.id}`
      : 'household';

  const selectScope = (key) => {
    if (key.startsWith('p:')) session.setPropertyId(key.slice(2));
    else session.setEntityId(key === 'household' ? key : key.slice(2));
    setOpen(false);
    onNavigate?.();
  };

  return (
    <div ref={boxRef} data-tour={top ? 'workspace-mobile' : 'workspace'} className={"relative"}>
      {top ? (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} title={label}
          aria-label={`Showing ${label}. Change household, owner or property`}
          className={cx('relative flex h-9 w-9 items-center justify-center rounded-lg text-menu-ink/80 hover:bg-menu-soft', open && 'bg-menu-soft')}>
          {icon(<><path d="m3 11 9-7 9 7" /><path d="M5 10v10h14V10" /></>)}
          {activeKey !== 'household' && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-brand-bright" aria-hidden="true" />}
        </button>
      ) : <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Switch workspace or entity scope"
        className="flex w-full items-center gap-2 rounded-lg border border-menu-ink/15 bg-transparent px-2.5 py-1.5 text-left text-sm font-medium text-menu-ink transition hover:bg-menu-soft"
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-menu-ink/70" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3 21h18" />
          <path d="M5 21V7l8-4v18" />
          <path d="M19 21V11l-6-4" />
          <path d="M9 9v.01M9 12v.01M9 15v.01M9 18v.01" />
        </svg>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 shrink-0 text-menu-ink/70" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m5 6 3-3 3 3M5 10l3 3 3-3" />
        </svg>
      </button>}

      {open && (
        <div
          role="menu"
          aria-label="Workspace scope"
          className={cx('z-50 overflow-y-auto panel-pop p-1 text-ink',
            top ? 'fixed inset-x-3 top-[calc(3.5rem+env(safe-area-inset-top))] max-h-[70dvh] text-sm sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-64' : 'absolute bottom-full left-1 right-1 mb-1 max-h-72 text-xs')}
        >
          {hasEntities ? (
            <>
              <button
                type="button"
                role="menuitemradio"
                aria-checked={activeKey === 'household'}
                onClick={() => selectScope('household')}
                className={cx(
                  'flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition',
                  activeKey === 'household' ? 'bg-paper font-semibold text-ink' : 'text-ink/80 hover:bg-paper hover:text-ink',
                )}
              >
                <span className="truncate">Household (All)</span>
                {activeKey === 'household' && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
              </button>
              <div className="mt-1 px-2 py-0.5 text-xs font-medium text-muted">
                Owning entities
              </div>
              {session.entities.map((e) => {
                const key = `e:${e.id}`;
                const selected = activeKey === key;
                return (
                  <button
                    key={e.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    onClick={() => selectScope(key)}
                    className={cx(
                      'flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition',
                      selected ? 'bg-paper font-semibold text-ink' : 'text-ink/80 hover:bg-paper hover:text-ink',
                    )}
                  >
                    <span className="truncate">{e.name}</span>
                    {selected && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
                  </button>
                );
              })}
              {session.properties.length > 0 && (
                <>
                  <div className="mt-1 px-2 py-0.5 text-xs font-medium text-muted">
                    Properties
                  </div>
                  {session.properties.map((p) => {
                    const key = `p:${p.id}`;
                    const selected = activeKey === key;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        onClick={() => selectScope(key)}
                        className={cx(
                          'flex w-full items-center justify-between gap-1.5 rounded-lg px-2 py-1.5 text-left transition',
                          selected ? 'bg-paper font-semibold text-ink' : 'text-ink/80 hover:bg-paper hover:text-ink',
                        )}
                      >
                        <span className="min-w-0 truncate">{p.name}</span>
                        {selected && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-brand" />}
                      </button>
                    );
                  })}
                </>
              )}
            </>
          ) : (
            <div className="px-2 py-1.5 text-muted">
              <div className="font-semibold text-ink">Household</div>
              <div className="mt-0.5 text-2xs text-muted">
                {session.status === 'ready' ? 'Add entities in Portfolio to filter by scope.' : 'Connect a server to switch entities.'}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function EditMenuModal({ onClose, byId, currentPref, onSaved }) {
  const session = useSession();
  const [entries, setEntries] = useState(() => resolveEditableSidebarEntries(DESTINATIONS, byId, currentPref, session.canOpen));
  const [expanded, setExpanded] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const toggleGroupExpand = (key) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleEntryHidden = (idx) => {
    setEntries((prev) => prev.map((e, i) => (i === idx ? { ...e, hidden: !e.hidden } : e)));
  };

  const moveTop = (idx, delta) => {
    setEntries((prev) => moveEntry(prev, idx, delta));
  };

  const toggleChildHidden = (groupIdx, childId) => {
    setEntries((prev) => prev.map((e, i) => (
      i !== groupIdx ? e : { ...e, items: e.items.map((it) => (it.id === childId ? { ...it, hidden: !it.hidden } : it)) }
    )));
  };

  const moveChild = (groupIdx, childIdx, delta) => {
    setEntries((prev) => prev.map((e, i) => (
      i !== groupIdx ? e : { ...e, items: moveEntry(e.items, childIdx, delta) }
    )));
  };

  const persist = async (nextPref) => {
    setSaving(true);
    setError(null);
    try {
      writeLocalSidebarNav(nextPref);
      if (session.status === 'ready' && (session.me?.user || session.isOwner)) {
        await session.updatePreferences({ sidebarNav: nextPref });
      }
      onSaved(nextPref);
      window.dispatchEvent(new Event('nectar:sidebar-nav'));
      onClose();
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => persist(null);
  const handleStreamlined = () => {
    const STREAMLINE_HIDE = new Set(['areas', 'rental-rules', 'finance-reports']);
    const next = entries.map((e) => ({
      ...e,
      hidden: STREAMLINE_HIDE.has(e.id || e.key),
      ...(e.kind === 'group' ? {
        items: e.items.map((it) => ({ ...it, hidden: STREAMLINE_HIDE.has(it.id) })),
      } : {}),
    }));
    setEntries(next);
  };
  const handleSave = () => persist(entriesToPreference(entries));

  return (
    <FormModal title="Edit menu" onClose={onClose} save={handleSave} busy={saving} error={error}
      left={<ActionsMenu label="Layouts" items={[
        { label: 'Shorter menu', onClick: handleStreamlined },
        { label: 'Reset to default', onClick: handleReset },
      ]} />}>
        <ul className="divide-y divide-line">
          {entries.map((entry, idx) => {
            const isGroup = entry.kind === 'group';
            const isOpen = expanded.has(entry.key);
            return (
              <li key={entry.key} className="py-1.5">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1"><Toggle label={entry.label} checked={!entry.hidden} onChange={() => toggleEntryHidden(idx)} /></div>
                  {isGroup && (
                    <TextButton onClick={() => toggleGroupExpand(entry.key)} aria-expanded={isOpen}>
                      {isOpen ? 'Hide items' : `${entry.items.length} items`}
                    </TextButton>
                  )}
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton icon="up" label={`Move ${entry.label} up`} disabled={idx === 0} onClick={() => moveTop(idx, -1)} />
                    <IconButton icon="down" label={`Move ${entry.label} down`} disabled={idx === entries.length - 1} onClick={() => moveTop(idx, 1)} />
                  </div>
                </div>
                {isGroup && isOpen && (
                  <ul className="mt-1 space-y-1 pl-6">
                    {entry.items.map((child, cIdx) => (
                      <li key={child.id} className="flex items-center gap-2">
                        <div className="min-w-0 flex-1"><Toggle label={child.label} checked={!child.hidden} onChange={() => toggleChildHidden(idx, child.id)} /></div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <IconButton icon="up" label={`Move ${child.label} up`} disabled={cIdx === 0} onClick={() => moveChild(idx, cIdx, -1)} />
                          <IconButton icon="down" label={`Move ${child.label} down`} disabled={cIdx === entry.items.length - 1} onClick={() => moveChild(idx, cIdx, 1)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
    </FormModal>
  );
}

/** One icon in the row at the foot of the sidebar. The name shows on hover and to screen readers. */
function SidebarIcon({ label, href, on, onClick, children }) {
  const Tag = href ? 'a' : 'button';
  return (
    <Tooltip content={label} side="top" className="flex-1">
      <Tag href={href} type={href ? undefined : 'button'} aria-label={label} aria-current={on ? 'page' : undefined} onClick={onClick}
        className={cx('flex h-8 w-full items-center justify-center rounded-lg transition', on ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/70 hover:bg-menu-soft hover:text-menu-ink')}>
        {children}
      </Tag>
    </Tooltip>
  );
}

/** Swaps light and dark, and saves it to your account like Settings › Appearance does. */
function DarkModeIcon() {
  const session = useSession();
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const sync = () => setDark(isDark());
    sync();
    window.addEventListener('nectar:appearance', sync);
    return () => window.removeEventListener('nectar:appearance', sync);
  }, []);
  const swap = () => {
    const appearance = applyAppearance({ ...savedAppearance(), mode: dark ? 'light' : 'dark' });
    // If it can't be saved to the account, it still applies on this device.
    if (session.status === 'ready') session.updatePreferences({ appearance }).catch(() => {});
  };
  return (
    <SidebarIcon label={dark ? 'Light mode' : 'Dark mode'} onClick={swap}>
      <Glyph name={dark ? 'sun' : 'moon'} className="h-4 w-4" />
    </SidebarIcon>
  );
}

/** The side menu while you are in Settings: its pages, with Back to Today at the top. */
function SettingsMenu({ section }) {
  const session = useSession();
  const active = settingsSection(section, session.status !== 'ready' || session.isAdmin);
  const row = 'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition';
  const current = useRef(null);
  const groups = settingsGroups(session.status !== 'ready' || session.isAdmin);
  const mine = groups.find((g) => g.items.some((s) => s.id === active))?.label;
  const [open, setOpen] = useState(null); // a heading opened to look inside; the one you are in is always open
  const search = useSettingsSearch({ dark: true });
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <nav aria-label="Settings" className="flex min-h-0 flex-1 flex-col pt-1">
      <a href="#/" className={cx(row, 'mb-2 text-menu-ink/80 hover:bg-menu-soft hover:text-menu-ink')}><Glyph name="left" />Back</a>
      <div className="mb-2.5 px-0.5">{search.box}</div>
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
      {search.results ? <SettingsResults dark results={search.results} query={search.query} active={active} /> : groups.map((g) => (
        <div key={g.label} role="group" aria-label={g.label} className="mb-1 flex flex-col gap-0.5">
          <button type="button" aria-expanded={g.label === mine || g.label === open} disabled={g.label === mine} onClick={() => setOpen(open === g.label ? null : g.label)}
            className={cx(row, 'text-left text-menu-ink enabled:hover:bg-menu-soft')}>
            <span className="min-w-0 flex-1 truncate">{g.label}</span>{g.label !== mine && <Glyph name={open === g.label ? 'down' : 'right'} className="!h-3 !w-3 text-menu-ink/70" />}
          </button>
          {(g.label === mine || g.label === open) && g.items.map((s) => (
            <a key={s.id} ref={active === s.id ? current : undefined} href={`#/settings/${s.id}`} aria-current={active === s.id ? 'page' : undefined}
              className={cx(row, 'ml-2.5', active === s.id ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/80 hover:bg-menu-soft hover:text-menu-ink', 'scroll-my-2')}>
              <span className="min-w-0 flex-1 truncate">{s.label}</span>
            </a>
          ))}
        </div>
      ))}
      </div>
    </nav>
  );
}

/** Pages and records you keep in the menu, by name. */
function PinnedPages({ row, onOpen, heading = 'Pinned' }) {
  const session = useSession();
  const route = useRoute();
  const pinned = pinnedFor(session.preferences?.pinned, (path) => { const [a, b] = path.slice(1).split('/'); return session.canOpen(activePage(a, b)); });
  if (!pinned.length) return null;
  const here = `/${route.filter(Boolean).slice(0, 2).join('/')}`;
  return (
    <div role="group" aria-label={heading} className="flex flex-col gap-0.5">
      <div className="px-2 pb-1 pt-3 text-xs font-medium text-menu-ink/70">{heading}</div>
      {pinned.map((p) => (
        <a key={p.path} href={`#${p.path}`} onClick={onOpen} aria-current={p.path === here ? 'page' : undefined} className={row(p.path === here)}>
          <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] bg-sky-50 text-sky-700"><Glyph name={pinIcon(p.path)} className="!h-3 !w-3" /></span>
          <span className="min-w-0 flex-1 truncate">{p.label}</span>
        </a>
      ))}
    </div>
  );
}

/** Records you open every day have a coloured tile; every other page has its line picture. */
const MenuPicture = ({ nav }) => (hasTile(nav.id) ? <RecordTile kind={nav.id} /> : <span className="shrink-0 text-menu-ink/70">{nav.icon}</span>);

function Sidebar({ unused, active: here, settings, onNavigate, onOpenSearch, onOpenHelp, collapsed = false, onToggleCollapse }) {
  const active = menuPage(here);
  const session = useSession();
  const [menu,setMenu]=useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [localNav, setLocalNav] = useState(() => readLocalSidebarNav());
  // Closes with the page change, not after it, or it would also close one opened in between.
  const [menuFor, setMenuFor] = useState(active);
  if (menuFor !== active) { setMenuFor(active); setMenu(null); }
  useEffect(() => {
    const sync = () => setLocalNav(readLocalSidebarNav());
    const edit = () => setEditOpen(true); // from Settings › Appearance
    window.addEventListener('nectar:sidebar-nav', sync);
    window.addEventListener('nectar:edit-menu', edit);
    return () => { window.removeEventListener('nectar:sidebar-nav', sync); window.removeEventListener('nectar:edit-menu', edit); };
  }, []);
  const summary=useResearchSummary(session.isOwner && session.can('deals'));
  const count=summary.data?.newCount || 0;
  const { deals } = useStore();
  const stageMeta = useStageMeta();
  const openDeals = deals.filter((d) => isOpenDeal(d, stageMeta)).length;
  const chip = (n, title) => !collapsed && n > 0 && <span className="ml-auto shrink-0 text-xs font-normal tabular-nums text-menu-ink/70" title={title}>{n}</span>;
  const badge = chip(count, 'New opportunities to review');
  const waiting = useInboxCounts(here);
  const badges = { 'deal-inbox': badge, deals: chip(openDeals, 'Open deals past Lead'), email: chip(waiting.email, 'Emails to do'), calls: chip(waiting.calls, 'Unread calls') };
  const leave = () => { setMenu(null); onNavigate?.(); };
  const row = (on) => cx('relative flex items-center rounded-lg text-sm font-medium transition',
    collapsed ? 'justify-center p-2' : 'gap-2.5 px-2 py-1.5',
    on ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/80 hover:bg-menu-soft/70 hover:text-menu-ink');
  const item = (n) => (
    <a key={n.id} href={n.href} title={n.label} aria-label={n.label} onClick={leave} aria-current={active === n.id ? 'page' : undefined} className={row(active === n.id)}>
      <MenuPicture nav={n} />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{n.label}</span>}
      {badges[n.id]}
    </a>
  );
  const byId = Object.fromEntries(NAV.map((n) => [n.id, n]));
  const sidebarPref = session.preferences?.sidebarNav ?? localNav;
  const entries = resolveVisibleSidebarEntries(DESTINATIONS, byId, sidebarPref, session.canOpen);
  return (
    <div className={cx('flex h-full flex-col gap-2 border-r border-line bg-menu py-2.5', collapsed ? 'px-1.5' : 'px-2.5')}>
      <div className={cx('flex items-center gap-0.5', collapsed ? 'flex-col justify-center' : 'pl-1.5')}>
        {!collapsed && <Logo small />}
        {!collapsed && <span className="flex-1" />}
        {onToggleCollapse && (
          <span className={cx('flex shrink-0', collapsed ? 'w-full' : 'w-8')}>
            <SidebarIcon label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={onToggleCollapse}>
              <Glyph name={collapsed ? 'right' : 'left'} className="h-4 w-4" />
            </SidebarIcon>
          </span>
        )}
        {!collapsed && <QuickCreateMenu />}
      </div>
      {!collapsed && <div data-tour="search"><SearchTrigger onOpen={onOpenSearch} /></div>}
      {here === 'settings' && !collapsed ? <SettingsMenu section={settings} /> : <nav aria-label="Main" className="no-scrollbar flex flex-1 flex-col gap-0.5 overflow-y-auto py-1">
        {entries.map((entry, index) => {
          if (entry.kind === 'item') return item(byId[entry.id]);
          const [first, still] = inUse(entry.items.map((it) => byId[it.id]).filter(Boolean), unused, active);
          const links = [...first, ...still];
          if (!links.length) return null;
          const expanded = menu?.label === entry.groupLabel;
          const show = (el) => setMenu({ label: entry.groupLabel, top: Math.max(6, Math.min(el.getBoundingClientRect().top, window.innerHeight - 200)) });
          const firstOther = entry.secondary && !entries[index - 1]?.secondary;
          const on = links.some((l) => l.id === active);
          return (
            <Fragment key={entry.key}>
            {firstOther && !collapsed && <PinnedPages row={row} active={here} onOpen={leave} />}
            {firstOther && !collapsed && <div className="px-2 pb-1 pt-3 text-xs font-medium text-menu-ink/70">More</div>}
            <div
              className="group"
              data-menu-group={entry.groupLabel}
              onMouseLeave={() => setMenu(null)}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setMenu(null); }}
              onKeyDown={(e) => { if (e.key === 'Escape') { setMenu(null); e.currentTarget.firstElementChild.focus(); } }}
            >
              <div
                onMouseEnter={(e) => { if (links.length > 1 && window.matchMedia('(hover: hover)').matches) show(e.currentTarget); }}
                className={cx('flex w-full items-center rounded-lg text-sm font-medium transition',
                  on ? 'bg-menu-soft text-menu-ink' : cx('text-menu-ink/80 hover:bg-menu-soft/70 hover:text-menu-ink', expanded && 'bg-menu-soft/70'))}
              >
                {/* The parent opens its first page (F-260); the arrow shows the rest of the group, if there is any. */}
                <a
                  href={links[0].href}
                  title={entry.groupLabel}
                  aria-label={entry.groupLabel}
                  aria-haspopup={links.length > 1 || undefined}
                  onClick={() => { setMenu(null); onNavigate?.(); }}
                  aria-current={on ? 'true' : undefined}
                  className={cx('flex min-w-0 flex-1 items-center', collapsed ? 'justify-center p-2' : 'gap-2.5 py-1.5 pl-2 pr-1')}
                >
                  <MenuPicture nav={links[0]} />
                  {!collapsed && <span className="truncate">{entry.groupLabel}</span>}
                  {entry.groupLabel === 'Deals' && badge}
                  {entry.groupLabel === 'Inbox' && chip(links.reduce((t, l) => t + (waiting[l.id] || 0), 0), 'Emails to do and unread calls')}
                </a>
                {!collapsed && links.length > 1 && <button
                  type="button"
                  aria-expanded={expanded}
                  aria-label={`Show ${entry.groupLabel} pages`}
                  onClick={(e) => { if (expanded) setMenu(null); else show(e.currentTarget.parentElement); }}
                  className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-menu-ink/70 hover:text-menu-ink focus-visible:opacity-100 group-hover:opacity-100', !expanded && 'opacity-0')}
                >
                  <Glyph name="right" className={cx('transition', expanded && 'max-lg:rotate-90')} />
                </button>}
              </div>
              {expanded && (
                <div
                  style={{ '--menu-y': `${menu.top}px` }}
                  className={cx('pl-3 lg:fixed lg:top-[var(--menu-y)] lg:z-50 lg:w-56 lg:rounded-xl lg:border lg:border-line lg:bg-elevated lg:p-1.5 lg:shadow-float', collapsed ? 'lg:left-[60px]' : 'lg:left-[222px]')}
                >
                  {first.map(item)}
                  {still.length > 0 && <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted">More, empty so far</div>}
                  {still.map(item)}
                </div>
              )}
            </div>
            </Fragment>
          );
        })}
        {!collapsed && !entries.some((e) => e.secondary) && <PinnedPages row={row} active={here} onOpen={leave} />}
      </nav>}
      <div className="mt-auto flex flex-col gap-1 pt-2">
        {!collapsed && session.status !== 'ready' && <StatusCard />}
        {!collapsed && <SidebarWorkspaceCard onNavigate={onNavigate} />}
        <div className={cx('flex items-center gap-0.5 pt-1', collapsed && 'flex-col')}>
          <AccountMenu up />
          {!collapsed && session.isAdmin && <SidebarIcon label="History" href={byId.history.href} on={active === 'history'} onClick={leave}>{byId.history.icon}</SidebarIcon>}
          {!collapsed && <span data-tour="help" className="flex flex-1"><SidebarIcon label="Help and feedback" onClick={onOpenHelp}><Glyph name="help" className="h-4 w-4" /></SidebarIcon></span>}
          <DarkModeIcon />
          {!collapsed && <SidebarIcon label="Edit menu" onClick={() => { setMenu(null); setEditOpen(true); }}>
            {icon(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" /></>)}
          </SidebarIcon>}
          <SidebarIcon label="Settings" href={byId.settings.href} on={active === 'settings'} onClick={leave}>{byId.settings.icon}</SidebarIcon>
        </div>
      </div>
      {editOpen && <EditMenuModal
        onClose={() => setEditOpen(false)}
        byId={byId}
        currentPref={sidebarPref}
        onSaved={(nextPref) => setLocalNav(nextPref)}
      />}
    </div>
  );
}

/** Search records, emails and documents from anywhere (top bar on desktop, search button on phones). */
function QuickView({item,close,go}) {
  const [kind,id]=item.path.slice(1).split('/');
  const {deals}=useStore();
  const source={property:'properties',contact:'contacts',company:'companies',project:'projects',email:'email'};
  const result=useLoad(()=>kind==='deal'?Promise.resolve(deals.find(d=>d.id===id)):api.get('/api/'+source[kind]+'/'+id),item.path);
  const r=result.data?.email&&kind==='email'?result.data.email:result.data;
  useEffect(()=>{
    const dismiss=e=>{if(e.key==='Escape')close();};
    window.addEventListener('keydown',dismiss);
    return ()=>window.removeEventListener('keydown',dismiss);
  },[close]);
  return <div className="anim-fade fixed inset-0 z-[100] flex justify-end bg-scrim/35 backdrop-blur-[1px] no-print" onClick={close}>
    <aside role="dialog" aria-label="Quick view" className="anim-drawer-right flex h-[100dvh] w-full max-w-md flex-col border-l border-line bg-elevated shadow-float outline-none" onClick={e=>e.stopPropagation()}>
      <header className="flex items-center justify-between gap-2 border-b border-line px-4 py-3 pt-safe">
        <div className="min-w-0">
          <p className="text-xs font-medium capitalize leading-snug text-muted">{kind}</p>
          <Heading as="h2" size="title" className="truncate">{item.title}</Heading>
        </div>
        <IconButton label="Close" autoFocus onClick={close} />
      </header>
      <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-4">
        {result.loading ? <p className="text-sm text-muted">Loading…</p> : result.error ? <p className="text-sm text-rose-700">Could not load this record.</p> : r && Object.entries(r).filter(([k,v])=>v&&typeof v!=='object'&&['address','postcode','stage','company','phone','email','status','strategy','from_address','body_text','notes','acquired_on','purchase_price','askingPrice','rent'].includes(k)).map(([k,v])=>
          <div className="border-t border-line pt-2 first:border-t-0 first:pt-0" key={k}>
            <div className="text-xs font-medium leading-snug text-muted">{k.replaceAll('_',' ')}</div>
            <div className="mt-0.5 break-words text-sm leading-snug text-ink">{String(v)}</div>
          </div>)}
      </div>
      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line bg-paper/50 px-4 py-2.5 pb-safe sm:py-2.5">
        <Button onClick={close}>Close</Button>
        <Button variant="primary" onClick={()=>go(item.path)}>Open record</Button>
      </footer>
    </aside>
  </div>;
}

// `nav` is the menu page each kind is on, so a kind you can't open isn't offered.
const SEARCH_TYPES = [
  { id: 'properties', nav: 'portfolio', label: 'Properties', singular: 'Property' },
  { id: 'deals', nav: 'deals', label: 'Deals', singular: 'Deal' },
  { id: 'projects', nav: 'projects', label: 'Projects', singular: 'Project' },
  { id: 'tasks', nav: 'projects', label: 'Tasks', singular: 'Task' },
  { id: 'contacts', nav: 'contacts', label: 'Contacts', singular: 'Contact' },
  { id: 'companies', nav: 'companies', label: 'Companies', singular: 'Company' },
  { id: 'emails', nav: 'email', label: 'Emails', singular: 'Email' },
  { id: 'documents', nav: 'ask', label: 'Documents', singular: 'Document' },
];

const ALL_SEARCH_TYPES = SEARCH_TYPES.map((t) => t.id);

/** `initial` is a search to carry on with, every filter as it was. `onSelect` gets the result and the search that found it. */
function AdvancedSearchModal({ initialQuery = '', initial = null, onClose, onSelect }) {
  const session = useSession();
  const { deals } = useStore();
  const [query, setQuery] = useState(initial?.query ?? initialQuery);
  const [types, setTypes] = useState(initial?.types || ALL_SEARCH_TYPES);
  const [dateFrom, setDateFrom] = useState(initial?.dateFrom || '');
  const [dateTo, setDateTo] = useState(initial?.dateTo || '');
  const [statusFilter, setStatusFilter] = useState(initial?.statusFilter || '');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  const offered = SEARCH_TYPES.filter((t) => session.canOpen(t.nav));
  const toggleType = (id) => {
    setTypes((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  useEffect(() => {
    const selected = new Set(types.filter((id) => offered.some((t) => t.id === id)));
    if (!selected.size) {
      setResults([]);
      setLoading(false);
      return undefined;
    }
    let live = true;
    setLoading(true);
    const timer = setTimeout(async () => {
      const term = query.trim();
      const lowerTerm = term.toLowerCase();
      const statusTerm = statusFilter.trim().toLowerCase();
      const ready = session.status === 'ready';
      const entityQuery = session.entity ? { entity_id: session.entity.id } : {};

      const matchesDate = (dateVal) => {
        const d = String(dateVal || '').slice(0, 10);
        if (dateFrom && (!d || d < dateFrom)) return false;
        if (dateTo && (!d || d > dateTo)) return false;
        return true;
      };
      const matchesStatus = (...vals) => {
        if (!statusTerm) return true;
        return vals.some((v) => String(v || '').toLowerCase().includes(statusTerm));
      };

      const tasks = [];
      if (ready && selected.has('properties')) {
        tasks.push(
          api.get('/api/properties', { ...(term ? { q: term } : {}), ...entityQuery, limit: 100 })
            .then((rows) => (rows || []).map((p) => ({
              id: `property:${p.id}`,
              type: 'Property',
              title: p.name,
              sub: [p.address, p.postcode].filter(Boolean).join(' · '),
              status: p.status,
              date: (p.acquired_on || p.created_at || '').slice(0, 10),
              path: `/property/${p.id}`,
            })))
            .catch(() => []),
        );
      }
      if (selected.has('deals')) {
        const matchedDeals = (deals || [])
          .filter((d) => !lowerTerm || [d.address, d.postcode, d.notes, d.agent, d.stage].some((x) => String(x || '').toLowerCase().includes(lowerTerm)))
          .map((d) => ({
            id: `deal:${d.id}`,
            type: 'Deal',
            title: d.address || 'Untitled deal',
            sub: [d.postcode, d.agent].filter(Boolean).join(' · '),
            status: d.stage,
            date: (d.createdAt || '').slice(0, 10),
            path: `/deal/${d.id}`,
          }));
        tasks.push(Promise.resolve(matchedDeals));
      }
      if (ready && selected.has('projects')) {
        tasks.push(
          api.get('/api/projects', { ...(term ? { q: term } : {}), ...entityQuery, limit: 100 })
            .then((rows) => (rows || []).map((p) => ({
              id: `project:${p.id}`,
              type: 'Project',
              title: p.name,
              sub: p.stage ? `Stage: ${p.stage}` : '',
              status: p.stage,
              date: (p.created_at || '').slice(0, 10),
              path: `/project/${p.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('tasks')) {
        tasks.push(
          api.get('/api/tasks', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((t) => ({
              id: `task:${t.id}`,
              type: 'Task',
              title: t.name,
              sub: t.due_on ? `Due ${t.due_on}` : '',
              status: t.done_at ? 'done' : (t.stage || 'open'),
              date: (t.due_on || t.created_at || '').slice(0, 10),
              path: `/project/${t.project_id}?task=${encodeURIComponent(t.id)}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('contacts')) {
        tasks.push(
          api.get('/api/contacts', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((c) => ({
              id: `contact:${c.id}`,
              type: 'Contact',
              title: c.name,
              sub: [c.kind, c.company, c.email].filter(Boolean).join(' · '),
              status: c.kind,
              date: (c.created_at || '').slice(0, 10),
              path: `/contact/${c.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('companies')) {
        tasks.push(
          api.get('/api/companies', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((c) => ({
              id: `company:${c.id}`,
              type: 'Company',
              title: c.name,
              sub: [c.kind, c.email, c.phone].filter(Boolean).join(' · '),
              status: c.kind,
              date: (c.created_at || '').slice(0, 10),
              path: `/company/${c.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('emails')) {
        tasks.push(
          api.get('/api/email', { ...(term ? { q: term } : {}), limit: 100 })
            .then((rows) => (rows || []).map((e) => ({
              id: `email:${e.id}`,
              type: 'Email',
              title: e.subject || '(no subject)',
              sub: [e.from_address, e.type].filter(Boolean).join(' · '),
              status: e.status,
              date: (e.received_at || '').slice(0, 10),
              path: `/email/${e.id}`,
            })))
            .catch(() => []),
        );
      }
      if (ready && selected.has('documents')) {
        tasks.push(
          Promise.all([
            api.get('/api/documents/library', { ...(term ? { q: term } : {}) }).catch(() => []),
            term.length >= 2 ? api.get('/api/documents/search', { q: term, limit: 30 }).catch(() => []) : Promise.resolve([]),
          ]).then(([libRows, textRows]) => {
            const seen = new Map();
            for (const d of [...(libRows || []), ...(textRows || [])]) {
              if (!d?.id || seen.has(d.id)) continue;
              seen.set(d.id, {
                id: `document:${d.id}`,
                type: 'Document',
                title: d.filename,
                sub: [d.label || d.record_type, ...(d.tags || [])].filter(Boolean).join(' · '),
                status: d.text_status,
                date: (d.created_at || '').slice(0, 10),
                path: `file/${d.id}`,
                googleId: d.google_id || null,
              });
            }
            return [...seen.values()];
          }),
        );
      }

      const batches = await Promise.all(tasks);
      if (!live) return;
      const merged = batches
        .flat()
        .filter((r) => matchesDate(r.date) && matchesStatus(r.status, r.type))
        .slice(0, 150);
      setResults(merged);
      setLoading(false);
    }, 200);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, types, dateFrom, dateTo, statusFilter, session.status, session.entity, session.canOpen, deals, nonce]);

  const reset = () => {
    setQuery('');
    setTypes(ALL_SEARCH_TYPES);
    setDateFrom('');
    setDateTo('');
    setStatusFilter('');
  };

  return (
    <Modal
      open
      wide
      title="Advanced search"
      onClose={onClose}
      footer={
        <>
          <Button onClick={reset}>Clear</Button>
          <Button onClick={onClose}>Close</Button>
        </>
      }
    >
      <div className="space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setNonce((n) => n + 1);
          }}
          className="flex flex-col gap-3"
        >
          <Input type="search" aria-label="Search for" placeholder="Address, name, postcode or word" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full" autoFocus />
          <div role="group" aria-label="What to search" className="flex flex-wrap items-center gap-1.5">
            {offered.map((t) => <Chip key={t.id} active={types.includes(t.id)} onClick={() => toggleType(t.id)}>{t.label}</Chip>)}
            <TextButton onClick={() => setTypes(types.length ? [] : ALL_SEARCH_TYPES)}>{types.length ? 'None' : 'All'}</TextButton>
          </div>
          <More name="search" label="Date and status" values={[dateFrom, dateTo, statusFilter]}>
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput label="From" type="date" value={dateFrom} onChange={setDateFrom} />
              <TextInput label="To" type="date" value={dateTo} onChange={setDateTo} />
              <TextInput label="Status or stage" placeholder="Offered" value={statusFilter} onChange={setStatusFilter} />
            </div>
          </More>
        </form>

        <div className="border-t border-line pt-3">
          <div className="mb-2 flex items-center justify-between text-xs text-muted">
            <span>
              {loading
                ? 'Searching…'
                : `${results.length}${results.length === 150 ? '+' : ''} ${results.length === 1 ? 'result' : 'results'}`}
            </span>
            {session.status !== 'ready' && <span>Only deals saved in this browser are searched.</span>}
          </div>
          {!types.length ? (
            <p className="py-4 text-center text-sm text-muted">Choose at least one thing to search.</p>
          ) : !loading && !results.length ? (
            <p className="py-4 text-center text-sm text-muted">Nothing matches.</p>
          ) : (
            <div className="max-h-80 divide-y divide-line overflow-y-auto rounded-md border border-line">
              {results.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelect(r, { query, types, dateFrom, dateTo, statusFilter })}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-paper"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Tag>{r.type}</Tag>
                      <span className="truncate text-sm font-medium text-ink">{r.title}</span>
                    </div>
                    {r.sub && <div className="mt-0.5 truncate text-xs text-muted">{r.sub}</div>}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {r.status && <Tag tone="accent">{r.status}</Tag>}
                    {r.date && <span className="text-xs tabular-nums text-muted">{r.date}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

const GROUP_TONE = {
  Contacts: 'bg-emerald-50 text-emerald-700', Companies: 'bg-emerald-50 text-emerald-700', Properties: 'bg-sky-50 text-sky-800', Deals: 'bg-sky-50 text-sky-800',
  Do: 'bg-amber-50 text-amber-800', Ask: 'bg-violet-50 text-violet-800',
};
const GROUP_ICON = {
  Do: 'add',
  Ask: 'ai',
  Pages: 'right',
  Contacts: 'people',
  Companies: 'people',
  Properties: 'home',
  Deals: 'home',
  Projects: 'file',
  Tasks: 'check',
  Opportunities: 'star',
  'Emails and documents': 'file',
};

function SearchTrigger({ onOpen }) {
  const kept = useLastSearch();
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || '');
  return (
    <div className="flex items-center gap-1">
      <button type="button" onClick={onOpen} aria-label="Search or run a quick action" aria-keyshortcuts="Control+k Meta+k"
        className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-menu-ink/15 px-2.5 text-left text-xs text-menu-ink/70 transition hover:bg-menu-soft hover:text-menu-ink">
        <Glyph name="search" />
        <span className="min-w-0 flex-1 truncate">Find or do anything</span>
        <span className="text-2xs">{isMac ? '⌘K' : 'Ctrl K'}</span>
      </button>
      {kept && <Tooltip content="Back to your search" side="bottom">
        <button type="button" aria-label="Back to your search" onClick={() => window.dispatchEvent(new Event('nectar:advanced-search'))}
          className="flex h-8 w-8 items-center justify-center rounded-lg text-menu-key hover:bg-menu-soft"><Glyph name="filter" /></button>
      </Tooltip>}
    </div>
  );
}

function CommandPalette(props) {
  const session = useSession();
  return <RecordSearch key={[session.status, session.me?.user?.id, session.entityId].join('/')} {...props} />;
}

function RecordSearch({ open, onClose }) {
  const [preview, setPreview] = useState(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const kept = useLastSearch();
  const session = useSession();
  const { deals } = useStore();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState({ contacts: [], properties: [] });
  const panelRef = useRef(null);
  const inputRef = useRef(null);
  const [cursor, setCursor] = useState(-1);
  const queryText = q.trim();
  const term = queryText.toLowerCase();
  const listId = 'command-palette-results';
  useDialogFocus(panelRef, Boolean(open && !preview && !advancedOpen));

  useEffect(() => {
    const onOpenAdvanced = () => {
      onClose?.();
      setAdvancedOpen(true);
    };
    window.addEventListener('nectar:advanced-search', onOpenAdvanced);
    return () => window.removeEventListener('nectar:advanced-search', onOpenAdvanced);
  }, [onClose]);

  useEffect(() => {
    if (open) {
      const t = requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
      return () => cancelAnimationFrame(t);
    }
    return undefined;
  }, [open]);

  useEffect(() => {
    setCursor(-1);
    if (!open || term.length < 2 || session.status !== 'ready') {
      setHits({ contacts: [], properties: [] });
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setHits({ contacts: [], properties: [], loading: true });
    const timer = setTimeout(async () => {
      const query = { q: queryText, limit: 5 };
      const scoped = session.entity ? { ...query, entity_id: session.entity.id } : query;
      const results = await Promise.allSettled([
        session.canOpen('contacts') ? api.get('/api/contacts', query, signal) : [],
        session.canOpen('companies') ? api.get('/api/companies', query, signal) : [],
        session.canOpen('portfolio') ? api.get('/api/properties', scoped, signal) : [],
        session.canOpen('projects') ? api.get('/api/projects', scoped, signal) : [],
        session.canOpen('projects') ? api.get('/api/tasks', query, signal) : [],
        session.isOwner ? api.get('/api/investor/search', { q: queryText }, signal) : [],
      ]);
      if (signal.aborted) return;
      const [contacts, companies, properties, projects, tasks, more] = results.map((r) => r.value || []);
      setHits({ contacts, companies, properties, projects, tasks, more, partial: results.some((r) => r.status === 'rejected') });
    }, 200);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [queryText, open, session.status, session.entityId, session.isOwner, session.canOpen]);

  useEffect(() => {
    if (cursor >= 0) document.getElementById(`${listId}-${cursor}`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const dealHits = term.length >= 2 && session.canOpen('deals') ? deals.filter((d) => [d.address, d.postcode].some((x) => x?.toLowerCase().includes(term))).slice(0, 5) : [];
  const closePalette = () => {
    setQ('');
    setCursor(-1);
    onClose?.();
  };
  const go = (path, item) => {
    setPreview(null);
    setAdvancedOpen(false);
    closePalette();
    if (item?.googleId) window.open(`https://drive.google.com/file/d/${item.googleId}/view`, '_blank', 'noopener');
    else if (path.startsWith('file/')) openFile(`/api/attachments/${path}`);
    else navigate(path);
  };
  const [actionMsg, setActionMsg] = useState(null);
  const runCalendarSync = async () => {
    setActionMsg('Refreshing calendars…');
    try {
      const r = await api.post('/api/calendar/sync-inbound', {});
      setActionMsg(r?.asked ? 'n8n is reading your calendars.' : r?.google ? 'Google is read every 15 minutes. Add the Sync now address in Calendar sync to do it on demand.' : r?.skipped ? 'Set up Google in Calendar, Calendar sync first.' : 'Calendars synced.');
    } catch (err) {
      setActionMsg(err?.message || 'Could not sync calendars.');
    }
    setTimeout(() => setActionMsg(null), 3500);
  };
  const quickActions = [
    ...QUICK_CREATE_ITEMS.map(({ label, href, ...item }) => ({ ...item, id: `new-${item.id}`, title: label, sub: CREATE_HINTS[item.id], path: href.slice(1), action: true })),
    { id: 'act-sync-cal', title: 'Refresh calendars', sub: 'Read your Google calendars again', onSelect: runCalendarSync, nav: 'viewings', ownerOnly: true, action: true },
    { id: 'act-ai-agents', title: 'Configure AI agents', sub: 'Settings › AI and Hermes', path: '/settings/ai', admin: true, action: true },
    { id: 'act-deal-inbox', title: 'Open Deal Inbox', sub: 'New portal matches & map view', path: '/deal-inbox', nav: 'deal-inbox', action: true },
    { id: 'act-telegram', title: 'Open Telegram approvals', sub: 'Settings › Recipes & calls', path: '/settings/recipes', admin: true, action: true },
    { id: 'act-documents', title: 'Search inside documents', sub: 'Ask a question about your files', path: '/ask', nav: 'ask', action: true },
    { id: 'act-notifications', title: 'Notification settings', sub: 'Settings › Notifications', path: '/settings/notifications', action: true },
    { id: 'act-feedback', title: 'Give feedback on this page', sub: 'Saved for the next round of changes', onSelect: () => window.dispatchEvent(new Event('nectar:feedback')), admin: true, action: true },
    { id: 'act-toggle-sidebar', title: 'Toggle sidebar', sub: 'Press [ anytime', onSelect: () => window.dispatchEvent(new Event('nectar:toggle-sidebar')), action: true },
    { id: 'act-shortcuts', title: 'Show keyboard shortcuts', sub: 'Press ? anytime', onSelect: () => window.dispatchEvent(new Event('nectar:shortcuts')), action: true },
  ].filter((a) => offers(session, a));
  const matchedActions = term.length < 2
    ? quickActions
    : quickActions.filter((a) => `${a.title} ${a.sub || ''}`.toLowerCase().includes(term));
  // What you might want to do with the person or property found, without opening it first.
  const [person, home] = [hits.contacts?.[0], hits.properties?.[0]];
  const forRecord = [
    person?.email && session.canOpen('email') && { id: 'do-email', title: `Email ${person.name}`, path: `/contact/${person.id}?new=email`, action: true },
    home && session.canOpen('projects') && session.canWrite(home.entity_id) && { id: 'do-project', title: `Start a project at ${home.name}`, path: `/tasks?new=project&property=${encodeURIComponent(home.id)}&entity=${encodeURIComponent(home.entity_id || '')}`, action: true },
  ].filter(Boolean);
  // Anything typed can also be asked, or looked for inside documents. A question goes first, so Enter asks it.
  const canAsk = session.status === 'ready' && session.isOwner && session.canOpen('chat') && !window.location.hash.startsWith('#/chat');
  const ask = term.length < 2 ? [] : [
    canAsk && { id: 'ask-ai', title: `Ask “${queryText}”`, sub: 'The assistant answers in a new chat', onSelect: () => window.dispatchEvent(new CustomEvent('nectar:ask', { detail: queryText })), action: true },
    session.canOpen('ask') && { id: 'ask-documents', title: `Look inside your documents for “${queryText}”`, path: `/ask?q=${encodeURIComponent(queryText)}`, action: true },
  ].filter(Boolean);
  const isQuestion = queryText.endsWith('?') || (/^(what|who|when|where|why|how|which|should|can|could|is|are|do|does|did|will)\b/i.test(queryText) && queryText.split(/\s+/).length > 2);

  const pages = term.length < 2 ? [] : NAV.filter((n) => session.canOpen(n.id) && n.label.toLowerCase().includes(term))
    .map((n) => ({ ...n, title: n.label, path: n.href, page: true }))
    .concat(SECTION_LINKS.filter((s) => session.canOpen(s.nav) && s.title.toLowerCase().includes(term)).map((s) => ({ ...s, page: true })))
    .concat(settingsGroups(session.isAdmin).flatMap((g) => g.items).filter((s) => s.label.toLowerCase().includes(term)).map((s) => ({ id: `settings:${s.id}`, title: s.label, sub: 'Settings', path: `/settings/${s.id}`, page: true })));
  const groups = [
    { label: 'Ask', rows: isQuestion ? ask : [] },
    { label: 'Do', rows: term.length < 2 ? quickActions : [] },
    { label: 'Pages', rows: pages },
    // People and records come before anything found inside emails and documents (F-449).
    { label: 'Contacts', rows: (hits.contacts || []).map((c) => ({ id: c.id, title: c.name, sub: [c.kind, c.company].filter(Boolean).join(' · '), path: `/contact/${c.id}` })) },
    { label: 'Companies', rows: (hits.companies || []).map((c) => ({ id: c.id, title: c.name, sub: c.kind, path: `/company/${c.id}` })) },
    { label: 'Properties', rows: (hits.properties || []).map((p) => ({ id: p.id, title: p.name, sub: p.postcode, path: `/property/${p.id}` })) },
    { label: 'Deals', rows: dealHits.map((d) => ({ id: d.id, title: d.address, sub: [d.postcode, d.stage].filter(Boolean).join(' · '), path: `/deal/${d.id}` })) },
    { label: 'Projects', rows: (hits.projects || []).map((p) => ({ id: p.id, title: p.name, path: `/project/${p.id}` })) },
    { label: 'Tasks', rows: (hits.tasks || []).map((t) => ({ id: t.id, title: t.name, sub: t.due_on, path: `/project/${t.project_id}?task=${encodeURIComponent(t.id)}` })) },
    { label: 'Do', rows: term.length < 2 ? [] : [...forRecord, ...matchedActions] },
    { label: 'Opportunities', rows: (hits.more || []).filter((r) => r.kind === 'inbox') },
    { label: 'Emails and documents', rows: (hits.more || []).filter((r) => r.kind !== 'inbox').map((r) => ({ ...r, path: r.path || `file/${r.id}` })) },
    { label: 'Ask', rows: isQuestion ? [] : ask },
  ].filter((g) => g.rows.length);
  const results = groups.flatMap((g) => g.rows);
  const positions = new Map(results.map((r, i) => [r, i]));
  const pick = (r) => {
    if (!r) return;
    if (r.onSelect) {
      closePalette();
      r.onSelect();
      return;
    }
    go(r.path, r);
  };
  function handleKey(e) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    if (e.key === 'Enter' && open) {
      const choice = results[Math.max(0, cursor)];
      if (choice) pick(choice);
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key) && results.length) {
      e.preventDefault();
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      setCursor((Math.max(cursor, delta === 1 ? -1 : 0) + delta + results.length) % results.length);
    }
  }
  return (
    <>
      {preview && <QuickView item={preview} close={() => setPreview(null)} go={go} />}
      {advancedOpen && (
        <AdvancedSearchModal
          initialQuery={q}
          initial={q ? null : kept}
          onClose={() => setAdvancedOpen(false)}
          onSelect={(r, search) => { rememberSearch(search, r.googleId || r.path.startsWith('file/') ? null : r.path); go(r.path, r); }}
        />
      )}
      {actionMsg && !open && (
        <div role="status" className="panel-pop anim-toast fixed bottom-5 right-5 z-[120] border border-brand/20 bg-elevated px-3 py-2 text-xs font-medium text-brand">
          {actionMsg}
        </div>
      )}
      {open && typeof document !== 'undefined' && createPortal(
        <div
          className="anim-fade fixed inset-0 z-[110] flex items-start justify-center bg-scrim/45 px-3 pt-[10vh] backdrop-blur-sm no-print"
          onClick={closePalette}
        >
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Search and commands"
            tabIndex={-1}
            onClick={(e) => e.stopPropagation()}
            className="panel-pop anim-pop flex w-full max-w-xl flex-col overflow-hidden border border-line outline-none"
          >
            <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
              <Glyph name="search" className="h-4 w-4 shrink-0 text-muted" />
              <Input
                ref={inputRef}
                look="bare"
                type="search"
                value={q}
                placeholder="Find, do or ask anything"
                aria-label="Search everything"
                autoFocus
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={handleKey}
                className="min-w-0 flex-1 bg-transparent text-sm text-ink !shadow-none !outline-none !ring-0 placeholder:text-muted"
              />
              <Tooltip content={kept ? 'Back to your search' : 'Advanced search'} side="bottom">
                <button
                  type="button"
                  aria-label={kept ? 'Back to your search' : 'Advanced search'}
                  onClick={() => { closePalette(); setAdvancedOpen(true); }}
                  className={cx(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition',
                    kept ? 'bg-brand-bright text-onbright hover:brightness-95' : 'text-muted hover:bg-paper hover:text-ink',
                  )}
                >
                  <Glyph name="filter" className="h-3.5 w-3.5" />
                </button>
              </Tooltip>
              <IconButton icon="close" label="Close search" onClick={closePalette} />
            </div>
            {actionMsg && (
              <div role="status" className="border-b border-line bg-brand-soft px-4 py-1.5 text-xs font-medium leading-snug text-brand">
                {actionMsg}
              </div>
            )}
            <span className="sr-only" role="status">{results[cursor]?.title}</span>
            <div className="max-h-[min(440px,56dvh)] overflow-y-auto overscroll-contain py-1.5">
              {hits.loading && <p className="px-4 py-2 text-xs text-muted">Searching…</p>}
              {hits.partial && <p role="status" className="px-4 py-2 text-xs text-amber-800">Some results could not be loaded.</p>}
              {groups.map((g) => (
                <div key={g.label} className="pb-1">
                  <div className="flex items-center gap-1.5 px-4 pb-1 pt-2 text-xs font-medium leading-snug text-muted">
                    <span>{g.label}</span>
                  </div>
                  {g.rows.map((r) => {
                    const activeRow = results[cursor] === r;
                    return (
                      <div key={(r.path || '') + r.id} className="flex items-center px-2">
                        <button
                          type="button"
                          id={`${listId}-${positions.get(r)}`}
                          onClick={() => pick(r)}
                          onMouseEnter={() => setCursor(positions.get(r))}
                          className={cx(
                            'flex min-h-[38px] min-w-0 flex-1 items-center gap-2.5 overflow-hidden rounded-lg px-2 py-1.5 text-left transition',
                            activeRow ? 'bg-paper' : 'hover:bg-paper',
                          )}
                        >
                          <span aria-hidden="true" className={cx('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg [&_svg]:h-4 [&_svg]:w-4', GROUP_TONE[g.label] || 'bg-paper text-ink/70')}>
                            {r.icon && r.action ? r.icon : <Glyph name={r.action && g.label === 'Do' ? menuIcon(r.title) : GROUP_ICON[g.label] || 'right'} />}
                          </span>
                          <span className="max-w-full shrink-0 truncate text-sm font-medium leading-snug text-ink max-sm:max-w-[60%]">{r.title}</span>
                          {r.sub && <span className="min-w-0 flex-1 truncate text-xs leading-snug text-muted">{r.sub}</span>}
                          {activeRow && <span className="ml-auto hidden shrink-0 pl-2 text-2xs text-muted sm:inline">Enter</span>}
                        </button>
                        {!r.page && !r.action && r.path && !r.path.startsWith('file/') && g.label !== 'Tasks' && r.kind !== 'inbox' && (
                          <TextButton className="px-2.5" onClick={() => { closePalette(); setPreview(r); }}>Preview</TextButton>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
              {term.length >= 2 && !hits.loading && !hits.partial && !isQuestion && groups.every((g) => g.label === 'Ask') && (
                <div className="px-4 py-6 text-center text-sm text-muted">
                  No matches.
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-paper/50 px-4 py-2 text-xs leading-snug text-muted">
              <div className="flex items-center gap-3">
                <span><kbd className="panel-inset mr-1 px-1 py-0.5 font-mono">↑↓</kbd>Navigate</span>
                <span><kbd className="panel-inset mr-1 px-1 py-0.5 font-mono">↵</kbd>Open</span>
                <span><kbd className="panel-inset mr-1 px-1 py-0.5 font-mono">Esc</kbd>Close</span>
              </div>
              <TextButton onClick={() => { closePalette(); setAdvancedOpen(true); }}>
                {kept ? 'Back to your search' : 'Advanced search'}
              </TextButton>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/** Is a shortcut (`nav`: the menu page it uses) any use to this person? */
const offers = (session, item) => session.status !== 'ready'
  || ((!item.nav || session.canOpen(item.nav)) && (!item.ownerOnly || session.isOwner) && (!item.admin || session.isAdmin));

// Each opens its page with the form for a new one already up (F-494). Scan and report are forms themselves.
const CREATE_HINTS = { call: 'AI script or one-shot automation', report: 'Charts, tables and pivots', recipe: 'Visual builder' };
const QUICK_CREATE_ITEMS = [
  { id: 'scan', label: 'New scan', href: '#/scan', nav: 'scan', icon: icon(<><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></>) },
  { id: 'deal', label: 'New deal', href: '#/deals?new=deal', nav: 'deals', icon: icon(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>) },
  { id: 'viewing', label: 'New event', href: '#/viewings?new=event', nav: 'viewings', icon: icon(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M8 2v4M16 2v4M3 10h18" /></>) },
  { id: 'task', label: 'New task', href: '#/tasks?new=task', nav: 'projects', icon: icon(<><path d="m9 11 3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>) },
  { id: 'project', label: 'New project', href: '#/tasks?new=project', nav: 'projects', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></>) },
  { id: 'contact', label: 'New contact', href: '#/contacts?new=contact', nav: 'contacts', icon: icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /></>) },
  { id: 'call', label: 'New one-shot', href: '#/recipes/one-shots?new=one-shot', nav: 'recipes', icon: icon(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>) },
  { id: 'recipe', label: 'New recipe', href: '#/recipes?new=recipe', nav: 'recipes', icon: icon(<><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M8.5 6h7M7.5 8l3.5 7.5M16.5 8l-3.5 7.5" /></>) },
  { id: 'report', label: 'New report', href: '#/reports/new', nav: 'reports', ownerOnly: true, icon: icon(<><path d="M3 3v18h18" /><rect x="7" y="12" width="3" height="6" rx="0.5" /><rect x="12" y="8" width="3" height="10" rx="0.5" /><rect x="17" y="5" width="3" height="13" rx="0.5" /></>) },
];

function QuickCreateMenu() {
  const session = useSession();
  const items = QUICK_CREATE_ITEMS.filter((item) => offers(session, item));
  if (!items.length) return null;
  return (
    <div data-tour="quick-create">
      <ObjectActions label="New" trigger={({ open, toggle }) => (
        <Tooltip content="New" side="bottom">
          <button type="button" aria-label="New" aria-haspopup="true" aria-expanded={open} onClick={toggle} className={cx('flex h-8 w-8 items-center justify-center rounded-lg text-menu-ink/70 hover:bg-menu-soft hover:text-menu-ink', open && 'bg-menu-soft')}><Glyph name="add" className="h-4 w-4" /></button>
        </Tooltip>
      )}>
        {items.map((item) => (
          <a key={item.id} href={item.href}>
            <span className="inline-flex shrink-0 items-center text-muted [&_svg]:h-3.5 [&_svg]:w-3.5">{item.icon}</span>
            <span className="min-w-0 flex-1 leading-snug">{item.label}</span>
          </a>
        ))}
      </ObjectActions>
    </div>
  );
}

const SHORTCUT_CHORDS = [
  { key: 't', id: 'today', path: '/', label: 'Today' },
  { key: 'd', id: 'deals', path: '/deals', label: 'Deals pipeline' },
  { key: 'i', id: 'deal-inbox', path: '/deal-inbox', label: 'Deal inbox' },
  { key: 'c', id: 'viewings', path: '/viewings', label: 'Calendar' },
  { key: 'p', id: 'projects', path: '/tasks', label: 'Projects and tasks' },
  { key: 'o', id: 'portfolio', path: '/portfolio', label: 'Properties' },
  { key: 'e', id: 'email', path: '/email', label: 'Email' },
  { key: 'v', id: 'calls', path: '/calls', label: 'Calls inbox' },
  { key: 'r', id: 'recipes', path: '/recipes', label: 'Recipes' },
  { key: 'b', id: 'reports', path: '/reports', label: 'Reports' },
  { key: 'h', id: 'history', path: '/history', label: 'History' },
  { key: 'l', id: 'call', path: '/call', label: 'New one-shot' },
  { key: 's', id: 'settings', path: '/settings', label: 'Settings' },
];

function ShortcutsModal({ open, onClose, section = '' }) {
  const session = useSession();
  const walkthrough = useWalkthrough();
  const [tab, setTab] = useState('shortcuts');
  const tours = availableWalkthroughs(session.canOpen);
  const currentTour = walkthroughForSection(section, session.canOpen);
  const progress = walkthrough?.progress || {};
  const hasProgress = Object.keys(progress).length > 0;

  useEffect(() => { if (open) setTab('shortcuts'); }, [open]);

  const launch = (id) => {
    onClose();
    walkthrough?.startTour(id);
  };

  const footer = (
    <div className="flex w-full flex-nowrap items-center justify-between gap-2">
      <div>
        {tab === 'walkthroughs' && hasProgress && (
          <TextButton tone="muted" onClick={() => walkthrough?.resetProgress()}>
            Reset progress
          </TextButton>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        {session.status === 'ready' && session.isAdmin && <Button onClick={() => { onClose(); window.dispatchEvent(new Event('nectar:feedback')); }}>Feedback on this page</Button>}
        <Button onClick={onClose}>Close</Button>
      </div>
    </div>
  );

  return (
    <Modal open={open} wide title="Help & walkthroughs" onClose={onClose} footer={footer}>
      <div className="space-y-4 text-left text-xs">
        <Segmented
         
          label="Help section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'shortcuts', label: 'Shortcuts' },
            { value: 'walkthroughs', label: 'Walkthroughs' },
          ]}
        />

        {tab === 'walkthroughs' ? (
          <div className="space-y-4">
            {currentTour && (
              <div className="panel-inset flex flex-nowrap items-center justify-between gap-3 border-brand/25 bg-brand-soft/60 px-3 py-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Tag tone="accent">This page</Tag>
                    <span className="font-semibold text-ink">{currentTour.title}</span>
                    <span className="text-2xs tabular-nums text-muted">{currentTour.steps.length} steps</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">{currentTour.summary}</p>
                </div>
                <Button variant="primary" onClick={() => launch(currentTour.id)}>
                  {progress[currentTour.id]?.status === 'done' ? 'Replay' : 'Start tutorial'}
                </Button>
              </div>
            )}

            <div className="space-y-3">
              {WALKTHROUGH_GROUPS.map((group) => {
                const items = tours.filter((t) => t.group === group);
                if (!items.length) return null;
                return (
                  <div key={group}>
                    <Heading size="label" className="mb-1.5">{group}</Heading>
                    <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-paper/40">
                      {items.map((t) => {
                        const state = progress[t.id]?.status;
                        return (
                          <div key={t.id} className="flex flex-nowrap items-center justify-between gap-2.5 px-3 py-2">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-ink">{t.title}</span>
                                <span className="text-2xs tabular-nums text-muted">{t.steps.length} {t.steps.length === 1 ? 'step' : 'steps'}</span>
                                {state === 'done' && <Tag tone="success">Done</Tag>}
                                {state === 'skipped' && <Tag>Skipped</Tag>}
                              </div>
                              <p className="truncate text-2xs text-muted">{t.summary}</p>
                            </div>
                            <Button variant={state ? 'secondary' : 'primary'} onClick={() => launch(t.id)}>
                              {state === 'done' ? 'Replay' : 'Start'}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <Heading size="label" className="mb-1.5">Global</Heading>
              <div className="divide-y divide-line rounded-xl border border-line bg-paper/40">
                {[
                  { keys: '⌘K / Ctrl+K', label: 'Command palette & quick actions' },
                  { keys: '?', label: 'Open help, walkthroughs & shortcuts' },
                  { keys: 'Esc', label: 'Close modal, drawer, or skip walkthrough' },
                ].map((row) => (
                  <div key={row.keys} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-ink">{row.label}</span>
                    <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-2xs font-medium text-ink">{row.keys}</kbd>
                  </div>
                ))}
              </div>
            </div>
            <div>
              <Heading size="label" className="mb-1.5">Go to (press g, then key)</Heading>
              <div className="grid gap-1.5 sm:grid-cols-2">
                {SHORTCUT_CHORDS.map((c) => (
                  <div key={c.key} className="panel-inset flex items-center justify-between gap-2 px-3 py-2">
                    <span className="text-ink">{c.label}</span>
                    <span className="inline-flex items-center gap-1">
                      <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-2xs text-muted">g</kbd>
                      <kbd className="rounded-md border border-line bg-paper px-1.5 py-0.5 font-mono text-2xs font-semibold text-ink">{c.key}</kbd>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        <StatusCard />
      </div>
    </Modal>
  );
}

/** Pages with something in them, then the ones still empty. The page you are on is never among those. */
function inUse(pages, unused, active) {
  const empty = (p) => p.id !== active && unused.has(p.id);
  return [pages.filter((p) => !empty(p)), pages.filter(empty)];
}

/**
 * The top of every page. On a computer: where you are and the page's buttons on one line, its tabs on the next.
 * On a phone the name is in the top bar, so this is the tabs, then the buttons. PageHeader puts the page's own (i) hint and buttons in the two slots.
 */
const BAR_TILES = { portfolio: 'portfolio', deals: 'deals', work: 'projects', contacts: 'contacts' };

function PageBar({ bar, crumbs, tile, pin, setInfoSlot, setActionsSlot }) {
  const strip = useTabInView(bar?.tabs.find((t) => t.active)?.href, window.location.hash);
  const parents = bar ? [] : crumbs.slice(0, -1);
  const tabbed = bar?.tabs.length > 1 && !bar.ownTabs; // Contacts keeps its views in the toolbar over its list
  const extras = (bar?.extras || []).map((x) => <IconButton key={x.href} href={x.href} icon="settings" label={x.label} />);
  // On a computer it is all one row: where you are, the tabs, the page's buttons, then the bell. On a phone, the tabs and then any buttons.
  return (
    <div data-tour="section-bar" className={cx('border-b border-line bg-surface no-print lg:sticky lg:top-0 lg:z-20 lg:flex lg:h-12 lg:items-center lg:gap-2 lg:px-5', !bar && 'max-lg:hidden')}>
      <div className={cx('hidden min-w-0 items-center gap-1.5 lg:flex', bar && 'shrink-0')}>
        <IconButton icon="left" label="Back" onClick={goBack} className="-ml-2" />
        {bar && BAR_TILES[bar.key] && <RecordTile kind={BAR_TILES[bar.key]} />}
        {bar ? <Heading as="h1" size="title" className="shrink-0">{bar.title}</Heading> : (
          <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
            {parents.map(([label, href], i) => (
              <span key={label + i} className="flex shrink-0 items-center gap-1.5">
                {i === 0 && hasTile(tile) && <RecordTile kind={tile} />}
                <a href={href} className="text-muted no-underline hover:text-ink">{label}</a><Glyph name="right" className="!h-3 !w-3 text-muted" />
              </span>
            ))}
            <a href={crumbs.at(-1)[1]} aria-current="page" className="truncate font-semibold text-ink no-underline">{crumbs.at(-1)[0]}</a>
          </nav>
        )}
        <span ref={setInfoSlot} className="flex shrink-0 items-center empty:hidden" />
        {pin}
        {!tabbed && extras}
      </div>
      {bar && <Heading as="h1" className="sr-only lg:hidden">{bar.title}</Heading>}
      {tabbed && <div className="flex items-stretch gap-2 px-3 lg:h-full lg:min-w-[7rem] lg:flex-1 lg:px-0">
        <nav ref={strip} aria-label={`Pages in ${bar.title}`} className={cx('no-scrollbar -mb-px flex min-w-0 gap-1 overflow-x-auto', !bar.more.length && 'flex-1')}>
          {bar.tabs.map((t) => (t.pages ? (
            <ActionsMenu key={t.href} label={`${t.label} pages`} items={t.pages.map((p) => ({ label: p.label, selected: p.active, onClick: () => navigate(p.href) }))}
              trigger={({ open, toggle }) => (
                <button type="button" aria-current="page" aria-haspopup="true" aria-expanded={open} onClick={toggle} className={cx(tabClass(true), 'flex items-center gap-1')}>
                  {bar.page === t.label ? t.label : `${t.label}: ${bar.page}`}<Glyph name="down" />
                </button>
              )} />
          ) : (
            <a key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} className={cx(tabClass(t.active), 'flex items-center', COMPUTER_ONLY.has(t.id) && 'max-lg:hidden')}>{t.label}</a>
          )))}
        </nav>
        {bar.more.length > 0 && <ActionsMenu label={`More pages in ${bar.title}`} items={bar.more.map((p) => ({ label: p.label, hint: 'Nothing here yet', onClick: () => navigate(p.href) }))}
          trigger={({ open, toggle }) => (
            <button type="button" aria-label={`More pages in ${bar.title}`} aria-haspopup="true" aria-expanded={open} onClick={toggle} className={cx(tabClass(false), 'flex shrink-0 items-center gap-1')}>More<Glyph name="down" /></button>
          )} />}
        {extras.length > 0 && <span className="ml-auto flex shrink-0 items-center py-1">{extras}</span>}
      </div>}
      <div className="min-w-0 lg:ml-auto lg:flex lg:items-center lg:gap-2">
        <div ref={setActionsSlot} data-tour="section-actions" className="no-scrollbar flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto px-3 pb-2 pt-1 empty:hidden lg:p-0.5" />
        <span className="hidden shrink-0 lg:flex"><NotificationBellButton /></span>
      </div>
    </div>
  );
}

/** Keeps the page or record you are on in the menu, by the name in its heading. null where there is nothing to pin. */
function pinFor(session, route, bar) {
  if (session.status !== 'ready' || !route[0] || route[0] === 'settings') return null;
  const path = `/${route.filter(Boolean).slice(0, 2).join('/')}`;
  const pinned = pinnedFor(session.preferences?.pinned);
  const on = pinned.some((p) => p.path === path);
  const swap = () => {
    // Contacts and Work are one page with several views, so the page's own name says more than the tab does. One smart list has its own.
    const tab = (route[1] && bar?.ownTabs && document.querySelector('[data-view-name]')?.dataset.viewName) || (!route[1] && bar && (bar.ownTabs || bar.tabs.length === 1) && bar.page) || document.querySelector('[data-tour="section-bar"] nav [aria-current="page"] > span, [data-tour="section-bar"] nav [aria-current="page"]')?.textContent;
    const name = route[1] && !tab ? [...document.querySelectorAll('main h1')].map((h) => h.textContent.trim()).find(Boolean) : tab;
    if (!on && pinned.length >= MAX_PINNED) { showToast(`You can pin ${MAX_PINNED}. Take one off first.`); return; }
    session.updatePreferences({ pinned: togglePin(pinned, { path, label: name || 'Page' }) })
      .then(() => showToast(on ? 'Taken off the menu' : 'Pinned to the menu')).catch((e) => showToast(e.message));
  };
  return { on, label: on ? 'Take off the menu' : 'Pin to the menu', onClick: swap };
}

function MobileMenu({unused, active: here, close, onOpenHelp, onOpenSearch}) {
  const [openGroup, setOpenGroup] = useState(null);
  const active = menuPage(here);
  const session = useSession();
  const start = useRef(null);
  const menu = useRef(null);
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const [dark, setDark] = useState(isDark);
  useDialogFocus(menu, true);
  useEffect(() => {
    const sync = () => setDark(isDark());
    sync();
    window.addEventListener('nectar:appearance', sync);
    return () => window.removeEventListener('nectar:appearance', sync);
  }, []);
  const swapMode = () => {
    const appearance = applyAppearance({ ...savedAppearance(), mode: dark ? 'light' : 'dark' });
    if (session.status === 'ready') session.updatePreferences({ appearance }).catch(() => {});
  };
  const quickCreate = QUICK_CREATE_ITEMS.filter((it) => ['scan', 'deal', 'task', 'viewing', 'contact'].includes(it.id) && offers(session, it));
  // On the page itself, not inside the app's own layer, so it covers the bottom bar and Ask (F-395).
  return createPortal(<div className="anim-fade fixed inset-0 z-[100] flex items-end bg-scrim/45 backdrop-blur-sm lg:hidden no-print" onClick={close}>
    <section role="dialog" aria-label="Menu" aria-modal="true" tabIndex={-1} ref={menu}
      onClick={e=>e.stopPropagation()} className="anim-sheet flex max-h-[88dvh] w-full flex-col rounded-t-2xl border-t border-line bg-elevated px-3 pb-safe shadow-float outline-none"
      onTouchStart={e=>{start.current=e.target.closest('nav,[role="menu"]')?.scrollTop ? null : e.touches[0].clientY;}}
      onTouchEnd={e=>{if(start.current!=null && e.changedTouches[0].clientY-start.current>55) close();}}>
      <button type="button" className="flex w-full shrink-0 justify-center pt-2.5 pb-1" aria-label="Close menu" onClick={close}>
        <span className="h-1 w-10 rounded-full bg-ink/25"/>
      </button>
      <div className="flex shrink-0 items-center gap-1 px-1 pb-2">
        <Heading as="h2" size="title" className="flex-1">Menu</Heading>
        <AccountMenu />
        <IconButton icon="close" label="Close menu" onClick={close} />
      </div>
      <div className="shrink-0 px-1 pb-2.5"><Button className="w-full" onClick={() => { close(); onOpenSearch(); }}><Glyph name="search" className="text-muted" /><span className="flex-1 text-left font-normal text-muted">Find or do anything</span></Button></div>
      {quickCreate.length > 0 && (
        <div className="no-scrollbar flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-1 pb-2.5">
          {quickCreate.map((it) => (
            <Button key={it.id} href={it.href} onClick={close}>
              <span className="shrink-0 text-muted">{it.icon}</span>
              {it.label}
            </Button>
          ))}
        </div>
      )}
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3" aria-label="Mobile pages">
        <PinnedPages row={(on) => cx('flex min-h-[44px] items-center gap-3 rounded-lg px-2 text-base font-medium text-ink', on && 'bg-paper')} onOpen={close} />
        <ul className="divide-y divide-line">
          {[...DESTINATIONS.flatMap((d) => (d.label ? [d] : d.ids.map((id) => ({ label: NAV.find((n) => n.id === id).label, ids: [id] })))), { label: 'Ask', ids: ['chat', 'ask'] }].map((d) => {
            const pages = d.ids.filter((id) => !COMPUTER_ONLY.has(id)).map((id) => NAV.find((n) => n.id === id)).filter((n) => session.canOpen(n.id));
            if (!pages.length) return null;
            const here = pages.some((n) => n.id === active);
            const [first, waiting] = inUse(pages, unused, active);
            return (
              <li key={d.label}>
                <div className="flex items-center">
                  <a href={pages[0].href} onClick={close} aria-current={here ? 'page' : undefined} className={cx('flex min-h-[48px] flex-1 items-center gap-3 px-2 text-base', here ? 'font-semibold text-ink' : 'font-medium text-ink')}>
                    <span className="text-muted">{pages[0].icon}</span>{d.label}
                  </a>
                  {pages.length > 1 && <IconButton icon={openGroup === d.label ? 'down' : 'right'} label={`Show ${d.label} pages`} aria-expanded={openGroup === d.label} onClick={() => setOpenGroup(openGroup === d.label ? null : d.label)} />}
                </div>
                {openGroup === d.label && [first, waiting].map((some, i) => some.length > 0 && (
                  <div key={i} className="flex flex-wrap items-center gap-1.5 pb-3 pl-9">
                    {i === 1 && <span className="w-full text-xs text-muted">More, empty so far</span>}
                    {some.map((n) => <Button key={n.id} href={n.href} onClick={close} aria-current={active === n.id ? 'page' : undefined}>{n.label}</Button>)}
                  </div>
                ))}
              </li>
            );
          })}
        </ul>
        <div data-tour="workspace-mobile" className="px-1 pt-3"><SidebarWorkspaceCard onNavigate={close} /></div>
        <div className="mt-2 flex flex-wrap gap-1.5 px-1">
          <Button href="#/settings" onClick={close}>Settings</Button>
          {session.isAdmin && <Button href="#/history" onClick={close}>History</Button>}
          <Button onClick={() => { close(); onOpenHelp(); }}>Help</Button>
          {session.status === 'ready' && session.isAdmin && <Button onClick={() => { close(); window.dispatchEvent(new Event('nectar:feedback')); }}>Feedback</Button>}
          <Button onClick={swapMode}>{dark ? 'Light mode' : 'Dark mode'}</Button>
          <Button href="#/settings/appearance" onClick={close}>Edit mobile menu</Button>
        </div>
        <StatusCard />
      </nav>
    </section>
  </div>, document.body);
}

function MobileBottomNav({ active, onOpenMore }) {
  const session = useSession();
  const keyboardOpen = useMobileKeyboardOpen();
  const availableIds = new Set(NAV.map((n) => n.id).filter(session.canOpen));
  const navById = Object.fromEntries(NAV.map((n) => [n.id, n]));
  const tabIds = resolveMobileNavIds(session.preferences?.mobileNav, availableIds);
  const touch = useRef(null);
  if (!tabIds.includes('portfolio') && availableIds.has('portfolio') && tabIds.length < MAX_MOBILE_NAV_ITEMS) tabIds.push('portfolio');
  const lit = activeTab(tabIds, active);
  const tabs = tabIds
    .map((id) => {
      const item = navById[id];
      if (!item) return null;
      return {
        id,
        label: MOBILE_NAV_BY_ID[id]?.mobileLabel || item.label,
        href: item.href,
        icon: item.icon,
      };
    })
    .filter(Boolean);

  if (keyboardOpen || typeof document === 'undefined') return null;

  return createPortal(
    <nav
      aria-label="Quick navigation"
      style={{touchAction:'none'}}
      onTouchStart={e=>{touch.current=e.touches[0].clientY;}}
      onTouchEnd={e=>{if(touch.current!=null && touch.current-e.changedTouches[0].clientY>30) onOpenMore();}}
      className="mobile-bottom-nav z-30 border-t border-line bg-surface lg:hidden pb-safe no-print"
    >
      <div className="flex items-stretch px-1">
        {tabs.map((t) => {
          const isActive = t.id === lit;
          return (
            <a
              key={t.id}
              href={t.href}
              aria-current={isActive ? 'page' : undefined}
              className={cx(
                'flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-2xs font-medium transition',
                isActive ? 'text-ink' : 'text-muted',
              )}
            >
              <span className="flex h-6 w-10 shrink-0 items-center justify-center">
                {t.icon}
              </span>
              <span className="max-w-full truncate leading-tight">{t.label}</span>
            </a>
          );
        })}
        <button type="button" data-tour="mobile-more" aria-label="Open the menu" aria-haspopup="dialog" onClick={onOpenMore}
          className={cx('flex min-h-[48px] min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-2xs font-medium', lit ? 'text-muted' : 'text-ink')}>
          <span className="flex h-6 w-10 items-center justify-center">{icon(<path d="M4 7h16M4 12h16M4 17h16" />)}</span>
          <span className="leading-tight">Menu</span>
        </button>
      </div>
    </nav>,
    document.body,
  );
}

// Pages that open records or tabs inside themselves: they stay mounted, so filters, scroll and
// half-typed text survive. Other pages start afresh when any part of the address changes.
const KEEP_MOUNTED = ['email', 'finance', 'settings', 'portfolio', 'owners', 'rental-rules'];
function pageKey(route) {
  const [section, id] = route;
  if (KEEP_MOUNTED.includes(section)) return section;
  if (['deal', 'property', 'contact', 'company', 'project'].includes(section)) return `${section}/${id}`;
  return route.join('/');
}

function PageNotFound() {
  return <EmptyState as="h1" title="Page not found" body="This address doesn’t open anything in NectarOS. The page may have moved."
    action={<Button variant="primary" onClick={() => navigate('/')}>Back to Today</Button>} />;
}

/** A page this account hasn't been given, from an old link or a record that mentions it. */
function NotForYou() {
  return <EmptyState as="h1" title="Not part of your account" body="Ask an owner if you need this page."
    action={<Button variant="primary" onClick={() => navigate('/')}>Back to Today</Button>} />;
}

function Shell() {
  const { server } = useStore();
  const session = useSession();
  const route = useRoute();
  const [section, id, tab] = route;
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const keptSearch = useLastSearch();
  useLiveEvents(session.status === 'ready');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('nectaros:sidebar-collapsed') === 'true'; } catch { return false; }
  });
  const toggleSidebar = () => setSidebarCollapsed((v) => {
    const next = !v;
    try { localStorage.setItem('nectaros:sidebar-collapsed', String(next)); } catch { /* ignore */ }
    return next;
  });
  const withDocked = usePagesWithDocked();
  const content = useRef(null);
  const pages = useRef(new Map()); // page key -> what was last drawn for it
  const [infoSlot, setInfoSlot] = useState(null);
  const [actionsSlot, setActionsSlot] = useState(null);
  const [phoneSlot, setPhoneSlot] = useState(null);
  const [taken, setTaken] = useState(false); // the page's own menu is in the phone's top bar
  // Signed in, your account's look wins over the one last used on this device.
  const look = session.status === 'ready' ? JSON.stringify(session.preferences?.appearance || null) : undefined;
  useEffect(() => { if (look !== undefined) applyAppearance(JSON.parse(look)); }, [look]);
  useEffect(() => {
    let chordTimer = null;
    let awaitingGo = false;
    const isTypingTarget = (el) => {
      if (!el) return false;
      const tag = String(el.tagName || '').toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
    };
    const clearChord = () => {
      awaitingGo = false;
      if (chordTimer) { clearTimeout(chordTimer); chordTimer = null; }
    };
    const onOpenShortcuts = () => setShortcutsOpen(true);
    const onToggleSidebar = () => toggleSidebar();
    const shortcut = e => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        clearChord();
      }
      if (!e.defaultPrevented && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[role="dialog"]')) {
        e.preventDefault();
        setMenuOpen(false);
        clearChord();
        setSearchOpen(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
      if (e.key === '?') {
        const dialogOpen = Boolean(document.querySelector('[role="dialog"]'));
        if (dialogOpen && !shortcutsOpen) return;
        e.preventDefault();
        clearChord();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === '[') {
        e.preventDefault();
        clearChord();
        toggleSidebar();
        return;
      }
      const k = e.key.toLowerCase();
      if (awaitingGo) {
        const match = SHORTCUT_CHORDS.find((c) => c.key === k);
        clearChord();
        if (match && session.canOpen(match.id)) {
          e.preventDefault();
          navigate(match.path);
        }
        return;
      }
      if (k === 'g') {
        awaitingGo = true;
        chordTimer = setTimeout(clearChord, 800);
      }
    };
    window.addEventListener('keydown', shortcut);
    window.addEventListener('nectar:shortcuts', onOpenShortcuts);
    window.addEventListener('nectar:toggle-sidebar', onToggleSidebar);
    return () => {
      clearChord();
      window.removeEventListener('keydown', shortcut);
      window.removeEventListener('nectar:shortcuts', onOpenShortcuts);
      window.removeEventListener('nectar:toggle-sidebar', onToggleSidebar);
    };
  }, [session.canOpen, shortcutsOpen]);
  useEffect(() => {
    setMenuOpen(false);
    setSearchOpen(false);
  }, [section, id]);

  const [names, setNames] = useState({});
  const tellName = useCallback((path, name, phone) => setNames((all) => (all[path]?.name === name ? all : { ...all, [path]: { name, phone } })), []);

  const active = activePage(section, id);
  const unused = useUnusedPages(active);
  const ownerSetting = section === 'settings' && id && session.status === 'ready' && !session.isAdmin && settingsSection(id, false) !== id;
  const allowed = ['sign-in-link', 'sign', 'share'].includes(section) || !ownerSetting && session.canOpen((section === 'recipes' && id === 'marketplace' && id) || active);
  // Screens with no menus. Every hook is above here, so going from one of these to an ordinary page works.
  if (allowed && section === 'deal' && tab === 'pack') return <Suspense fallback={null}><OfferPackPage id={id} /></Suspense>;
  if (allowed && section === 'lender-pack' && id === 'print') return <Suspense fallback={null}><LenderFigures /></Suspense>;
  if (allowed && section === 'strategy') return <PageErrorBoundary><Suspense fallback={null}><StrategyPage /></Suspense></PageErrorBoundary>; // like its own app: no menus
  if (section === 'sign-in-link') return <div className="min-h-screen bg-paper px-4 py-10"><SignInLink /></div>;
  if (section === 'sign') return <Suspense fallback={null}><PublicSignPage token={id} /></Suspense>;
  if (section === 'share') return <Suspense fallback={null}><PublicSharePage token={id} /></Suspense>;
  if (session.canOpen('deals') && section === 'outreach-letters') return <Suspense fallback={null}><OutreachLetters id={id} /></Suspense>;

  let page;
  if (!allowed) page = <NotForYou />;
  else switch (section) {
    case 'deal': page = <DealPage key={id} id={id} tab={tab} />; break;
    case 'lender-pack': page = <LenderPackPage />; break;
    case 'workshop': page = <Redirect to="/settings/agents" />; break; // both are in Settings now
    case 'workflows': page = <Redirect to="/settings/workflows" />; break;
    case 'recipes': page = id==='marketplace' ? <RecipeMarketplace /> : id==='tables' ? <TablesPage id={tab} /> : id==='data' ? <DataAutomationPage key={window.location.hash} /> : <RecipesPage id={id} tab={id === 'runs' ? 'runs' : undefined} initialTab={id === 'runs' ? 'runs' : undefined} runId={id === 'runs' ? tab : undefined} />; break;
    case 'call': page = <RecipesPage id="one-shots" />; break;
    case 'buy-box': page = <AssumptionsPage />; break;
    case 'deals': page = <InboxPage />; break;
    case 'deal-inbox': page = <DealInbox item={id} />; break;
    case 'viewings':
    case 'calendar':
      page = <ViewingsPage id={id} />;
      break;
    case 'areas': page = <AreasPage />; break;
    case 'rents': page = <RentsPage />; break;
    case 'rental-rules': page = <RentalRulesPage tab={id} />; break;
    case 'outreach': page = <OutreachPage id={id} />; break;
    case 'ask': page = <AskPage />; break;
    case 'chat': page = <ChatPage id={id} />; break;
    case 'engagement': page=<RecipesPage/>; break;
    case 'email': page = <EmailPage id={id} />; break;
    case 'whatsapp': page = <WhatsappPage id={id} />; break;
    case 'scan': page = <ScanPage id={id} />; break;
    case 'assumptions': page = <AssumptionsPage />; break;
    case 'tasks': page = <TasksPage projectId={id} taskId={tab} />; break;
    case 'maintenance': page = <TasksPage only="maintenance" />; break;
    case 'tenant-projects': page = <TasksPage only="tenant" />; break;
    case 'projects': page = <Redirect to="/tasks" />; break; // the old projects list (F-366)
    case 'project': page = <ProjectPage key={id} id={id} tab={tab} />; break;
    case 'portfolio': page = <PortfolioPage tab={id} />; break;
    case 'owners': page = <OwnersPage section={id} />; break;
    case 'property': page = <PropertyPage key={id} id={id} tab={tab} />; break;
    case 'entity': page = <EntityPage id={id} />; break;
    case 'lists': page = <ListsPage id={id} />; break;
    case 'contacts': page = <ContactsPage initialTab="contacts" />; break;
    case 'companies': page = <ContactsPage initialTab="companies" />; break;
    case 'contact': page = <ContactPage key={id} id={id} tab={tab} />; break;
    case 'company': page = <CompanyPage key={id} id={id} tab={tab} />; break;
    case 'growth': page=<Investor/>; break;
    case 'finance': page = <FinancePage tab={id} />; break;
    case 'dashboards': page = id === 'finance' ? <Redirect to="/finance" /> : <DashboardsPage id={id} />; break; // Finance › Overview took that one in
    case 'reports': page = <ReportBuilderPage id={id} />; break;
    case 'calls': page = <CallsInboxPage id={id} />; break;
    case 'history': page = id === 'logs' ? <LogsPage /> : <HistoryPage />; break;
    case 'statement': page = <StatementPage id={id} />; break;
    case 'settings': page = <SettingsPage section={id} />; break;
    case '': case 'today': case undefined: page = <TodayPage />; break;
    default: page = <PageNotFound />;
  }
  const here = pageKey(route);
  for (const k of pages.current.keys()) if (!withDocked.includes(k)) pages.current.delete(k);
  pages.current.set(here, page);
  const decisions = allowed && session.isOwner && id && (['property','deal','contact','company','project','entity','statement','viewings','calls','tasks'].includes(section) || (section==='recipes' && id==='runs' && tab));
  const bar = sectionBarFor(section, id, { canNavigate: session.canOpen, isOwner: session.status !== 'ready' || session.isAdmin, unused });
  const recordName = names[`${section}/${id}`];
  const crumbs = breadcrumbs(section, id);
  const phoneTitle = recordName?.phone ? recordName.name : crumbs.at(-1)[0];
  if (recordName && section !== 'settings') crumbs[crumbs.length - 1] = [recordName.name, crumbs.at(-1)[1]];
  const pinned = pinFor(session, route, bar);
  const pin = pinned && <StarButton {...pinned} />;
  // On a phone the page's buttons sit in the top bar, and the star joins its menu there.
  const phoneBar = { slot: phoneSlot, pin: pinned && { label: pinned.label, icon: 'star', onClick: pinned.onClick }, setTaken };
  const barContext = bar ? { title: bar.title, tab: bar.page, group: bar.tabs.find((t) => t.active)?.label, infoSlot, actionsSlot } : null;

  return (
    <div className="relative isolate min-h-screen min-h-[100dvh] bg-surface">
      {/* First Tab stop, out of sight until it has the keyboard. The address is a page name here, so it can't be a # link. */}
      <Button variant="primary" className="skip-link no-print" onClick={() => content.current?.focus()}>Skip to content</Button>
      <div aria-hidden="true" className="page-background no-print pointer-events-none fixed inset-x-0 bottom-0 top-[calc(52px+env(safe-area-inset-top))] -z-20 lg:top-0" />
      <DataBackground />
      <aside aria-label="Side menu" className={cx('fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-150 lg:block no-print', sidebarCollapsed ? 'w-[64px]' : 'w-[232px]')}>
        <Sidebar unused={unused} active={active} settings={id} collapsed={sidebarCollapsed} onToggleCollapse={toggleSidebar} onOpenSearch={() => setSearchOpen(true)} onOpenHelp={() => setShortcutsOpen(true)} />
      </aside>
      {/* Solid, and its colour carries on above it, so nothing shows through or over it when the page is pulled down. */}
      <header className="sticky top-0 z-30 border-b border-line bg-menu pt-safe before:absolute before:inset-x-0 before:bottom-full before:h-screen before:bg-menu lg:hidden no-print">
        <div className="flex h-[51px] items-center gap-1 px-3">
          {here === '' ? <span className="pl-1"><Logo small /></span> : <>
            <button type="button" aria-label="Go back" title="Back to the page you were on before" onClick={goBack} className="-ml-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-menu-ink/80 hover:bg-menu-soft"><Glyph name="left" className="!h-5 !w-5" /></button>
            <span className="min-w-0 truncate text-base font-semibold text-menu-ink">{bar?.title || phoneTitle}</span>
          </>}
          <div className="ml-auto flex items-center gap-0.5">
            {!taken && pin}
            <SidebarWorkspaceCard top />
            <button
              type="button"
              data-tour="search-mobile"
              onClick={() => setSearchOpen(true)}
              aria-expanded={searchOpen}
              aria-haspopup="dialog"
              aria-label="Search"
              className={cx('flex h-9 w-9 items-center justify-center rounded-lg hover:bg-menu-soft', keptSearch ? 'text-menu-key' : 'text-menu-ink/80')}
            >
              <Glyph name="search" className="h-[18px] w-[18px]" />
            </button>
            <span ref={setPhoneSlot} className="flex items-center gap-0.5 empty:hidden" />
            <NotificationBellButton mobile />
          </div>
        </div>
      </header>
      {menuOpen && <MobileMenu unused={unused} active={active} close={() => setMenuOpen(false)} onOpenHelp={() => setShortcutsOpen(true)} onOpenSearch={() => setSearchOpen(true)} />}
      {session.isOwner && session.can('recipes') && session.status==="ready" && <Countdowns key={session.me?.user?.id}/>}
      <main ref={content} tabIndex={-1} className={cx('main-mobile-pad relative outline-none transition-[margin-left] duration-150', sidebarCollapsed ? 'lg:ml-[64px]' : 'lg:ml-[232px]')}>
        <PageBar bar={bar} crumbs={crumbs} tile={active} pin={pin} setInfoSlot={setInfoSlot} setActionsSlot={setActionsSlot} />
        {/* Every page uses the full width (F-258). */}
        <div className="page-space w-full px-3 py-3 sm:px-5 lg:py-4">
          <AppStatusBar />
          {server.status === 'error' && <div role="alert" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">Deals could not be saved. {server.error}</div>}
          {/* The page, and behind it any page with a window folded beside Ask (F-562). */}
          {[...new Set([here, ...withDocked])].filter((k) => k === here || pages.current.has(k)).sort().map((k) => (
            <div key={k} hidden={k !== here}>
              <PageOwner.Provider value={k}>
                <PageErrorBoundary resetKey={k === here ? route.join('/') : k}>
                  <RecordNameContext.Provider value={tellName}><SectionBarContext.Provider value={k === here ? barContext : null}><TopActionsContext.Provider value={k === here ? actionsSlot : null}><PhoneBarContext.Provider value={k === here ? phoneBar : null}>
                    {k === here && decisions && <Suspense fallback={null}><RecordDecisions recordPath={section==='recipes' ? '/recipes/runs/'+tab : '/'+section+'/'+id}/></Suspense>}
                    <Suspense fallback={<PageLoading />}>{k === here ? page : pages.current.get(k)}</Suspense>
                  </PhoneBarContext.Provider></TopActionsContext.Provider></SectionBarContext.Provider></RecordNameContext.Provider>
                </PageErrorBoundary>
              </PageOwner.Provider>
            </div>
          ))}
          {['deal', 'areas'].includes(section) && (
            <footer className="mt-4 text-2xs leading-snug text-muted no-print">
              Sold prices: HM Land Registry, © Crown copyright, OGL v3.0. Postcodes: postcodes.io. Estimates for screening, not financial or tax advice.
            </footer>
          )}
        </div>
      </main>
      <MobileBottomNav active={active} onOpenMore={() => setMenuOpen(true)} />
      {section !== 'chat' && session.canOpen('chat') && <Suspense fallback={null}><ChatLauncher hideOnPhone={section === 'email' && !!id} /></Suspense>}
      <Suspense fallback={null}><FeedbackTab route={route} /></Suspense>
      <NotificationCenterPanel />
      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} section={section} />
    </div>
  );
}

export default function App() {
  return (
    <StoreProvider>
      <SessionProvider>
        <NotificationCenterProvider>
          <ConfirmProvider>
            <WalkthroughProvider>
              <Shell />
              <OneShotHost />
              <DirectCallHost />
            </WalkthroughProvider>
          </ConfirmProvider>
        </NotificationCenterProvider>
      </SessionProvider>
    </StoreProvider>
  );
}
