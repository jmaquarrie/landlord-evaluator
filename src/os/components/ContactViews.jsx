// The one row along the top of Contacts: everyone, the views, companies and smart lists. It takes the place of
// the page tabs, so there is never a second row under it.
import { useEffect, useReducer } from 'react';
import { cx, tabClass, useTabInView } from '../../components/ui.jsx';
import { PRESET_VIEWS, savedViews, viewCounts, viewHref, viewNamed, watchViews } from '../../lib/contactViews.js';
import { hashQuery } from '../../router.js';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';

export default function ContactViews({ section, id }) {
  const session = useSession();
  const [, redraw] = useReducer((n) => n + 1, 0);
  useEffect(() => watchViews(redraw), []);
  const canLists = session.isOwner && session.canOpen('lists');
  const lists = useLoad(() => (canLists ? api.get('/api/data-automation') : Promise.resolve(null)), `contact-lists-${canLists}-${section}-${id || ''}`, { remember: true });
  const counts = viewCounts();
  const view = section === 'contacts' ? viewNamed(hashQuery().view).name : null;
  // Lists of people sit here by name. One of properties or deals shows only while it is open: the rest are under Smart lists.
  const named = (lists.data?.rules || []).filter((r) => r.kind === 'list' && (r.record_type === 'contact' || r.id === id));
  const tabs = [
    ...[...PRESET_VIEWS, ...savedViews()].map((v) => ({ label: v.name, count: counts[v.name], href: viewHref(v.name), on: view === v.name })),
    ...(session.canOpen('companies') ? [{ label: 'Companies', href: '#/companies', on: section === 'companies', gap: true }] : []),
    ...named.map((r) => ({ label: r.name, count: r.count, href: `#/lists/${encodeURIComponent(r.id)}`, on: section === 'lists' && id === r.id })),
    ...(canLists ? [{ label: 'Smart lists', href: '#/lists', on: section === 'lists' && !id, gap: true }] : []),
  ];
  const strip = useTabInView(window.location.hash + tabs.map((t) => t.label + (t.count ?? '')).join()); // again once the counts and lists are in
  return (
    <nav ref={strip} aria-label="Pages in Contacts" className="no-scrollbar -mb-px flex min-w-0 flex-1 gap-1 overflow-x-auto">
      {tabs.map((t) => (
        <a key={t.href} href={t.href} aria-current={t.on ? 'page' : undefined} className={cx(tabClass(t.on), 'flex shrink-0 items-center gap-1', t.gap && 'ml-3')}>
          <span>{t.label}</span>{t.count != null && <span className="text-2xs tabular-nums text-muted">{t.count}</span>}
        </a>
      ))}
    </nav>
  );
}
