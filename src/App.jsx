import {ImportantContacts} from './os/components/ImportantContacts.jsx';
import DataBackground from './components/DataBackground.jsx';
import { applyAppearance, savedAppearance } from './lib/appearance.js';
import Countdowns from './os/components/Countdowns.jsx';
import MaestroPortrait from './os/components/MaestroPortrait.jsx';
import { Component, Fragment, Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './os/api.js';
import { createPortal } from 'react-dom';
import { settingsNavigation, settingsParent, settingsSection } from './lib/settingsMenu.js';

import { SettingsResults, useSettingsSearch } from './os/components/SettingsSearch.jsx';
import { goBack, navigate } from './router.js';
import { rememberSearch, useLastSearch } from './lib/lastSearch.js';
import ObjectActions from './os/components/ObjectActions.jsx';
import { openFile } from './os/api.js';
import { StoreProvider, useStore } from './state/store.jsx';
import { useRoute } from './router.js';
import { useDialogFocus } from './lib/dialogFocus.js';
import { RecordTile, hasTile, Button, EmptyState, cx, IconButton, Heading, Glyph, tabClass, useTabInView, Tooltip } from './components/ui.jsx';
import { PageOwner, usePagesWithDocked } from './lib/dockedModals.js';
import { ConfirmProvider } from './os/ConfirmDialog.jsx';
import { DirectCallHost } from './os/components/DirectCall.jsx';
import { OneShotHost } from './os/components/OneShotChooser.jsx';
import { SessionProvider, useSession } from './os/session.jsx';
import { useVersion } from './os/useVersion.js';
import { useLiveEvents } from './os/liveEvents.js';
import AppStatusBar from './os/components/AppStatusBar.jsx';
import { WalkthroughProvider } from './os/components/Walkthrough.jsx';
import { logEvent } from './os/appLog.js';
import { AccountMenu } from './os/Account.jsx';
import { InboxProvider, useInboxCounts } from './os/inboxCounts.js';
import { useUnusedPages } from './os/pagesInUse.js';
import { ActionsMenu, PhoneBarContext, TopActionsContext, RecordNameContext, SectionBarContext, SignInLink, SkeletonCards, SkeletonList } from './os/components.jsx';
import { sectionBarFor } from './lib/sectionNav.js';
import { FINANCE_TABS, findSection } from './lib/pageSections.js';
import { DESTINATIONS, activeTab, menuPage } from './lib/destinations.js';
import { inWorkspace, mobileDefaults, showTool } from './lib/workspaceFocus.js';
import { MAX_MOBILE_NAV_ITEMS, MOBILE_NAV_BY_ID, resolveMobileNavIds } from './lib/mobileNav.js';
import {
  readLocalSidebarNav,
  resolveVisibleSidebarEntries,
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
const EditMenuModal = lazy(() => import('./os/components/EditMenuModal.jsx'));
const AdvancedSearchModal = lazy(() => import('./os/components/AdvancedSearchModal.jsx'));
const RecordSearchModal = lazy(() => import('./os/components/RecordSearchModal.jsx'));
const ShortcutsModal = lazy(() => import('./os/components/ShortcutsModal.jsx'));
const AgentsPage = lazy(()=>import('./os/pages/AgentsSettings.jsx'));
const MaestroVoiceModal = lazy(() => import('./os/components/MaestroVoiceModal.jsx'));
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
const TenantsPage = lazy(() => import('./os/pages/TenantsPage.jsx'));
const ViewingsPage = lazy(() => import('./os/pages/ViewingsPage.jsx'));
const TasksPage = lazy(() => import('./os/pages/TasksPage.jsx'));
const ProjectPage = lazy(() => import('./os/pages/ProjectPage.jsx'));
const FinancePage = lazy(() => import('./os/pages/FinancePage.jsx'));
const DashboardsPage = lazy(() => import('./os/pages/DashboardsPage.jsx'));
const ReportBuilderPage = lazy(() => import('./os/pages/ReportBuilderPage.jsx'));
const CallsInboxPage = lazy(() => import('./os/pages/CallsInboxPage.jsx'));
const ChangelogPage = lazy(() => import('./os/pages/ChangelogPage.jsx'));
const HistoryPage = lazy(() => import('./os/pages/HistoryPage.jsx'));
const LogsPage = lazy(() => import('./os/pages/LogsPage.jsx'));
const InvoicePage = lazy(() => import('./os/pages/InvoicePage.jsx'));
const StatementPage = lazy(() => import('./os/pages/StatementsPage.jsx'));
const SettingsPage = lazy(() => import('./os/pages/SettingsPage.jsx'));
const LenderPackPage = lazy(() => import('./os/pages/LenderPackPage.jsx'));
const LenderFigures = lazy(() => import('./os/pages/LendingPage.jsx'));
const RentsPage = lazy(() => import('./os/pages/RentsPage.jsx'));
const StrategyPage = lazy(() => import('./os/strategy/StrategyPage.jsx'));
const RentalRulesPage = lazy(() => import('./os/pages/RentalRulesPage.jsx'));
const AskPage = lazy(() => import('./os/pages/AssistantPage.jsx'));
const ChatPage = lazy(() => import('./os/pages/ChatPage.jsx'));
const UnifiedInbox = lazy(() => import('./os/pages/UnifiedInbox.jsx'));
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
const QueuePage = lazy(() => import('./os/pages/QueuePage.jsx'));
const UiGalleryPage = lazy(() => import('./os/pages/UiGalleryPage.jsx'));
const RecipesPage = lazy(() => import('./os/pages/RecipesPage.jsx'));

const PREFETCH_PAGE = {
  today: () => import('./os/pages/TodayPage.jsx'),
  dashboards: () => import('./os/pages/DashboardsPage.jsx'),
  inbox: () => import('./os/pages/UnifiedInbox.jsx'),
  email: () => import('./os/pages/EmailPage.jsx'),
  whatsapp: () => import('./os/pages/WhatsappPage.jsx'),
  calls: () => import('./os/pages/CallsInboxPage.jsx'),
  viewings: () => import('./os/pages/ViewingsPage.jsx'),
  portfolio: () => import('./os/pages/PortfolioPage.jsx'),
  deals: () => import('./pages/InboxPage.jsx'),
  'deal-inbox': () => import('./pages/DealInbox.jsx'),
  projects: () => import('./os/pages/ProjectsPage.jsx'),
  finance: () => import('./os/pages/FinancePage.jsx'),
  contacts: () => import('./os/pages/ContactsPage.jsx'),
  companies: () => import('./os/pages/ContactsPage.jsx'),
  recipes: () => import('./os/pages/RecipesPage.jsx'),
  queue: () => import('./os/pages/QueuePage.jsx'),
  settings: () => import('./os/pages/SettingsPage.jsx'),
};
const prefetched = new Set();
function prefetchRoute(id) {
  const load = PREFETCH_PAGE[id];
  if (!load || prefetched.has(id)) return;
  prefetched.add(id);
  load().catch(() => prefetched.delete(id));
}

const icon = (d) => (
  <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);

const RecordDecisions = lazy(() => import('./os/components/CallsInbox.jsx').then(m=>({default:m.PendingApprovalsStrip})));
const NAV = [
  { id: 'today', label: 'Today', href: '#/', icon: icon(<path d="M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z" />) },
  { id: 'dashboards', label: 'Reports', href: '#/dashboards', icon: icon(<><rect x="3" y="3" width="7" height="9" rx="1.5" /><rect x="14" y="3" width="7" height="5" rx="1.5" /><rect x="14" y="12" width="7" height="9" rx="1.5" /><rect x="3" y="16" width="7" height="5" rx="1.5" /></>) },
  { id: 'reports', label: 'Reports', href: '#/reports', icon: icon(<><path d="M3 3v18h18" /><rect x="7" y="12" width="3" height="6" rx="0.5" /><rect x="12" y="8" width="3" height="10" rx="0.5" /><rect x="17" y="5" width="3" height="13" rx="0.5" /></>) },
  { id: 'calls', label: 'Calls & SMS', href: '#/calls', icon: icon(<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />) },
  { id: 'history', label: 'History', href: '#/history', icon: icon(<><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /><path d="M12 7v5l3 2" /></>) },
  { id: 'deal-inbox', label: 'Opportunities', href: '#/deal-inbox', icon: icon(<><path d="M3 12h4l2 3h6l2-3h4" /><path d="M5.4 5h13.2a2 2 0 0 1 2 1.7L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6l1.4-5.3A2 2 0 0 1 5.4 5Z" /></>) },
  { id: 'deals', label: 'Deals', href: '#/deals', icon: icon(<path d="M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z" />) },
  { id: 'areas', label: 'Research', href: '#/areas', icon: icon(<><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z" /><circle cx="12" cy="11" r="2.2" /></>) },
  { id: 'rents', label: 'Rents', href: '#/rents', icon: icon(<><path d="M3 10.5 12 3l9 7.5" /><path d="M5 10v10h14V10" /><path d="M9.5 15h5M12 12.5v5" /></>) },
  { id: 'rental-rules', label: 'Rental rules', href: '#/rental-rules', icon: icon(<><path d="M12 4v16M7 20h10M5 7h14" /><path d="M5 7l-2.5 6h5L5 7ZM19 7l-2.5 6h5L19 7Z" /></>) },
  { id: 'viewings', label: 'Calendar', href: '#/viewings', icon: icon(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M8 2v4M16 2v4M3 10h18" /><path d="m9 15 2 2 4-4" /></>) },
  { id: 'projects', label: 'Projects & tasks', href: '#/tasks', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></>) },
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
  { id: 'finance-borrowing', label: 'Borrowing', href: '#/finance/borrowing', icon: icon(<><path d="M3 9 12 4l9 5H3ZM5 9v8M10 9v8M14 9v8M19 9v8M3 20h18" /></>) },
  { id: 'finance-invoices', label: 'Invoices', href: '#/finance/invoices', icon: icon(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" /><path d="M9 8h6M9 12h6" /></>) },
  { id: 'finance-suppliers', label: 'Rent', href: '#/finance/rent-ledger', icon: icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 5h5v7l-1.5-1-1.5 1-2-1" /></>) },
  { id: 'owners', label: 'Owners', href: '#/owners', icon: icon(<><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M16 7l3 3" /></>) },
  { id: 'recipes', label: 'Recipes', href: '#/recipes', icon: icon(<><circle cx="6" cy="6" r="2.5" /><circle cx="18" cy="6" r="2.5" /><circle cx="12" cy="18" r="2.5" /><path d="M8.5 6h7M7.5 8l3.5 7.5M16.5 8l-3.5 7.5" /></>) },
  { id: 'one-shots', label: 'One-shots', href: '#/recipes/one-shots', icon: icon(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>) },
  { id: 'workshop', label: 'Agents', href: '#/workshop', icon: <Glyph name="people" /> },
  { id: 'tables', label: 'Tables', href: '#/recipes/tables', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 9.5h18M3 14.5h18M9 9.5V20" /></>) },
  { id: 'data-automation', label: 'Data automation', href: '#/recipes/data', icon: icon(<><ellipse cx="12" cy="5.5" rx="7.5" ry="2.5" /><path d="M4.5 5.5v13c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5v-13M4.5 12c0 1.4 3.4 2.5 7.5 2.5s7.5-1.1 7.5-2.5" /></>) },
  { id: 'queue', label: 'Scheduled', href: '#/queue', icon: icon(<><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>) },
  { id: 'settings', label: 'Settings', href: '#/settings', icon: icon(<><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></>) },
];

const SECTION_NAV = {
  'buy-box': 'deals', workflows: 'settings', recipes: 'recipes', queue: 'queue', call: 'one-shots', calls: 'calls', deal: 'deals', deals: 'deals', 'deal-inbox': 'deal-inbox', viewings: 'viewings', owners: 'owners', calendar: 'viewings', areas: 'areas', rents: 'rents', 'rental-rules': 'rental-rules', outreach: 'deals', assumptions: 'deals',
  project: 'projects', projects: 'projects', tasks: 'projects', maintenance: 'maintenance', 'tenant-projects': 'tenant-projects',
  portfolio: 'portfolio', strategy: 'strategy', property: 'portfolio', entity: 'owners',
  lists: 'lists', contacts: 'contacts', contact: 'contacts', companies: 'companies', company: 'companies', engagement:'engagement',
  growth:'growth', 'lender-pack': 'finance-borrowing', finance: 'finance', statement: 'finance-suppliers', invoice: 'finance-invoices', dashboards: 'dashboards', reports: 'reports', history: 'history', settings: 'settings', ask: 'ask', chat: 'chat', workshop: 'workshop', inbox: 'email', email: 'email', whatsapp: 'whatsapp', scan: 'scan',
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
  Home: '#/', Inbox: '#/inbox', Portfolio: '#/portfolio', Work: '#/tasks', Finance: '#/finance',
  Opportunities:'#/deal-inbox', Deals: '#/deals', Contacts: '#/contacts', Automations: '#/recipes', Data: '#/recipes/tables', Ask: '#/chat', System: '#/settings',
};
const BREADCRUMB_LABELS = {
  '': ['Home', 'Today'],
  today: ['Home', 'Today'],
  changelog: ['Home', 'Changelog'],
  history: ['Home', 'History'],
  email: ['Inbox', 'Email'],
  whatsapp: ['Inbox', 'WhatsApp'],
  calls: ['Inbox','Calls & SMS'],
  scan: ['Inbox', 'Scans'],
  portfolio: ['Portfolio', 'Properties'],
  property: ['Portfolio', 'Properties', 'Property'],
  entity: ['Portfolio', 'Owners', 'Entity'],
  owners: ['Portfolio', 'Owners'],
  deals: ['Deals', 'Pipeline'],
  deal: ['Deals', 'Pipeline', 'Deal'],
  'deal-inbox': ['Home', 'Opportunities'],
  'buy-box': ['Deals', 'Buy box'],
  assumptions: ['Deals', 'Assumptions'],
  outreach: ['Deals', 'Outreach'],
  areas: ['Opportunities', 'Area finder'],
  rents: ['Opportunities', 'Rents'],
  'rental-rules': ['Portfolio', 'Rental rules'],
  strategy: ['Portfolio', 'Strategy'],
  tasks: ['Work', 'Projects & tasks'],
  maintenance: ['Work', 'Maintenance projects'],
  'tenant-projects': ['Work', 'Tenant projects'],
  project: ['Work', 'Projects & tasks', 'Project'],
  viewings: ['Home', 'Calendar'],
  calendar: ['Home', 'Calendar'],
  queue: ['Automations','Scheduled'],
  workshop: ['Automations','Agents'],
  recipes: ['Automations', 'Recipes'],
  tables: ['Automations', 'Tables'],
  data: ['Automations', 'Data automation'],
  engagement: ['Automations', 'Engagement'],
  'one-shots': ['Automations', 'One-shots'],
  call: ['Automations', 'One-shots'],
  finance: ['Finance', 'Overview'],
  statement: ['Finance', 'Agents', 'Statement'],
  invoice: ['Finance', 'Invoices', 'Invoice'],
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
  Today: '#/', Dashboards: '#/dashboards', Reports: '#/reports', Calls: '#/calls', History: '#/history',
  Pipeline: '#/deals', Opportunities: '#/deal-inbox', Calendar: '#/viewings', 'Buy box': '#/buy-box', 'Area finder': '#/areas',
  Rents: '#/rents', 'Rental rules': '#/rental-rules', Strategy: '#/strategy', Outreach: '#/outreach', Assumptions: '#/buy-box', 'Projects & tasks': '#/tasks', 'Maintenance projects': '#/maintenance', 'Tenant projects': '#/tenant-projects', 'Smart lists': '#/lists',
  'Properties': '#/portfolio', Recipes: '#/recipes', 'One-shots': '#/recipes/one-shots', Tables: '#/recipes/tables', 'Data automation': '#/recipes/data', Engagement: '#/engagement', Overview: '#/finance',
  'Capital and growth': '#/growth', Agents: '#/finance/suppliers', Invoices: '#/finance/invoices', Borrowing: '#/finance/borrowing', Owners: '#/owners', People: '#/contacts', Companies: '#/companies', Email: '#/email', Chat: '#/chat',
  'Search documents': '#/ask', Settings: '#/settings',
};
/** @returns {Array<[string, string]>} breadcrumb labels with links for a route */
function breadcrumbs(section, id) {
  if (section === 'finance') {
    const { tab, section: sub } = findSection(FINANCE_TABS, id);
    const base = [['Finance', '#/finance'], [tab.label, tab.id === 'overview' ? '#/finance' : `#/finance/${tab.id}`]];
    if (tab.id === 'reports') {
      const subId = sub || (['pnl', 'cashflow', 'balance-sheet'].includes(id) ? id : 'pnl');
      const found = tab.sections.find((s) => s.id === subId);
      if (found) base.push([found.label, `#/finance/${found.id}`]);
    }
    return base;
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
      {version && <a href="#/changelog" title="Changelog" className="tabular-nums hover:text-ink hover:underline">v{version}</a>}
    </div>
  );
}

/** Whose figures the app shows: everyone, one owner or one property. `top` is the house icon in the phone's top bar (F-368). */
function SidebarWorkspaceCard({ onNavigate, top }) {
  const session = useSession();
  const version = useVersion();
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
      {!top && version && (
        <a
          href="#/changelog"
          title="Changelog"
          className="mb-1 block px-1 py-1 text-2xs leading-4 tabular-nums text-menu-ink/80 transition hover:text-menu-ink hover:underline"
        >
          v{version}
        </a>
      )}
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

/** One icon in the row at the foot of the sidebar. The name shows on hover and to screen readers. */
function SidebarIcon({ label, href, on, onClick, children }) {
  const Tag = href ? 'a' : 'button';
  return (
    <Tooltip content={label} side="top" className="flex-1">
      <Tag href={href} type={href ? undefined : 'button'} aria-label={label} aria-current={on ? 'page' : undefined} onClick={onClick}
        className={cx('flex h-8 w-full items-center justify-center rounded-lg transition', on && !['Settings','History'].includes(label) ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/70 hover:bg-menu-soft hover:text-menu-ink')}>
        {children}
      </Tag>
    </Tooltip>
  );
}

/** Swaps light and dark, on this device. */
function DarkModeIcon() {
  const isDark = () => document.documentElement.dataset.theme === 'dark';
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const sync = () => setDark(isDark());
    sync();
    window.addEventListener('nectar:appearance', sync);
    return () => window.removeEventListener('nectar:appearance', sync);
  }, []);
  const swap = () => {
    applyAppearance({ ...savedAppearance(), mode: dark ? 'light' : 'dark' });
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
  const active = !section && session.isAdmin ? 'overview' : settingsSection(section, session.status !== 'ready' || session.isAdmin);
  const row = 'flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium transition';
  const current = useRef(null);
  const groups = settingsNavigation(session.status !== 'ready' || session.isAdmin);
  const parent = settingsParent(active);
  const mine = groups.find((g) => g.items.some((s) => s.id === parent))?.label;
  const [open, setOpen] = useState(null); // a heading opened to look inside; the one you are in is always open
  const search = useSettingsSearch({ dark: true });
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  return (
    <nav aria-label="Settings" className="flex min-h-0 flex-1 flex-col pt-1">
      <a href="#/" className={cx(row, 'mb-2 text-menu-ink/80 hover:bg-menu-soft hover:text-menu-ink')}><Glyph name="left" />Back</a>
      <div className="mb-2.5 px-0.5">{search.box}</div>
      {session.isAdmin && <a href="#/settings" aria-current={active==='overview'?'page':undefined} className={cx(row,'mb-1 text-menu-ink hover:bg-menu-soft',active==='overview'&&'bg-menu-soft')}>Overview</a>}
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto">
      {search.results ? <SettingsResults dark results={search.results} query={search.query} active={active} /> : groups.map((g) => (
        <div key={g.label} role="group" aria-label={g.label} className="mb-1 flex flex-col gap-0.5">
          <button type="button" aria-expanded={g.label === mine || g.label === open} disabled={g.label === mine} onClick={() => setOpen(open === g.label ? null : g.label)}
            className={cx(row, 'text-left text-menu-ink enabled:hover:bg-menu-soft')}>
            <span className="min-w-0 flex-1 truncate">{g.label}</span>{g.label !== mine && <Glyph name={open === g.label ? 'down' : 'right'} className="!h-3 !w-3 text-menu-ink/70" />}
          </button>
          {(g.label === mine || g.label === open) && g.items.map((s) => (
            <a key={s.id} ref={parent === s.id ? current : undefined} href={`#/settings/${s.id}`} aria-current={parent === s.id ? 'page' : undefined}
              className={cx(row, 'ml-2.5', parent === s.id ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/80 hover:bg-menu-soft hover:text-menu-ink', 'scroll-my-2')}>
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
const menuTints = ['bg-sky-100 text-sky-800', 'bg-violet-100 text-violet-800', 'bg-amber-100 text-amber-900', 'bg-emerald-100 text-emerald-800', 'bg-indigo-100 text-indigo-800'];
const MenuPicture = ({ nav }) => (
  ['settings','history'].includes(nav.id)
    ? <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center text-menu-ink/70 [&_svg]:h-3.5 [&_svg]:w-3.5">{nav.icon}</span>
    : nav.id==='recipes' ? <span className="inline-flex rounded-md bg-brand-soft p-0.5 text-brand [&_svg]:h-3.5 [&_svg]:w-3.5">{nav.icon}</span>
    : hasTile(nav.id)
      ? <RecordTile kind={nav.id} />
      : <span className={cx('inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] [&_svg]:h-3.5 [&_svg]:w-3.5', menuTints[Array.from(nav.id || nav.label || '').reduce((n, ch) => n + ch.charCodeAt(0), 0) % menuTints.length])}>{nav.icon}</span>
);

function Sidebar({ unused, active: here, settings, onNavigate, onOpenSearch, onOpenVoice, onOpenHelp, collapsed = false, onToggleCollapse }) {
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
  const { mail, phone } = useInboxCounts();
  const waiting = { email: mail.data?.open || 0, calls: phone.data?.unread || 0 };
  const badges = { 'deal-inbox': badge, deals: chip(openDeals, 'Open deals past Lead'), email: chip(waiting.email, 'Emails to do'), calls: chip(waiting.calls, 'Unread calls') };
  const leave = () => { setMenu(null); onNavigate?.(); };
  const row = (on) => cx('relative flex items-center rounded-lg text-sm font-medium transition',
    collapsed ? 'justify-center p-2' : 'gap-2.5 px-2 py-1.5',
    on ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/80 hover:bg-menu-soft/70 hover:text-menu-ink');
  const expandIcon = (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0 text-menu-ink/50" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </svg>
  );
  const item = (n) => (
    <a key={n.id} href={n.href} title={n.label} aria-label={n.label} onClick={leave} onPointerEnter={() => prefetchRoute(n.id)} onFocus={() => prefetchRoute(n.id)} aria-current={active === n.id ? 'page' : undefined} className={row(active === n.id)}>
      <MenuPicture nav={n} />
      {!collapsed && <span className="min-w-0 flex-1 truncate">{n.label}</span>}
      {!collapsed && n.id === 'strategy' && expandIcon}
      {badges[n.id]}
    </a>
  );
  const flyoutRow = (on) => cx('relative flex items-center rounded-lg text-sm font-medium transition gap-2.5 px-2.5 py-1.5 min-h-[32px]',
    on ? 'bg-menu-soft text-menu-ink lg:bg-paper lg:text-ink' : 'text-menu-ink/80 hover:bg-menu-soft/70 hover:text-menu-ink lg:text-ink/85 lg:hover:bg-paper lg:hover:text-ink');
  const flyoutItem = (n) => (
    <a key={n.id} href={n.href} title={n.label} aria-label={n.label} onClick={leave} onPointerEnter={() => prefetchRoute(n.id)} onFocus={() => prefetchRoute(n.id)} aria-current={active === n.id ? 'page' : undefined} className={flyoutRow(active === n.id)}>
      <MenuPicture nav={n} />
      <span className="min-w-0 flex-1 truncate">{n.label}</span>
      {n.id === 'strategy' && expandIcon}
      {badges[n.id]}
    </a>
  );
  const byId = Object.fromEntries(NAV.map((n) => [n.id, n]));
  const sidebarPref = session.preferences?.sidebarNav ?? localNav;
  const entries = resolveVisibleSidebarEntries(DESTINATIONS, byId, sidebarPref, id => session.canOpen(id) && (id==='workshop' ? showTool(session.preferences,id,active) : inWorkspace(session.preferences?.workspaceFocus, id)));
  return (
    <div className={cx('flex h-full flex-col gap-2 border-r border-line bg-menu py-2.5', collapsed ? 'px-1.5' : 'px-2.5')}>
      <div className={cx('flex items-center gap-0.5', collapsed ? 'flex-col justify-center' : 'pl-1.5')}>
        {!collapsed && <Logo small />}
        {!collapsed && <span className="flex-1" />}
        {onToggleCollapse && (
          <span className={cx('flex shrink-0', collapsed ? 'w-full' : 'w-8')}>
            <SidebarIcon label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={onToggleCollapse}>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" className="h-4 w-4" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="2"/><path d="M6 1v14M8 5h5M8 8h5M8 11h3"/></svg>
            </SidebarIcon>
          </span>
        )}
        {!collapsed && <QuickCreateMenu />}
      </div>
      {!collapsed && <div data-tour="search"><SearchTrigger onOpen={onOpenSearch} onOpenVoice={onOpenVoice} showVoice={session.status === 'ready' && session.isOwner && session.canOpen('chat')} /></div>}
      {here === 'settings' && !collapsed ? <SettingsMenu section={settings} /> : <nav aria-label="Main" className="no-scrollbar flex flex-1 flex-col gap-0.5 overflow-y-auto py-1">
        {entries.map((entry, index) => {
          if (entry.kind === 'item') return item(byId[entry.id]);
          const links = inUse(entry.items.map((it) => byId[it.id]).filter(Boolean), unused, active).flat(); // empty ones last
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
                // Not onMouseEnter: React misses it when what the pointer was on has just gone, such as a menu that closed.
                onMouseOver={(e) => { if (links.length > 1 && !e.currentTarget.contains(e.relatedTarget) && window.matchMedia('(hover: hover)').matches) show(e.currentTarget); }}
                className={cx('flex w-full items-center rounded-lg text-sm font-medium transition',
                  on ? 'bg-menu-soft text-menu-ink' : cx('text-menu-ink/80 hover:bg-menu-soft/70 hover:text-menu-ink', expanded && 'bg-menu-soft/70'))}
              >
                {/* The parent opens its first page (F-260); the arrow shows the rest of the group, if there is any. */}
                <a
                  href={links[0].id==='email'?'#/inbox':links[0].href}
                  title={entry.groupLabel}
                  aria-label={entry.groupLabel}
                  aria-haspopup={links.length > 1 || undefined}
                  onClick={() => { setMenu(null); onNavigate?.(); }}
                  aria-current={on ? 'true' : undefined}
                  className={cx('flex min-w-0 flex-1 items-center', collapsed ? 'justify-center p-2' : 'gap-2.5 py-1.5 pl-2 pr-1')}
                >
                  <MenuPicture nav={links[0]} />
                  {!collapsed && <span className="truncate">{entry.groupLabel}</span>}
                  {entry.groupLabel === 'Opportunities' && badge}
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
                  className={cx('pl-3 lg:anim-pop lg:fixed lg:top-[var(--menu-y)] lg:z-50 lg:w-56 lg:rounded-xl lg:border lg:border-line lg:bg-elevated lg:p-1.5 lg:shadow-float', collapsed ? 'lg:left-[60px]' : 'lg:left-[222px]')}
                >
                  {links.map(flyoutItem)}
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
          {!collapsed && session.isAdmin && <SidebarIcon label="History" href={byId.history.href} on={active === 'history'} onClick={leave}><MenuPicture nav={byId.history} /></SidebarIcon>}
          {!collapsed && <span data-tour="help" className="flex flex-1"><SidebarIcon label="Help and feedback" onClick={onOpenHelp}><Glyph name="help" className="h-4 w-4" /></SidebarIcon></span>}
          <DarkModeIcon />
          {!collapsed && <SidebarIcon label="Edit menu" onClick={() => { setMenu(null); setEditOpen(true); }}>
            {icon(<><path d="M12 20h9" /><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" /></>)}
          </SidebarIcon>}
          <SidebarIcon label="Settings" href={byId.settings.href} on={active === 'settings'} onClick={leave}><MenuPicture nav={byId.settings} /></SidebarIcon>
        </div>
      </div>
      {editOpen && <Suspense fallback={null}><EditMenuModal
        onClose={() => setEditOpen(false)}
        byId={byId}
        currentPref={sidebarPref}
        onSaved={(nextPref) => setLocalNav(nextPref)}
      /></Suspense>}
    </div>
  );
}

function SearchTrigger({ onOpen, onOpenVoice, showVoice = false }) {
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
      {showVoice && <Tooltip content="Ask Property Maestro" side="bottom">
        <button type="button" data-tour="voice-maestro" aria-label="Ask Property Maestro" onClick={() => window.dispatchEvent(new Event('nectar:toggle-chat'))}
          className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-menu-ink/15 bg-black text-menu-ink/75">
          <MaestroPortrait />
        </button>
      </Tooltip>}
      {kept && <Tooltip content="Back to your search" side="bottom">
        <button type="button" aria-label="Back to your search" onClick={() => window.dispatchEvent(new Event('nectar:advanced-search'))}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-menu-key hover:bg-menu-soft"><Glyph name="filter" /></button>
      </Tooltip>}
    </div>
  );
}

function CommandPalette({ open, onClose }) {
  const session = useSession();
  const kept = useLastSearch();
  const [advanced, setAdvanced] = useState(null); // { query }
  useEffect(() => {
    const onOpenAdvanced = () => {
      onClose?.();
      setAdvanced({ query: "" });
    };
    window.addEventListener("nectar:advanced-search", onOpenAdvanced);
    return () => window.removeEventListener("nectar:advanced-search", onOpenAdvanced);
  }, [onClose]);
  const goAdvanced = (r, search) => {
    setAdvanced(null);
    rememberSearch(search, r.googleId || r.path.startsWith("file/") ? null : r.path);
    if (r.googleId) window.open(`https://drive.google.com/file/d/${r.googleId}/view`, "_blank", "noopener");
    else if (r.path.startsWith("file/")) openFile(`/api/attachments/${r.path}`);
    else navigate(r.path);
  };
  return (
    <>
      {open && (
        <Suspense fallback={null}>
          <RecordSearchModal
            key={[session.status, session.me?.user?.id, session.entityId].join("/")}
            open={open}
            onClose={onClose}
            nav={NAV}
            quickCreateItems={QUICK_CREATE_ITEMS}
            createHints={CREATE_HINTS}
            offers={offers}
            onOpenAdvanced={(query = "") => { onClose?.(); setAdvanced({ query }); }}
          />
        </Suspense>
      )}
      {advanced && (
        <Suspense fallback={null}>
          <AdvancedSearchModal
            initialQuery={advanced.query}
            initial={advanced.query ? null : kept}
            onClose={() => setAdvanced(null)}
            onSelect={goAdvanced}
          />
        </Suspense>
      )}
    </>
  );
}

/** Is a shortcut (`nav`: the menu page it uses) any use to this person? */
const offers = (session, item) => session.status !== 'ready'
  || ((!item.nav || session.canOpen(item.nav)) && (!item.ownerOnly || session.isOwner) && (!item.admin || session.isAdmin));

// Each opens its page with the form for a new one already up (F-494). Scan and report are forms themselves.
const CREATE_HINTS = { call: 'AI script or one-shot automation', report: 'Charts, tables and pivots', recipe: 'Automated steps or sequence' };
const QUICK_CREATE_ITEMS = [
  { id: 'email', label: 'New email', href: '#/email?compose=1', nav: 'email', icon: icon(<><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>) },
  { id: 'whatsapp', label: 'New WhatsApp', href: '#/whatsapp?compose=1', nav: 'whatsapp', icon: icon(<path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5Z" />) },
  { id: 'sms', label: 'New SMS', href: '#/calls?sms=1', nav: 'calls', icon: icon(<><path d="M4 5h16v11H9l-5 4z" /><path d="M8 9.5h8M8 12.5h5" /></>) },
  { id: 'direct-call', label: 'Direct call', href: '#/calls?call=1', nav: 'calls', icon: icon(<path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3 5.2 2 2 0 0 1 5 3h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.4 2.1L9 11a16 16 0 0 0 4 4l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.7 2.9Z" />) },
  { id: 'ai-call', label: 'AI call', href: '#/call', nav: 'calls', icon: icon(<><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" /></>) },
  { id: 'scan', label: 'New scan', href: '#/scan', nav: 'scan', icon: icon(<><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></>) },
  { id: 'deal', label: 'New deal', href: '#/deals?new=deal', nav: 'deals', icon: icon(<><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>) },
  { id: 'property', label: 'New property', href: '#/portfolio?new=property', nav: 'portfolio', icon: icon(<path d="M5 20V9l7-5 7 5v11zM10 20v-5h4v5" />) },
  { id: 'viewing', label: 'New event', href: '#/viewings?new=event', nav: 'viewings', icon: icon(<><rect x="3" y="4" width="18" height="17" rx="2" /><path d="M8 2v4M16 2v4M3 10h18" /></>) },
  { id: 'task', label: 'New task', href: '#/tasks?new=task', nav: 'projects', icon: icon(<><path d="m9 11 3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></>) },
  { id: 'project', label: 'New project', href: '#/tasks?new=project', nav: 'projects', icon: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></>) },
  { id: 'contact', label: 'New contact', href: '#/contacts?new=contact', nav: 'contacts', icon: icon(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /></>) },
  { id: 'invoice', label: 'New invoice', href: '#/invoice/new', nav: 'finance-invoices', icon: icon(<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" /><path d="M9 8h6M9 12h6" /></>) },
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
            <span className="inline-flex shrink-0 items-center text-muted [&_svg]:h-3.5 [&_svg]:w-3.5"><MenuPicture nav={item} /></span>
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
  { key: 'i', id: 'deal-inbox', path: '/deal-inbox', label: 'Opportunities' },
  { key: 'c', id: 'viewings', path: '/viewings', label: 'Calendar' },
  { key: 'p', id: 'projects', path: '/tasks', label: 'Projects & tasks' },
  { key: 'o', id: 'portfolio', path: '/portfolio', label: 'Properties' },
  { key: 'f', id: 'finance', path: '/finance', label: 'Finance' },
  { key: 'k', id: 'contacts', path: '/contacts', label: 'Contacts' },
  { key: 'e', id: 'email', path: '/email', label: 'Email' },
  { key: 'v', id: 'calls', path: '/calls', label: 'Calls & SMS' },
  { key: 'r', id: 'recipes', path: '/recipes', label: 'Recipes' },
  { key: 'b', id: 'reports', path: '/reports', label: 'Reports' },
  { key: 'h', id: 'history', path: '/history', label: 'History' },
  { key: 'l', id: 'one-shots', path: '/recipes/one-shots?new=one-shot', label: 'New one-shot' },
  { key: 's', id: 'settings', path: '/settings', label: 'Settings' },
];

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

function PageBar({ bar, crumbs, tile, pin, tabPin, setInfoSlot, setActionsSlot }) {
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
        {!tabbed && pin}

      </div>
      {bar && <Heading as="h1" className="sr-only lg:hidden">{bar.title}</Heading>}
      {tabbed && <div className="flex items-stretch gap-2 px-3 lg:h-full lg:min-w-[7rem] lg:flex-1 lg:px-0">
        <nav ref={strip} aria-label={`Pages in ${bar.title}`} className={cx('no-scrollbar -mb-px flex min-w-0 gap-1 overflow-x-auto', !bar.more.length && 'flex-1')}>
          {bar.tabs.map((t) => <Fragment key={t.href}>{t.pages ? (
            <ActionsMenu key={t.href} label={`${t.label} pages`} items={t.pages.map((p) => ({ label: p.label, selected: p.active, onClick: () => navigate(p.href) }))}
              trigger={({ open, toggle }) => (
                <button type="button" aria-current="page" aria-haspopup="true" aria-expanded={open} onClick={toggle} className={cx(tabClass(true), 'flex items-center gap-1')}>
                  {bar.page === t.label ? t.label : `${t.label}: ${bar.page}`}<Glyph name="down" />
                </button>
              )} />
          ) : (
            <a key={t.href} href={t.href} aria-current={t.active ? 'page' : undefined} className={cx(tabClass(t.active), 'flex items-center')}>{t.label}</a>
          )}{tabPin(t)}</Fragment>)}
        </nav>
        {bar.more.length > 0 && <ActionsMenu label={`More pages in ${bar.title}`} items={bar.more.map((p) => ({ label: p.label, hint: 'Nothing here yet', onClick: () => navigate(p.href) }))}
          trigger={({ open, toggle }) => (
            <button type="button" aria-label={`More pages in ${bar.title}`} aria-haspopup="true" aria-expanded={open} onClick={toggle} className={cx(tabClass(false), 'flex shrink-0 items-center gap-1')}>More<Glyph name="down" /></button>
          )} />}

      </div>}
      <div className="min-w-0 lg:ml-auto lg:flex lg:items-center lg:gap-2">
        <div ref={setActionsSlot} data-tour="section-actions" className="no-scrollbar flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto px-3 pb-2 pt-1 empty:hidden lg:p-0.5" />
        <span className="hidden shrink-0 lg:flex">{extras}<NotificationBellButton /></span>
      </div>
    </div>
  );
}

/** Keeps the page or record you are on in the menu, by the name in its heading. null where there is nothing to pin. */
function pinFor(session, route, bar, tabLabel) {
  if (session.status !== 'ready' || !route[0] || route[0] === 'settings') return null;
  const path = `/${route.filter(Boolean).slice(0, 2).join('/')}`;
  const pinned = pinnedFor(session.preferences?.pinned);
  const on = pinned.some((p) => p.path === path);
  const swap = () => {
    // Contacts and Work are one page with several views, so the page's own name says more than the tab does. One smart list has its own.
    const tab = (route[1] && bar?.ownTabs && document.querySelector('[data-view-name]')?.dataset.viewName) || (!route[1] && bar && (bar.ownTabs || bar.tabs.length === 1) && bar.page) || document.querySelector('[data-tour="section-bar"] nav [aria-current="page"] > span, [data-tour="section-bar"] nav [aria-current="page"]')?.textContent;
    const name = tabLabel || (route[1] && !tab ? [...document.querySelectorAll('main h1')].map((h) => h.textContent.trim()).find(Boolean) : tab);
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
    applyAppearance({ ...savedAppearance(), mode: dark ? 'light' : 'dark' });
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
              <span className="shrink-0">{it.icon || <MenuPicture nav={it} />}</span>
              {it.label}
            </Button>
          ))}
        </div>
      )}
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3" aria-label="Mobile pages">
        <PinnedPages row={(on) => cx('flex min-h-[44px] items-center gap-3 rounded-lg px-2 text-base font-medium text-ink', on && 'bg-paper')} onOpen={close} />
        <ul className="divide-y divide-line">
          {[...DESTINATIONS.flatMap((d) => (d.label ? [d] : d.ids.map((id) => ({ label: NAV.find((n) => n.id === id).label, ids: [id] })))), { label: 'Ask', ids: ['chat', 'ask'] }].map((d) => {
            const pages = d.ids.map((id) => NAV.find((n) => n.id === id)).filter((n) => session.canOpen(n.id) && (n.id==='workshop' ? showTool(session.preferences,n.id,active) : inWorkspace(session.preferences?.workspaceFocus, n.id)));
            if (!pages.length) return null;
            const here = pages.some((n) => n.id === active);
            const links = inUse(pages, unused, active).flat();
            return (
              <li key={d.label}>
                <div className="flex items-center">
                  <a href={pages[0].id==='email'?'#/inbox':pages[0].href} onClick={close} aria-current={here ? 'page' : undefined} className={cx('flex min-h-[48px] flex-1 items-center gap-3 px-2 text-base', here ? 'font-semibold text-ink' : 'font-medium text-ink')}>
                    <span className="shrink-0">{pages[0].icon || <MenuPicture nav={pages[0]} />}</span>{d.label}
                  </a>
                  {pages.length > 1 && <IconButton icon={openGroup === d.label ? 'down' : 'right'} label={`Show ${d.label} pages`} aria-expanded={openGroup === d.label} onClick={() => setOpenGroup(openGroup === d.label ? null : d.label)} />}
                </div>
                {openGroup === d.label && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-3 pl-9">
                    {links.map((n) => <Button key={n.id} href={n.href} onClick={close} aria-current={active === n.id ? 'page' : undefined}>{n.label}</Button>)}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <div data-tour="workspace-mobile" className="px-1 pt-3"><SidebarWorkspaceCard onNavigate={close} /></div>
        <div className="mt-2 flex flex-wrap gap-1.5 px-1">
          <Button href="#/settings" onClick={close}>Settings</Button>
          {session.isAdmin && <Button href="#/history" onClick={close}>History</Button>}
          <Button href="#/changelog" onClick={close}>Changelog</Button>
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
  const tabIds = resolveMobileNavIds(session.preferences?.mobileNav ?? mobileDefaults(session.preferences?.workspaceFocus), availableIds);
  const touch = useRef(null);
  if (inWorkspace(session.preferences?.workspaceFocus, 'portfolio') && !tabIds.includes('portfolio') && availableIds.has('portfolio') && tabIds.length < MAX_MOBILE_NAV_ITEMS) tabIds.push('portfolio');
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
                {t.icon || <MenuPicture nav={t} />}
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
const KEEP_MOUNTED = ['inbox','email', 'finance', 'settings', 'portfolio', 'owners', 'rental-rules'];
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
  const [voiceOpen, setVoiceOpen] = useState(false);
  useEffect(() => {
    const onVoice = () => setVoiceOpen(true);
    window.addEventListener('nectar:voice-maestro', onVoice);
    return () => window.removeEventListener('nectar:voice-maestro', onVoice);
  }, []);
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
  useEffect(() => { if (look !== undefined) applyAppearance({ ...JSON.parse(look), mode: savedAppearance().mode }); }, [look]);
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
    case 'workshop': page = session.isAdmin ? <AgentsPage /> : <Redirect to='/' />; break;
    case 'workflows': page = <Redirect to="/settings/workflows" />; break;
    case 'recipes': page = id==='marketplace' ? <RecipeMarketplace /> : id==='tables' ? <TablesPage id={tab} /> : id==='data' ? <DataAutomationPage key={window.location.hash} /> : <RecipesPage id={id} tab={id === 'runs' ? 'runs' : undefined} initialTab={id === 'runs' ? 'runs' : undefined} runId={id === 'runs' ? tab : undefined} />; break;
    case 'queue': page = <QueuePage />; break;
    case 'dev': page = id === 'ui' ? <UiGalleryPage /> : <Redirect to="/" />; break;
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
    case 'inbox': page = <UnifiedInbox source={id} selected={tab}/>; break;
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
    case 'tenants': page = <TenantsPage />; break;
    case 'companies': page = <ContactsPage initialTab="companies" />; break;
    case 'contact': page = <ContactPage key={id} id={id} tab={tab} />; break;
    case 'company': page = <CompanyPage key={id} id={id} tab={tab} />; break;
    case 'growth': page = <Redirect to="/finance/capital" />; break;
    case 'finance': page = <FinancePage tab={id} />; break;
    case 'dashboards': page = id === 'finance' ? <Redirect to="/finance" /> : <DashboardsPage id={id} />; break; // Finance › Overview took that one in
    case 'reports': page = <ReportBuilderPage id={id} />; break;
    case 'calls': page = <CallsInboxPage id={id} />; break;
    case 'changelog': page = <ChangelogPage />; break;
    case 'history': page = id === 'logs' ? <LogsPage /> : <HistoryPage />; break;
    case 'statement': page = <StatementPage id={id} />; break;
    case 'invoice': page = <InvoicePage key={id} id={id} />; break;
    case 'settings': page = ['agents','workshop'].includes(id) ? <Redirect to='/workshop' /> : <SettingsPage section={id} />; break;
    case '': case 'today': case undefined: page = <TodayPage />; break;
    default: page = <PageNotFound />;
  }
  const here = pageKey(route);
  for (const k of pages.current.keys()) if (!withDocked.includes(k)) pages.current.delete(k);
  if(allowed&&['inbox','email','calls','whatsapp'].includes(section)) page=<ImportantContacts>{page}</ImportantContacts>;
  pages.current.set(here, page);
  const decisions = allowed && session.isOwner && id && (['property','deal','contact','company','project','entity','statement','viewings','calls','tasks'].includes(section) || (section==='recipes' && id==='runs' && tab));
  const bar = sectionBarFor(section, id, { canNavigate: page => session.canOpen(page) && (page !== 'workshop' || showTool(session.preferences,page,active)), tools: session.preferences?.workspaceTools || [], isOwner: session.status !== 'ready' || session.isAdmin, unused });
  const recordName = names[`${section}/${id}`];
  const crumbs = breadcrumbs(section, id);
  const phoneTitle = recordName?.phone ? recordName.name : crumbs.at(-1)[0];
  if (recordName && section !== 'settings') crumbs[crumbs.length - 1] = [recordName.name, crumbs.at(-1)[1]];
  const pinned = pinFor(session, route, bar);
  const pin = pinned && <button type="button" className="self-center rounded-lg p-2 hover:bg-brand-soft" title={pinned.label} aria-label={pinned.label} aria-pressed={pinned.on} onClick={pinned.onClick}>
    <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill={pinned.on?'currentColor':'none'} strokeWidth="1.7" strokeLinejoin="round"><path d="M14 3l7 7-3 1-4 4-1 5-9-9 5-1 4-4zM8.5 15.5 3 21"/></svg>
  </button>;
  // On a phone the page's buttons sit in the top bar, and the star joins its menu there.
  const phoneBar = { slot: phoneSlot, pin: pinned && { label: pinned.label, onClick: pinned.onClick }, setTaken };
  const barContext = bar ? { title: bar.title, tab: bar.page, group: bar.tabs.find((t) => t.active)?.label, infoSlot, actionsSlot } : null;

  return (
    <div className="relative isolate min-h-screen min-h-[100dvh] bg-surface">
      {/* First Tab stop, out of sight until it has the keyboard. The address is a page name here, so it can't be a # link. */}
      <Button variant="primary" className="skip-link no-print" onClick={() => content.current?.focus()}>Skip to content</Button>

      {!section && <DataBackground />}
      <aside aria-label="Side menu" className={cx('fixed inset-y-0 left-0 z-30 hidden transition-[width] duration-150 lg:block no-print', sidebarCollapsed ? 'w-[64px]' : 'w-[232px]')}>
        <Sidebar unused={unused} active={active} settings={id} collapsed={sidebarCollapsed} onToggleCollapse={toggleSidebar} onOpenSearch={() => setSearchOpen(true)} onOpenVoice={() => setVoiceOpen(true)} onOpenHelp={() => setShortcutsOpen(true)} />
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
            {bar?.extras?.map(x=><IconButton key={x.href} href={x.href} icon="settings" label={x.label}/>)}
            <NotificationBellButton mobile />
            {session.status === 'ready' && session.isOwner && session.canOpen('chat') && (
              <button
                type="button"
                data-tour="voice-maestro-mobile"
                onClick={() => window.dispatchEvent(new Event('nectar:toggle-chat'))}
                aria-label="Ask Property Maestro"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-menu-ink/80 hover:bg-menu-soft"
              >
                <MaestroPortrait />
              </button>
            )}
          </div>
        </div>
      </header>
      {menuOpen && <MobileMenu unused={unused} active={active} close={() => setMenuOpen(false)} onOpenHelp={() => setShortcutsOpen(true)} onOpenSearch={() => setSearchOpen(true)} />}
      {session.isOwner && session.can('recipes') && session.status==="ready" && <Countdowns key={session.me?.user?.id}/>}
      <main ref={content} tabIndex={-1} className={cx('main-mobile-pad relative outline-none transition-[margin-left] duration-150', sidebarCollapsed ? 'lg:ml-[64px]' : 'lg:ml-[232px]')}>
        <PageBar bar={bar} crumbs={crumbs} tile={active} pin={pin} tabPin={t=>t.active ? pin : null} setInfoSlot={setInfoSlot} setActionsSlot={setActionsSlot} />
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
      {!voiceOpen && section !== 'chat' && session.canOpen('chat') && <Suspense fallback={null}><ChatLauncher hideOnPhone={section === 'email' && !!id} sidebarCollapsed={sidebarCollapsed} /></Suspense>}
      <Suspense fallback={null}><FeedbackTab route={route} /></Suspense>
      <NotificationCenterPanel />
      <CommandPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
      {voiceOpen && <Suspense fallback={null}><MaestroVoiceModal open={voiceOpen} onClose={() => setVoiceOpen(false)} /></Suspense>}
      {shortcutsOpen && <Suspense fallback={null}><ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} section={section} shortcutChords={SHORTCUT_CHORDS} statusCard={<StatusCard />} /></Suspense>}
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
              <InboxProvider><Shell /></InboxProvider>
              <OneShotHost />
              <DirectCallHost />
            </WalkthroughProvider>
          </ConfirmProvider>
        </NotificationCenterProvider>
      </SessionProvider>
    </StoreProvider>
  );
}
