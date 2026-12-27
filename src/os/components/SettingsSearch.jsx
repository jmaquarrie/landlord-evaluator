// The search above the Settings menu (F-527). It looks through page names and the words on each page.
import { useEffect, useState } from 'react';
import { Input, cx } from '../../components/ui.jsx';
import { placesOf, searchSettings, termsIn } from '../../lib/settingsSearch.js';
import { useSession } from '../session.jsx';

/** Pressing a result you are already on moves back to it: the address doesn't change, so the page has to be told. */
export const FIND_AGAIN = 'nectar:find-again';

let kept; // the words of every page, fetched the first time you search

/** Returns the box, and the results once something is typed (null before that). `dark`: on the side menu. */
export function useSettingsSearch({ dark = false } = {}) {
  const session = useSession();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(kept || []);
  const wanted = query.trim().length > 1;
  useEffect(() => {
    if (!wanted || kept) return;
    import('virtual:settings-index').then((m) => { kept = m.default; setIndex(kept); }).catch(() => {}); // page names still work
  }, [wanted]);
  const box = (
    <Input type="search" size={dark ? 'sm' : 'md'} aria-label="Search settings" placeholder="Search settings" value={query}
      onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQuery(''); }} className="w-full" />
  );
  const results = wanted ? searchSettings(index, query, { isAdmin: session.isAdmin }) : null;
  return { query, setQuery, box, results };
}

function Marked({ text, query }) {
  const at = placesOf(text, termsIn(text, query))[0];
  if (!at) return text;
  // Start near the match, so it isn't cut off the end of a narrow line.
  const from = at[0] > 28 ? text.lastIndexOf(' ', at[0] - 12) + 1 : 0;
  return <>{from > 0 && '…'}{text.slice(from, at[0])}<strong className="font-semibold">{text.slice(...at)}</strong>{text.slice(at[1])}</>;
}

export function SettingsResults({ results, query, active, dark = false, onPick }) {
  const pick = (href) => () => {
    if (window.location.hash === href) window.dispatchEvent(new Event(FIND_AGAIN));
    onPick?.();
  };
  const row = cx('block rounded-lg px-2.5 transition', dark ? 'hover:bg-menu-soft hover:text-menu-ink' : 'hover:bg-paper');
  return (
    <div role="group" aria-label="Matching settings" className="flex flex-col gap-2">
      <p role="status" className={cx(results.length ? 'sr-only' : 'px-2.5 text-xs', dark ? 'text-menu-ink/70' : 'text-muted')}>
        {results.length ? `${results.length} page${results.length === 1 ? '' : 's'} found` : 'Nothing in settings matches.'}
      </p>
      {results.map((page) => (
        <div key={page.id}>
          <a href={page.href} onClick={pick(page.href)} aria-current={active === page.id ? 'page' : undefined}
            className={cx(row, 'py-1.5 text-sm font-medium', dark ? (active === page.id ? 'bg-menu-soft text-menu-ink' : 'text-menu-ink/80') : 'text-ink')}>
            <Marked text={page.label} query={query} />
          </a>
          {page.hits.map((hit) => (
            <a key={`${hit.card}|${hit.text}`} href={hit.href} onClick={pick(hit.href)} title={hit.text} className={cx(row, 'py-1 pl-4 text-xs', dark ? 'text-menu-ink/70' : 'text-muted')}>
              {hit.card && hit.card !== hit.text && <span className={cx('block truncate text-2xs', dark ? 'text-menu-ink/70' : 'text-muted')}>{hit.card}</span>}
              <span className="block truncate"><Marked text={hit.text} query={query} /></span>
            </a>
          ))}
          {page.more > 0 && <span className={cx('block px-2.5 pl-4 text-2xs', dark ? 'text-menu-ink/70' : 'text-muted')}>{page.more} more on this page</span>}
        </div>
      ))}
    </div>
  );
}
