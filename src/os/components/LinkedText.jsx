// Text written by AI or a recipe, with the records it names turned into links (lib/linkNames.js).
import { useEffect, useMemo, useState } from 'react';
import { linkNames, nameFinder } from '../../lib/linkNames.js';
import { api, serverConfigured } from '../api.js';

let known = null; // { at, promise } shared by every summary on the page
const FRESH = 120000;
function recordNames() {
  if (!known || Date.now() - known.at > FRESH) {
    known = { at: Date.now(), promise: api.get('/api/record-names').then(nameFinder).catch(() => { known = null; return null; }) };
  }
  return known.promise;
}
window.addEventListener('nectar:refresh', () => { known = null; });

export default function LinkedText({ children }) {
  const text = String(children ?? '');
  const [finder, setFinder] = useState(null);
  useEffect(() => {
    if (!text || !serverConfigured()) return undefined;
    let live = true;
    recordNames().then((f) => { if (live) setFinder(f); });
    return () => { live = false; };
  }, [text]);
  const parts = useMemo(() => linkNames(text, finder), [text, finder]);
  return parts.map((p, i) => (typeof p === 'string' ? p : <a key={i} href={p.href} className="py-1 font-medium text-brand hover:underline">{p.text}</a>));
}
