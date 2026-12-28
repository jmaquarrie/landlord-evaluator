// The first menu over Contacts: everyone, your views, companies and smart lists. Each has its own address.
import { useEffect, useReducer } from 'react';
import { PRESET_VIEWS, replaceSavedViews, savedViews, viewCounts, viewHref, viewNamed, watchViews } from '../../lib/contactViews.js';
import { hashQuery, navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';

const ICONS = { All: 'people', 'Core team': 'star', Trades: 'settings', Professionals: 'folder', 'Estate agents': 'home' };

/** The `view` of a ListBar on Contacts, Companies or Smart lists. */
export function useContactViews(section, id) {
  const session = useSession();
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => watchViews(redraw), []);
  const canLists = session.isOwner && session.canOpen('lists');
  const ready = session.status === 'ready';
  const remoteViews = useLoad(() => (ready ? api.get('/api/saved-views', { scope: 'contacts' }).catch(() => null) : Promise.resolve(null)), `saved-views:contacts:${ready}`, { remember: true });
  useEffect(() => {
    if (!ready || !Array.isArray(remoteViews.data) || !remoteViews.data.length) return;
    const mapped = remoteViews.data.map((r) => ({ ...(r.config || {}), name: r.name, _id: r.id, is_shared: r.is_shared }));
    const localNames = new Set(savedViews().map((v) => v.name.toLowerCase()));
    const merged = [...savedViews(), ...mapped.filter((m) => !localNames.has(m.name.toLowerCase()))];
    if (merged.length !== savedViews().length) replaceSavedViews(merged);
  }, [ready, remoteViews.data]);
  const lists = useLoad(() => (canLists ? api.get('/api/data-automation') : Promise.resolve(null)), `contact-lists-${canLists}-${section}-${id || ''}`, { remember: true });
  const counts = viewCounts();
  const view = section === 'contacts' ? viewNamed(hashQuery().view).name : null;
  // Lists of people sit here by name. One of properties or deals shows only while it is open: the rest are under Smart lists.
  const named = (lists.data?.rules || []).filter((r) => r.kind === 'list' && (r.record_type === 'contact' || r.id === id));
  const open = (href) => () => navigate(href.slice(1));
  const own = savedViews();
  const items = [
    ...PRESET_VIEWS.map((v) => ({ label: v.name === 'All' ? 'All contacts' : v.name, icon: ICONS[v.name], hint: counts[v.name], onClick: open(viewHref(v.name)), selected: view === v.name })),
    ...(own.length ? ['divider', ...own.map((v) => ({ label: v.name, icon: 'eye', onClick: open(viewHref(v.name)), selected: view === v.name }))] : []),
    'divider',
    session.canOpen('companies') && { label: 'Companies', icon: 'folder', onClick: open('#/companies'), selected: section === 'companies' },
    ...named.map((r) => ({ label: r.name, icon: 'filter', hint: r.count, onClick: open(`#/lists/${encodeURIComponent(r.id)}`), selected: section === 'lists' && id === r.id })),
    canLists && { label: 'Smart lists', icon: 'list', onClick: open('#/lists'), selected: section === 'lists' && !id },
  ].filter(Boolean);
  const on = items.find((i) => i.selected);
  return { title: 'Contacts view', label: on?.label || 'All contacts', icon: on?.icon || 'people', items };
}
