// A box you type in that can also hold details filled in for you. {{contact.email}} shows as a label reading
// "Contact’s email", picked from a menu, so nobody has to know or type the code. What is saved is still the code.
import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { Field, Heading, TextButton, cx, fieldClass } from '../../components/ui.jsx';
import { TAG, describeDetail } from '../../lib/recipeDetails.js';
import ObjectActions from './ObjectActions.jsx';

/** What the boxes inside can offer: { groups: [{ name, options: [{ tag, label }] }], describe: (path) => string }. */
export const Details = createContext({ groups: [], describe: describeDetail });

const escape = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pill = (tag, describe) => `<span class="detail-pill" contenteditable="false" data-tag="${escape(tag)}">${escape(describe(tag.slice(2, -2).trim()))}</span>`;

function toHtml(value, describe) {
  const text = String(value ?? '');
  let html = '';
  let at = 0;
  for (const m of text.matchAll(TAG)) {
    html += escape(text.slice(at, m.index)) + pill(m[0], describe);
    at = m.index + m[0].length;
  }
  html = (html + escape(text.slice(at))).replace(/\r?\n/g, '<br>');
  return html.endsWith('<br>') ? `${html}<br>` : html;
}

function toText(node, root = true) {
  let text = '';
  for (const child of node.childNodes) {
    if (child.nodeType === 3) text += child.data.replace(/\u00a0/g, ' ');
    else if (child.dataset?.tag) text += child.dataset.tag;
    else if (child.nodeName === 'BR') text += '\n';
    else text += `${/^(DIV|P|LI)$/.test(child.nodeName) && text && !text.endsWith('\n') ? '\n' : ''}${toText(child, false)}`;
  }
  // The browser keeps one spare line break at the end so the last empty line can be seen.
  return root && node.lastChild?.nodeName === 'BR' ? text.slice(0, -1) : text;
}

const tidy = (root) => [...root.querySelectorAll('*')].every((el) => el.nodeName === 'BR' || el.dataset.tag) && !/\{\{[^{}]+\}\}/.test([...root.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('\n'));

/** The menu of details, by name. */
export function DetailMenu({ onPick, groups, label = 'Add a detail' }) {
  if (!groups.some((g) => g.options.length)) return null;
  return (
    <ObjectActions label={label} trigger={({ open, toggle }) => (
      <TextButton className="whitespace-nowrap py-1" aria-haspopup="true" aria-expanded={open} onMouseDown={(e) => e.preventDefault()} onClick={toggle}>{label}</TextButton>
    )}>
      {groups.map((g) => (
        <span key={g.name} role="group" aria-label={g.name} className="flex flex-col">
          <Heading as="span" size="label" className="px-2 pb-0.5 pt-1.5">{g.name}</Heading>
          {g.options.map((o) => <button key={o.tag} type="button" onClick={() => onPick(o.tag)}><span className="min-w-0 flex-1">{o.label}</span></button>)}
        </span>
      ))}
    </ObjectActions>
  );
}

export default function DetailField({ label, value, onChange, rows = 1, hint, info, placeholder, className, only = null }) {
  const context = useContext(Details);
  const describe = context.describe || describeDetail;
  const groups = only ? context.groups.map((g) => ({ ...g, options: g.options.filter((o) => only(o)) })).filter((g) => g.options.length) : context.groups;
  const box = useRef(null);
  const shown = useRef(null);
  const place = useRef(null);
  const text = String(value ?? '');

  useLayoutEffect(() => {
    if (shown.current === text) return;
    box.current.innerHTML = toHtml(text, describe);
    shown.current = text;
  }); // the box looks after its own contents while it is typed in

  const changed = () => {
    const root = box.current;
    const next = toText(root);
    if (!tidy(root)) {
      // A code typed or dropped in by hand becomes a label too.
      root.innerHTML = toHtml(next, describe);
      const end = document.createRange();
      end.selectNodeContents(root);
      end.collapse(false);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(end);
    }
    shown.current = next;
    onChange(next);
  };
  const remember = () => {
    const s = window.getSelection();
    if (s.rangeCount && box.current?.contains(s.anchorNode)) place.current = s.getRangeAt(0).cloneRange();
  };
  /** The browser leaves the cursor inside a label it has just added, where nothing can be typed. */
  const stepOut = () => {
    const s = window.getSelection();
    const inside = (s.anchorNode?.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode)?.closest?.('.detail-pill');
    if (!inside) return;
    const after = document.createRange();
    after.setStartAfter(inside);
    s.removeAllRanges();
    s.addRange(after);
  };
  const insert = (raw) => {
    const root = box.current;
    root.focus();
    const range = place.current && root.contains(place.current.startContainer) ? place.current : null;
    const s = window.getSelection();
    if (range) { s.removeAllRanges(); s.addRange(range); } else { s.selectAllChildren(root); s.collapseToEnd(); }
    document.execCommand('insertHTML', false, toHtml(rows > 1 ? raw : raw.replace(/\s*\r?\n\s*/g, ' '), describe));
    stepOut();
    remember();
  };
  const copy = (e) => {
    const s = window.getSelection();
    if (!s.rangeCount || s.isCollapsed) return;
    e.preventDefault();
    const part = document.createElement('div');
    part.append(s.getRangeAt(0).cloneContents());
    e.clipboardData.setData('text/plain', toText(part, false));
    if (e.type === 'cut') document.execCommand('delete');
  };

  return (
    <Field label={label} hint={hint} info={info} className={className} action={<DetailMenu groups={groups} onPick={insert} />}>
      {(id) => (
        <div
          id={id}
          ref={box}
          role="textbox"
          tabIndex={0}
          aria-label={label}
          aria-multiline={rows > 1}
          contentEditable
          suppressContentEditableWarning
          data-placeholder={placeholder}
          data-empty={text ? undefined : ''}
          style={rows > 1 ? { minHeight: `${rows * 1.45 + 1}em` } : undefined}
          className={cx(fieldClass({ tall: true }), 'detail-field w-full')}
          onInput={changed}
          onBlur={remember}
          onKeyUp={remember}
          onMouseUp={remember}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (rows > 1) document.execCommand('insertLineBreak');
          }}
          onClick={(e) => {
            if (!e.target.dataset.tag) return;
            // Pressing a label selects it, so the next pick or a press of Delete replaces it.
            const range = document.createRange();
            range.selectNode(e.target);
            window.getSelection().removeAllRanges();
            window.getSelection().addRange(range);
            remember();
          }}
          onPaste={(e) => { e.preventDefault(); remember(); insert(e.clipboardData.getData('text/plain')); }}
          onCopy={copy}
          onCut={copy}
        />
      )}
    </Field>
  );
}
