import { useEffect, useRef, useState } from 'react';

// Tiny hash router: #/deal/abc/cashflow → ['deal', 'abc', 'cashflow'].
function parse() {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
}

export function useRoute() {
  const [parts, setParts] = useState(parse);
  useEffect(() => {
    const positions=new Map();
    let page=window.location.hash;
    let observer,timeout;
    const stop=()=>{observer?.disconnect();clearTimeout(timeout);};
    const onChange = () => {
      stop();
      positions.set(page,window.scrollY);
      page=window.location.hash;
      setParts(parse());
      const y=positions.get(page)||0;
      window.scrollTo(0,0);
      if(y&&!hashQuery().task&&!hashQuery().approval&&!hashQuery().find){
        observer=new ResizeObserver(()=>{
          if(document.documentElement.scrollHeight>=y+window.innerHeight){
            window.scrollTo(0,y);
            stop();
          }
        });
        observer.observe(document.body);
        timeout=setTimeout(stop,3000);
      }
    };
    window.addEventListener('hashchange', onChange);
    return () => {stop();window.removeEventListener('hashchange', onChange);};
  }, []);
  return parts;
}

const MOVED = 'nectar:moved';
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('hashchange', () => { try { sessionStorage.setItem(MOVED, '1'); } catch { /* private window */ } });
}

/** The page you were on before, wherever that was (F-522). Home when this is the first one. */
export function goBack() {
  let moved = false;
  try { moved = sessionStorage.getItem(MOVED) === '1'; } catch { moved = window.history.length > 1; }
  if (moved) window.history.back();
  else navigate('/');
}

export function navigate(path) {
  window.location.hash = path.startsWith('#') ? path : `#${path}`;
}

/** Query values after the hash path: #/settings/freeagent?connected=x -> { connected: 'x' } */
export function hashQuery() {
  const q = window.location.hash.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}

/** A list with no `kind` has no link of its own: without this check every page opened its form (F-523, F-524). */
export const asksForNew = (kind, wanted) => Boolean(kind) && wanted === kind;

/**
 * Opens a page's "new" form from a link: #/contacts?new=contact. `open` gets the rest of the query.
 * The query is taken off the address, so going back or reloading doesn't open the form again.
 */
export function useNewLink(kind, open) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    const check = () => {
      const { new: wanted, ...rest } = hashQuery();
      if (!asksForNew(kind, wanted)) return;
      history.replaceState(null, '', window.location.hash.split('?')[0]);
      latest.current(rest);
    };
    check();
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, [kind]);
}
