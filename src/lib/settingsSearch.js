// The search box above the Settings menu (F-527): which pages hold the words, and marking them on the page.
// The wording comes from `virtual:settings-index`, read from the source when the app is built.
import { SETTINGS_GROUPS } from './settingsMenu.js';
import { openCard } from './remembered.js';

const OWNER_PAGES = ['workflows', 'mcp', 'domain', 'enhancements']; // empty for a member
const SHOWN = 3;
const plain = (text) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const cut = (text) => String(text).toLowerCase(); // same length as the text, so places in it match

/** What to look for in `text`: the words as typed, or each word when they are all there but apart. [] when it doesn't match. */
export function termsIn(text, query) {
  const has = cut(text);
  const wanted = plain(query);
  if (!wanted) return [];
  if (has.includes(wanted)) return [wanted];
  const words = wanted.split(' ');
  return words.every((w) => has.includes(w)) ? words : [];
}

/** Where `terms` are in `text`: [[start, end]], in order. */
export function placesOf(text, terms) {
  const has = cut(text);
  const places = [];
  for (const t of terms) for (let at = has.indexOf(t); at >= 0; at = has.indexOf(t, at + t.length)) places.push([at, at + t.length]);
  return places.sort((a, b) => a[0] - b[0]);
}

export const findHref = (page, query, card = '') => `#/settings/${page}?${new URLSearchParams({ find: query.trim(), ...(card && { card }) })}`;

/** The pages that match, those named so first: [{ id, label, href, hits: [{ card, text, href }], more }]. */
export function searchSettings(index, query, { isOwner = true } = {}) {
  if (plain(query).length < 2) return [];
  const pages = SETTINGS_GROUPS.flatMap((g) => g.items).filter((s) => isOwner || !OWNER_PAGES.includes(s.id)).flatMap((s) => {
    const found = index.filter((e) => e.page === s.id && termsIn(e.text, query).length);
    if (!found.length && !termsIn(s.label, query).length) return [];
    // One line for each card and text, headings first: they say most about where you will land.
    const lines = [...found.filter((e) => e.text === e.card), ...found.filter((e) => e.text !== e.card)];
    return [{
      id: s.id, label: s.label, more: Math.max(0, lines.length - SHOWN),
      href: findHref(s.id, query, lines[0]?.card),
      hits: lines.slice(0, SHOWN).map((e) => ({ card: e.card, text: e.text, href: findHref(s.id, query, e.card) })),
    }];
  });
  const named = (p) => termsIn(p.label, query).length > 0;
  return [...pages.filter(named), ...pages.filter((p) => !named(p))];
}

const NAME = 'settings-find';

export function clearFound() {
  globalThis.CSS?.highlights?.delete(NAME);
  document.querySelectorAll('.found-here').forEach((el) => el.classList.remove('found-here'));
}

/** Every place on the page that holds the words, as ranges. */
function ranges(root, query) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest('option, script, style, textarea')) continue;
    for (const [from, to] of placesOf(node.data, termsIn(node.data, query))) {
      const range = document.createRange();
      range.setStart(node, from);
      range.setEnd(node, to);
      out.push(range);
    }
  }
  return out;
}

/** The card, table or section with this heading. */
function cardNamed(root, card) {
  const heading = card && [...root.querySelectorAll('h1, h2, h3')].find((h) => plain(h.textContent) === plain(card));
  return heading ? { heading, box: heading.closest('section') || heading.parentElement } : null;
}

/**
 * Opens the card, marks the words everywhere on the page and scrolls to them in that card. The page may
 * still be loading, so it looks again whenever the page changes, for a few seconds or until you scroll.
 * Returns the way to stop.
 */
export function showFound(root, { find: query, card }) {
  clearFound();
  if (card) openCard(card);
  let gone;
  const look = () => {
    if (!query) return;
    clearFound();
    const named = cardNamed(root, card);
    named?.box.querySelectorAll('details').forEach((d) => { if (!d.open && termsIn(d.textContent, query).length) d.open = true; });
    const all = ranges(root, query);
    const target = all.find((r) => named?.box.contains(r.startContainer)) || (named ? null : all[0]);
    if (globalThis.CSS?.highlights && all.length) CSS.highlights.set(NAME, new Highlight(...all));
    // Words behind an (i), or a browser that can't mark text: outline the place instead.
    const place = target?.startContainer.parentElement || named?.heading;
    if (!place) return;
    if (!target || !globalThis.CSS?.highlights) place.classList.add('found-here');
    place.scrollIntoView({ block: 'center' });
  };
  const seen = new MutationObserver(() => { cancelAnimationFrame(gone); gone = requestAnimationFrame(look); });
  const stop = () => {
    seen.disconnect();
    cancelAnimationFrame(gone);
    clearTimeout(timer);
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) window.removeEventListener(type, stop);
  };
  const timer = setTimeout(stop, 4000);
  seen.observe(root, { childList: true, subtree: true });
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) window.addEventListener(type, stop, { passive: true });
  look();
  return stop;
}
