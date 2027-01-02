// Keeps buttons and menus to docs/ui/STYLE-GUIDE.md. When one fails, use the shared control it names.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.jsx'))
  .map((f) => ({ f: f.replaceAll('\\', '/'), s: readFileSync(path.join(root, f), 'utf8') }));
const SHARED = ['components/ui.jsx', 'components/Info.jsx'];

/** Every opening tag called `name` with its attributes, inner source and line. */
function elements(s, name) {
  const out = [];
  for (const m of s.matchAll(new RegExp(`<${name}(?=[\\s>])`, 'g'))) {
    let i = m.index + m[0].length;
    for (let depth = 0; i < s.length; i++) {
      if (s[i] === '{') depth++;
      else if (s[i] === '}') depth--;
      else if (s[i] === '>' && !depth) break;
    }
    const end = s.indexOf(`</${name}>`, i);
    const closed = s[i - 1] === '/' || end < 0;
    out.push({ tag: s.slice(m.index, i + 1), body: closed ? '' : s.slice(i + 1, end).replace(/\s+/g, ' ').trim(), line: s.slice(0, m.index).split('\n').length });
  }
  return out;
}
const labels = (body) => [body.replace(/\{[^]*\}/g, '').replace(/<[^>]*>/g, ''), ...[...body.matchAll(/[?:]\s*'([^']+)'/g)].map((m) => m[1])].map((t) => t.trim()).filter(Boolean);
const each = (names, check) => files.flatMap(({ f, s }) => names.flatMap((n) => elements(s, n).flatMap((e) => (check(e, f) ? [`${f}:${e.line} ${e.body.slice(0, 60) || e.tag.slice(0, 60)}`] : []))));

describe('buttons and menus follow docs/ui/STYLE-GUIDE.md', () => {
  it('plain labels use Button, TextButton, Chip or Segmented, never a hand-drawn <button>', () => {
    expect(each(['button'], (e, f) => !SHARED.includes(f) && e.body && !/[<{]/.test(e.body) && !/action-menu|role="tab"/.test(e.tag) && f !== 'os/Account.jsx' && e.body !== '?')).toEqual([]);
  });
  it('icons on buttons come from IconButton, not typed characters', () => {
    expect(each(['button', 'Button'], (e, f) => !SHARED.includes(f) && /^[×✕⋯↑↓←→‹›+]$/.test(e.body))).toEqual([]);
    expect(each(['IconButton'], (e) => !/\slabel=/.test(e.tag))).toEqual([]);
  });
  it('labels have no plus signs, arrows or carets', () => {
    expect(each(['Button', 'TextButton', 'BackLink', 'Chip'], (e) => labels(e.body).some((t) => /^\+|[→←▾▴]/.test(t)))).toEqual([]);
    expect(each(['a'], (e) => /[→←]\s*(<\/(span|strong)>)?\s*('|`|$)/.test(e.body) || (/↗/.test(e.body) && !/target="_blank"/.test(e.tag)))).toEqual([]);
  });
  it('labels are sentence case', () => {
    const names = /^(NectarOS|Nectar|Maestro|Google|Hermes|FreeAgent|Companies|House|Drive|OpenStreetMap|Settings|Email|Telegram|Today|Finance|Portfolio|Outreach|UAT|AI|EPC|BRR|BTL|CSV|PDF|JSON|Form|Vapi|Agents|Area|My|To|Done|English|Monday|I)$/;
    const wrong = (t) => t.split(/\s+/).slice(1).some((w) => /^[A-Z][a-z]+$/.test(w) && !names.test(w));
    expect(each(['Button', 'TextButton', 'BackLink'], (e) => labels(e.body).some((t) => t.length < 60 && !/[.·›]/.test(t) && wrong(t)))).toEqual([]);
  });
  it('buttons use Cancel or Reject instead of Discard', () => {
    expect(each(['Button'], (e) => labels(e.body).some((t) => t === 'Discard'))).toEqual([]);
  });
  it('headings use Heading, except stage badges and printed pages', () => {
    const printed = ['pages/OfferPackPage.jsx', 'os/pages/LendingPage.jsx', 'os/pages/OutreachPage.jsx'];
    expect(each(['h1', 'h2', 'h3', 'h4'], (e, f) => ![...SHARED, ...printed].includes(f))).toEqual([]);
  });
  it('open and close arrows are Caret, and tab strips use Tabs or tabClass', () => {
    expect(files.filter(({ s }) => /[▾▸]['"]?\s*:\s*['"]?[▾▸]/.test(s)).map(({ f }) => f)).toEqual([]);
    expect(files.filter(({ f, s }) => !SHARED.includes(f) && /(?<!lg:)border-b-2 px-(?![^'"]*lg:border-b-0)/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('className on a shared control is for spacing, not its size or colour', () => {
    const look = /(^|[\s'"`!])((sm:)?!?(h|min-h)-|bg-|rounded|border-|text-(xs|sm|white|ink|brand|muted|rose|\[))/;
    expect(each(['Button', 'IconButton', 'TextButton', 'BackLink', 'Chip', 'Heading'], (e) => look.test((e.tag.match(/className=("[^"]*"|\{[^}]*\})/) || [])[1] || ''))).toEqual([]);
  });
  it('fields are Input, Picker, TextBox or a labelled one from ui.jsx', () => {
    expect(each(['input'], (e, f) => f !== 'components/ui.jsx' && !/type="(checkbox|radio|file|hidden|range|color)"/.test(e.tag))).toEqual([]);
    expect(each(['select', 'textarea'], (e, f) => f !== 'components/ui.jsx')).toEqual([]);
    const look = /(^|[\s'"`])((sm:)?h-|bg-|rounded|border|text-(2xs|xs|sm|base|lg|xl|ink|muted)|font-(display|bold))/;
    expect(each(['Input', 'Picker', 'TextBox'], (e) => !/look="bare"/.test(e.tag) && look.test((e.tag.match(/className=("[^"]*"|\{[^}]*\})/) || [])[1] || ''))).toEqual([]);
  });
  it('labelled fields hand back the value, not the event', () => {
    expect(each(['TextInput', 'TextArea', 'Select', 'NumberInput', 'Toggle'], (e, f) => !SHARED.includes(f) && /onChange=\{\(?(\w+)\)? =>[^]*\b\1\.target\b/.test(e.tag))).toEqual([]);
  });
  it('tables are Table or DataTable, except printed pages', () => {
    const allowed = ['components/ui.jsx', 'pages/OfferPackPage.jsx', 'os/pages/LendingPage.jsx'];
    expect(each(['table'], (e, f) => !allowed.includes(f))).toEqual([]);
  });
  it('text uses the scale, and nothing is smaller than 11px', () => {
    expect(files.filter(({ s }) => /text-\[[\d.]+(px|rem)\]/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('one set of text sizes and weights, one height for controls, one padding for boxes', () => {
    const printed = ['pages/OfferPackPage.jsx', 'os/pages/LendingPage.jsx', 'os/pages/OutreachPage.jsx'];
    const screens = files.filter(({ f }) => !printed.includes(f));
    expect(screens.flatMap(({ f, s }) => [...s.matchAll(/\b(text-(lg|2xl|3xl|5xl)|font-(bold|extrabold|black)|sm:text-(xs|sm|base|xl))\b/g)].map((m) => `${f}: ${m[0]}`))).toEqual([]);
    // CONTROL in ui.jsx sets the height of everything you press or type in.
    expect(each(['Button', 'Input', 'Picker', 'TextBox', 'Segmented', 'DataTable', 'ObjectActions', 'RecordRecipe'], (e) => /\ssize="(sm|md|lg)"/.test(e.tag))).toEqual([]);
    const allowed = { panel: ['p-3 sm:p-4', 'px-3 py-2', 'px-3', 'p-2', 'px-1'], 'panel-inset': ['p-3', 'p-3 sm:p-0', 'px-3 py-2', 'p-2', 'p-1.5', 'p-1', 'p-6', 'px-1 py-0.5'], 'panel-pop': ['p-3', 'px-3 py-2', 'px-3', 'p-1.5', 'p-1'] };
    const boxes = screens.flatMap(({ f, s }) => [...s.matchAll(/(['"])([^'"\n]*)\1/g)].flatMap(([, , c]) => {
      const kind = c.split(/\s+/).find((x) => x in allowed);
      const pads = c.split(/\s+/).filter((x) => /^(sm:|lg:)?p[xy]?-[\d.]+$/.test(x)).sort().join(' ');
      return kind && pads && !allowed[kind].includes(pads) ? [`${f}: ${c.slice(0, 90)}`] : [];
    }));
    expect(boxes).toEqual([]);
  });
  it('boxes are panel, panel-inset or panel-pop, with the shared corners', () => {
    const boxes = files.flatMap(({ f, s }) => (SHARED.includes(f) ? [] : [...s.matchAll(/(['"])([^'"\n]*)\1/g)].map((m) => m[2]).filter((c) => {
      const has = c.split(/\s+/);
      return /^rounded-(2xl|3xl)$|^rounded$/.test(has.find((x) => /^rounded(-(2xl|3xl))?$/.test(x)) || '') || (has.includes('border') && has.includes('border-line') && has.includes('bg-white')
        && has.some((x) => /^p-/.test(x)) && has.some((x) => /^rounded-(md|lg|xl)$/.test(x)));
    }).map((c) => `${f}: ${c.slice(0, 80)}`)));
    expect(boxes).toEqual([]);
  });
  it('status, tag and count bubbles are Tag or chip, all one size', () => {
    const drawn = files.flatMap(({ f, s }) => [...s.matchAll(/(['"])([^'"\n]*\brounded-full\b[^'"\n]*)\1/g)].map((m) => m[2])
      .filter((c) => /(^|\s)px-/.test(c) && /(^|\s)text-(2xs|xs)(\s|$)/.test(c) && !/(^|\s)(absolute|min-w-|h-8|py-1\.5)/.test(c)).map((c) => `${f}: ${c.slice(0, 80)}`));
    expect(drawn).toEqual([]);
    const resized = files.flatMap(({ f, s }) => [...s.matchAll(/(['"])(chip [^'"\n]*)\1/g)].map((m) => m[2])
      .filter((c) => /(^|\s)(p[xy]?-|h-|text-(2xs|xs|sm)|leading-)/.test(c)).map((c) => `${f}: ${c.slice(0, 80)}`));
    expect(resized).toEqual([]);
  });
  it('boxes on a page are all the same distance apart (F-434)', () => {
    const pairs = files.flatMap(({ f, s }) => [...s.matchAll(/\b(gap|space-y)-([\d.]+) sm:\1-([\d.]+)/g)].filter((m) => Number(m[3]) > 2 && !(m[2] === '3' && m[3] === '4')).map((m) => `${f}: ${m[0]}`));
    expect(pairs).toEqual([]);
  });
  it('icons are Glyph, and orange classes are brand', () => {
    expect(each(['span', 'button', 'p'], (e) => /^[★☆✎☎✉⌂⧉◎☑⠿↻✓🛡📅🕒↑↓]$/u.test(e.body))).toEqual([]);
    expect(files.filter(({ s }) => /(text|bg|border|ring)-orange-/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('uses defined status hues instead of legacy good/warn/bad tokens', () => {
    expect(files.filter(({ s }) => /(text|bg|border|ring)-(good|warn|bad)(-soft)?\b/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('questions use confirmDialog, promptDialog or noticeDialog, never the browser pop-ups', () => {
    expect(files.filter(({ f, s }) => f !== 'os/ConfirmDialog.jsx' && /(window\.|[^\w.])(prompt|alert|confirm)\(/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('a question gives its consequence as message, or it never shows', () => {
    const calls = files.flatMap(({ f, s }) => [...s.matchAll(/(confirmDialog|noticeDialog|promptDialog)\(\{[^]*?\}\)/g)].map((m) => [f, m[0]]));
    expect(calls.filter(([, c]) => /[{,\s]body:/.test(c)).map(([f]) => f)).toEqual([]);
  });
  it('boxes in a popup have no asterisk or “(optional)”: it says what it still needs beside Save', () => {
    expect(files.filter(({ f }) => f.startsWith('os/components')).flatMap(({ f, s }) => s.split('\n').flatMap((line, i) => (/\(optional\)|label="[^"]* \*"|\? ' \*' :/.test(line) ? [`${f}:${i + 1}`] : [])))).toEqual([]);
  });
  it('there is one dropdown menu', () => {
    const allowed = ['os/components.jsx', 'os/components/ObjectActions.jsx', 'App.jsx', 'os/Account.jsx'];
    expect(files.filter(({ f, s }) => !allowed.includes(f) && /role="menu(item)?"/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('dialogs and headers have one main button, and it comes last', () => {
    const wrong = files.flatMap(({ f, s }) => [...s.matchAll(/\b(actions|footer)=\{/g)].flatMap((m) => {
      let i = m.index + m[0].length;
      for (let depth = 1; depth && i < s.length; i++) depth += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0;
      const block = s.slice(m.index, i);
      const kinds = ['Button', 'ActionsMenu', 'ObjectActions'].flatMap((n) => elements(block, n)
        .map((e) => ({ at: block.indexOf(e.tag), primary: /variant="primary"/.test(e.tag) }))).sort((a, b) => a.at - b.at);
      const last = kinds.findLastIndex((k) => k.primary);
      const after = kinds.slice(last + 1).filter((k) => !/\)\s*:\s*\(|\?\s*$|:\s*$/.test(block.slice(kinds[last]?.at, k.at)));
      return last >= 0 && after.length ? [`${f}:${s.slice(0, m.index).split('\n').length}`] : [];
    }));
    expect(wrong).toEqual([]);
  });
  it('works in dark mode: no fixed white boxes, dark boxes or white on the key colour', () => {
    const wrong = files.flatMap(({ f, s }) => s.split('\n').flatMap((line, i) =>
      (/(?<![\w-])(bg|ring|border)-white(?![/\w-])|(?<![\w-])bg-ink(?![/\w-])|bg-brand text-white|(bg|text|border)-\[#|bg-brand-bright(?![/\w])[^'"`]*\btext-(ink|white)\b/.test(line) ? [`${f}:${i + 1}`] : [])));
    expect(wrong.filter((w) => !w.includes('PlanCanvas'))).toEqual([]);
  });
  it('white words are not put on green, blue or amber, where they are too faint', () => {
    expect(files.filter(({ s }) => /bg-(emerald|sky|amber)-(400|500|600)(\/\d+)?(?= )[^'"`]*text-white|text-white[^'"`]*bg-(emerald|sky|amber)-(400|500|600)(?![\w-])/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('a phone never pinch zooms, and panels in front use useDialogFocus', () => {
    expect(readFileSync(path.join(root, '../index.html'), 'utf8')).toMatch(/maximum-scale=1\.0, user-scalable=no/);
    expect(files.filter(({ s }) => /role=(\{folded[^}]*\}|"dialog") *\n? *aria-modal=/.test(s) && !/useDialogFocus\(/.test(s)).map(({ f }) => f)).toEqual([]);
  });
  it('page buttons go through refresh, menu and main, so they sit in one order everywhere', () => {
    expect(each(['PageHeader'], (e) => /variant="primary"|RefreshButton|icon="refresh"/.test(e.tag) || (!/<RecordRecipe/.test(e.tag) && />New [a-z ]+<\/Button>/.test(e.tag)))).toEqual([]);
    expect(each(['Button'], (e) => /variant="ghost"/.test(e.tag))).toEqual([]);
    expect(each(['Button'], (e) => /\bbg-brand-bright\b/.test(e.tag))).toEqual([]);
  });
  it('buttons in card corners and empty lists are white, except Save and the way off a dead end', () => {
    const wrong = files.flatMap(({ f, s }) => [...s.matchAll(/\b(actions?|empty)=\{/g)].flatMap((m) => {
      if (/<Answer\b[^<]*$/.test(s.slice(0, m.index).replace(/<(?!Answer\b)|=>/g, ''))) return []; // the page's one orange button may sit in its answer
      let i = m.index + m[0].length;
      for (let depth = 1; depth && i < s.length; i++) depth += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0;
      return elements(s.slice(m.index, i), 'Button').filter((e) => /variant="primary"/.test(e.tag) && !/\bSav(e|ing)\b|^Back to/.test(e.body)).map((e) => `${f}: ${e.body.slice(0, 60)}`);
    }));
    expect([...new Set(wrong)]).toEqual([]);
  });
  it('headline figures share one box, in a FigureRow or an Answer', () => {
    expect(files.flatMap(({ f, s }) => [...s.matchAll(/<div className="[^"]*\bgrid\b[^"]*">\s*(?:\{[^\n]*\n\s*)?<(Stat|KpiTile|BigStat)\b/g)].map((m) => `${f}:${s.slice(0, m.index).split('\n').length}`))).toEqual([]);
  });
  it('a page has one answer, and it says in words what its colour means', () => {
    expect(each(['Answer'], (e) => !/\stitle=|\.\.\./.test(e.tag) || !/\slabel=/.test(e.tag))).toEqual([]);
    expect(each(['LinePicture'], (e) => !/\ssays=/.test(e.tag))).toEqual([]);
  });
  it('reading again from another service is the Refresh icon', () => {
    expect(each(['Button'], (e) => labels(e.body).some((t) => /^(Refresh|Refreshing…|Sync|Fetch now|Fetching…)$/.test(t)))).toEqual([]);
  });
  it('the style guide lists the colours the app uses', async () => {
    const guide = readFileSync(path.join(root, '../docs/ui/STYLE-GUIDE.md'), 'utf8');
    const { colors } = (await import('../../tailwind.config.js')).default.theme.extend;
    const { ACCENTS, MENUS, appearanceVars } = await import('./appearance.js');
    const { DARK, LIGHT } = await import('./themeColours.js');
    const [accent, menu] = [ACCENTS[0], MENUS[0]];
    // The stylesheet's defaults and the choices in Settings › Appearance start from the same colours.
    const css = readFileSync(path.join(root, 'index.css'), 'utf8');
    for (const [name, value] of Object.entries(appearanceVars(null)).filter(([k, v]) => /^\d/.test(v) && !k.startsWith('--dark'))) expect(css).toContain(`${name}: ${value};`);
    for (const hex of [accent.main, accent.soft, accent.bright, menu.main, colors.onbright, ...['ink', 'muted', 'line', 'paper', 'surface', 'solid'].flatMap((k) => [LIGHT[k], DARK[k]])]) expect(guide).toContain(hex);
  });
});
