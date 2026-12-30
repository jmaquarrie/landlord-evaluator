import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Glyph, IconButton, InMenu } from '../../components/ui.jsx';
import { actionMenuLayout } from '../../lib/actionMenuLayout.js';

const controls = 'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]';
const visible = panel => [...panel.querySelectorAll(controls)].filter(el => el.getClientRects().length && !el.closest('[hidden],[inert]'));
const editing = el => el.matches('input,textarea,select,[contenteditable=true]');

// Shared by record actions, list rows, right-click menus and custom triggers.
// Keep forms mounted after closing so a dialog opened by an action survives.
export function ActionPanel({ id, label, anchor, onClose, children, wide, keepOpen, menu, start, onPointerEnter, onPointerLeave }) {
  const panel = useRef(null);
  const dismiss = useRef(onClose);
  const search = useRef({ at: 0, text: '' });
  useLayoutEffect(() => { dismiss.current = onClose; });
  useLayoutEffect(() => {
    if (!anchor) return;
    const box = panel.current;
    const { trigger, point, last, hover } = anchor;
    const viewport = window.visualViewport;
    const position = () => {
      const rect = point || trigger.getBoundingClientRect();
      const view = viewport || { width: window.innerWidth, height: window.innerHeight };
      const opts = { start: start || !!point, wide };
      box.style.width = actionMenuLayout(rect, view, opts).width + 'px';
      const height = box.scrollHeight + box.offsetHeight - box.clientHeight;
      const layout = actionMenuLayout(rect, view, { ...opts, height });
      for (const [key, value] of Object.entries(layout)) box.style[key] = value + 'px';
    };
    position();
    box.scrollTop = 0;
    search.current.text = '';
    const inside = e => box.contains(e.target) || trigger.contains(e.target);
    function outside(e) {
      if (!inside(e)) dismiss.current();
    }
    function key(e) {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (!inside(e) && e.target.closest?.('[role="dialog"]')) return;
      e.preventDefault();
      dismiss.current();
      trigger.focus({ preventScroll: true });
    }
    function scroll(e) {
      if (e.target instanceof Node && box.contains(e.target)) return;
      if (point || !trigger.isConnected) dismiss.current();
      else position();
    }
    // A sibling menu opened from the keyboard has no outside pointer event.
    const another = () => dismiss.current();
    document.dispatchEvent(new Event('nectar:menu-open'));
    document.addEventListener('nectar:menu-open', another);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', key, true);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', scroll, true);
    viewport?.addEventListener('resize', position);
    viewport?.addEventListener('scroll', position);
    const observer = new ResizeObserver(position);
    observer.observe(box);
    if (!hover) {
      const rows = visible(box);
      const first = last ? rows.at(-1) : rows[0];
      (first || box).focus({ preventScroll: true });
      if (last) box.scrollTop = box.scrollHeight;
    }
    return () => {
      observer.disconnect();
      document.removeEventListener('nectar:menu-open', another);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', key, true);
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', scroll, true);
      viewport?.removeEventListener('resize', position);
      viewport?.removeEventListener('scroll', position);
    };
  }, [anchor, wide, start]);

  function navigate(e) {
    if (!anchor || !panel.current.contains(e.target) || e.defaultPrevented || e.isComposing) return;
    const rows = visible(panel.current);
    const index = rows.indexOf(document.activeElement);
    if (e.key === 'Tab') {
      if (e.shiftKey ? index <= 0 : index === rows.length - 1) {
        anchor.trigger.focus({ preventScroll: true });
        onClose();
      }
      return;
    }
    if (!rows.length || editing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    let target;
    if (e.key === 'Home') target = rows[0];
    else if (e.key === 'End') target = rows.at(-1);
    else if (e.key === 'ArrowDown') target = rows[(index + 1) % rows.length];
    else if (e.key === 'ArrowUp') target = rows[(index + rows.length - 1) % rows.length];
    else if (e.key.length === 1 && e.key !== ' ') {
      const now = Date.now();
      const text = (now - search.current.at < 650 ? search.current.text : '') + e.key.toLowerCase();
      search.current = { text, at: now };
      target = [...rows.slice(index + 1), ...rows.slice(0, index + 1)].find(row =>
        (row.getAttribute('aria-label') || row.textContent).trim().toLowerCase().startsWith(text));
    } else return;
    e.preventDefault();
    e.stopPropagation();
    target?.focus();
  }

  return createPortal(
    <div id={id} ref={panel} tabIndex={-1} role={menu ? 'menu' : 'group'} aria-label={label}
      style={anchor ? undefined : { display: 'none' }}
      className={`panel-pop action-menu fixed z-[125] flex flex-col gap-0.5 overflow-y-auto overscroll-contain p-1.5 text-left text-sm ${anchor ? 'anim-pop' : ''}`}
      onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} onKeyDown={navigate}
      onClick={e => {
        e.stopPropagation();
        if (!anchor || !panel.current.contains(e.target) || !e.target.closest('button,a')) return;
        if (keepOpen && !e.target.closest('[data-close-menu]')) return;
        if (panel.current.contains(document.activeElement)) anchor.trigger.focus({ preventScroll: true });
        onClose();
      }}>
      <InMenu.Provider value={!keepOpen}>{children}</InMenu.Provider>
    </div>, document.body);
}

export default function ObjectActions({ children, label = 'Actions', disabled, icon, className, trigger: drawTrigger,
  buttonProps, keepOpen = false, wide = false, menu = false, hover = false, start = false }) {
  const [anchor, setAnchor] = useState(null);
  const trigger = useRef(null);
  const timer = useRef();
  const id = useId();
  const open = !!anchor;
  const clear = () => clearTimeout(timer.current);
  useLayoutEffect(() => () => clearTimeout(timer.current), []);
  function show(last = false, hovering = false) {
    clear();
    const button = trigger.current.querySelector('button,a');
    if (!disabled && button && !button.disabled) setAnchor({ trigger: button, last, hover: hovering });
  }
  function toggle(e) {
    e?.stopPropagation?.();
    if (open && !anchor.hover) setAnchor(null);
    else show();
  }
  const enter = hover ? e => {
    clear();
    if (!open && e.currentTarget.contains(e.target) && e.pointerType === 'mouse') show(false, true);
  } : undefined;
  const leave = hover ? () => {
    clear();
    timer.current = setTimeout(() => setAnchor(a => a?.hover ? null : a), 160);
  } : undefined;
  const props = { disabled, className, 'aria-expanded': open, 'aria-controls': open ? id : undefined,
    'aria-haspopup': menu ? 'menu' : undefined, onClick: toggle };
  return <span ref={trigger} className="inline-flex" onPointerEnter={enter} onPointerLeave={leave}
    onKeyDown={e => {
      if (!e.currentTarget.contains(e.target) || !['ArrowDown','ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      show(e.key === 'ArrowUp');
    }}>
    {drawTrigger ? drawTrigger({ open, toggle, id })
      : icon ? <IconButton icon={icon} label={label} {...props} />
      : <Button {...props} {...buttonProps}>{label}<Glyph name="down" className="text-muted" /></Button>}
    {(open || !menu) && <ActionPanel id={id} label={label === 'Actions' ? 'Record actions' : label}
      anchor={anchor} onClose={() => setAnchor(null)} menu={menu} wide={wide} keepOpen={keepOpen} start={start}
      onPointerEnter={hover ? clear : undefined} onPointerLeave={leave}>{children}</ActionPanel>}
  </span>;
}
