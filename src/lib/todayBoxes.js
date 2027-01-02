// Figure boxes you can add beside the ones Today starts with (F-456), by the kind of record they count.
// The number comes from server/src/domain/todayBoxes.js under the same id.
import { boxArea } from './areas.js';

export const EXTRA_BOXES = [
  { id: 'inbox:unread', group: 'Inbox', label: 'Unread messages', hint: 'Open All Messages', href: '#/inbox', ownerOnly: true },
  { id: 'whatsapp:unread', group: 'Inbox', label: 'Unread WhatsApp', hint: 'Open WhatsApp', href: '#/whatsapp?unread=1', ownerOnly: true },
  { id: 'deals:viewings', group: 'Deals', label: 'Viewings booked', hint: 'Still to come', href: '#/viewings', ownerOnly: true },
  { id: 'properties:empty', group: 'Properties', label: 'Empty properties', hint: 'Owned, no tenancy today', href: '#/portfolio' },
  { id: 'compliance:due', group: 'Properties', label: 'Certificates due', hint: 'Missing or within 60 days', href: '#/portfolio' },
  { id: 'tenancies:rent', group: 'Tenancies', label: 'Rent expected', hint: 'From active tenancies', href: '#/portfolio', money: true },
  { id: 'tasks:overdue', group: 'Tasks', label: 'Overdue tasks', hint: 'Past their due date', href: '#/tasks', bad: true },
  { id: 'tasks:week', group: 'Tasks', label: 'Tasks due soon', hint: 'In the next 7 days', href: '#/tasks' },
  { id: 'contacts:follow', group: 'Contacts', label: 'Follow-ups due', hint: 'People to contact today', href: '#/contacts' },
  { id: 'loans:ending', group: 'Finance', label: 'Fixed rates ending', hint: 'Within 6 months', href: '#/finance/loans' },
  { id: 'recipes:active', group: 'Recipes', label: 'Recipes running', hint: 'Running or waiting', href: '#/recipes/runs', ownerOnly: true },
  // Offered as the ones above are used up, so there are ten to pick from until you have added seven.
  { id: 'properties:owned', group: 'Properties', label: 'Properties owned', hint: 'Not counting sold', href: '#/portfolio' },
  { id: 'loans:debt', group: 'Finance', label: 'Borrowing', hint: 'Balance of every loan', href: '#/finance/loans', money: true },
  { id: 'insurance:due', group: 'Finance', label: 'Insurance renewals', hint: 'Within 60 days', href: '#/finance/insurance' },
  { id: 'tasks:done', group: 'Tasks', label: 'Tasks done', hint: 'In the last 7 days', href: '#/tasks' },
  { id: 'contacts:new', group: 'Contacts', label: 'New contacts', hint: 'Added in the last 30 days', href: '#/contacts' },
  { id: 'deals:added', group: 'Deals', label: 'Deals added', hint: 'In the last 30 days', href: '#/deals', ownerOnly: true },
];

/** The figure behind a box Today starts with, worked out with the added ones (F-464). */
export const PROFIT_THIS_MONTH = 'profit:month';

export const boxById = (id) => EXTRA_BOXES.find((b) => b.id === id) || null;

/** May this person (the session) have the box? */
export const canShowBox = ({ isOwner, can }, box) => (isOwner || !box.ownerOnly) && can(boxArea(box.id));

/** The next ten not on Today yet, grouped by the kind of record: [[group, boxes], …]. */
export function boxesToAdd(added, session, count = 10) {
  const free = EXTRA_BOXES.filter((b) => !added.includes(b.id) && canShowBox(session, b)).slice(0, count);
  return [...new Set(free.map((b) => b.group))].map((g) => [g, free.filter((b) => b.group === g)]);
}
