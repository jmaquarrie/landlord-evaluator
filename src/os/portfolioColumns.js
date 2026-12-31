// The columns Portfolio can show (F-447). The photo and the name always show and are not in the list.
import { HOME_FIELDS } from './fields.js';

export const DEFAULT_COLUMNS = ['entity_id', 'rent', 'received', 'equity', 'net_yield', 'return_on_equity', 'total_return', 'verdict', 'profit_month', 'status', 'purchased_year'];

/** Worked out in Finance › Reports (performance.js). Only for people who can open Finance. */
export const RETURN_COLUMNS = ['net_yield', 'cash_on_cash', 'return_on_equity', 'total_return', 'verdict'];
export const MONEY_COLUMNS = ['received', 'profit_month', 'equity', ...RETURN_COLUMNS];

const BUILT_IN = [
  { key: 'entity_id', label: 'Owner' },
  { key: 'nation', label: 'Nation' },
  { key: 'status', label: 'Status' },
  { key: 'acquired_on', label: 'Bought' },
  { key: 'purchased_year', label: 'Year bought' },
  { key: 'rent', label: 'Rent a month' },
  { key: 'received', label: 'Rent received this month' },
  { key: 'profit_month', label: 'Profit this month' },
  { key: 'equity', label: 'Equity' },
  { key: 'net_yield', label: 'Net yield' },
  { key: 'cash_on_cash', label: 'Cash on cash' },
  { key: 'return_on_equity', label: 'Return on equity' },
  { key: 'total_return', label: 'Total return' },
  { key: 'verdict', label: 'Verdict' },
  { key: 'strategy', label: 'Strategy' },
  { key: 'address', label: 'Address' },
  { key: 'letting_agent_id', label: 'Letting agent' },
  { key: 'owner_user_id', label: 'Record owner' },
  { key: 'tenure', label: 'Tenure' },
  { key: 'purchase_price', label: 'Purchase price' },
  ...HOME_FIELDS.map(({ key, label }) => ({ key, label })),
];

/** Every column there is, your own fields from Settings included. */
export function allColumns(defs) {
  return [...BUILT_IN, ...(defs || []).filter((d) => !d.archived).map((d) => ({ key: `custom.${d.key}`, label: d.label, def: d }))];
}

/** The columns to show, in order. A field that has since been deleted is left out. */
export function shownColumns(saved, all) {
  const keys = Array.isArray(saved?.columns) ? saved.columns : DEFAULT_COLUMNS;
  return keys.map((k) => all.find((c) => c.key === k)).filter(Boolean);
}

/** Opens an address in the phone's or computer's maps. null when there is no address or postcode. */
export function mapsLink(p) {
  const place = [p.address || p.name, p.postcode].filter(Boolean).join(', ');
  return p.address || p.postcode ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}` : null;
}
