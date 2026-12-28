// Small pieces the strategy planner's screens share.
import { useEffect, useId, useState } from 'react';
import { Heading, IconButton, Input, Picker, cx } from '../../components/ui.jsx';
import { percent, pounds } from '../../lib/strategyPlan.js';

const written = (v, kind) => (v == null ? '' : kind === 'money' ? pounds(v) : kind === 'percent' ? percent(v, 2) : String(v));
/** What was typed as a number: "£20k", "5.5%" and "1,400" all work. null when it isn't one. */
export function readAmount(text, kind) {
  const m = String(text).replace(/[£,%\s]/g, '').replace('−', '-').match(/^(-?\d*\.?\d+)(k)?$/i);
  if (!m) return null;
  const n = Number(m[1]) * (m[2] ? 1000 : 1);
  return kind === 'percent' ? n / 100 : n;
}

/** One figure you can type over. It counts once you leave the box or press Enter, so the plan doesn't jump while you type. */
export function Amount({ kind = 'money', value, onCommit, label, id, className, fit, ...props }) {
  const [text, setText] = useState(null);
  const shown = written(value, kind);
  useEffect(() => setText(null), [value]);
  const done = () => {
    if (text !== null && text !== shown) { const n = readAmount(text, kind); if (n !== null) onCommit(n); }
    setText(null);
  };
  const now = text ?? shown;
  return (
    <Input id={id} aria-label={label} inputMode="decimal" autoComplete="off" value={now} {...props} {...(fit && { style: { width: `${Math.max(3, now.length) + 3}ch` } })}
      className={cx('tabular-nums', className)} onFocus={(e) => { setText(shown); const box = e.target; requestAnimationFrame(() => box.select()); }} onChange={(e) => setText(e.target.value)} onBlur={done}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setText(null); } }} />
  );
}

/** A row in the side panel: what it is and where the figure came from on the left, the box on the right. */
export function PanelRow({ label, from, mine, onReset, children }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-line py-1.5">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-sm leading-snug">{label}</label>
        {(from || mine) && <span className={cx('text-xs', mine ? 'font-medium text-ink' : 'text-muted')}>{mine ? 'Yours' : from}</span>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {mine && onReset && <IconButton icon="refresh" label={`Undo your figure for ${label.toLowerCase()}`} onClick={onReset} />}
        {children(id)}
      </div>
    </div>
  );
}
export function PanelAmount({ label, from, mine, onReset, ...props }) {
  return <PanelRow label={label} from={from} mine={mine} onReset={onReset}>{(id) => <Amount id={id} className="w-28 text-right" {...props} />}</PanelRow>;
}
export function PanelPick({ label, from, mine, onReset, value, onPick, options }) {
  return (
    <PanelRow label={label} from={from} mine={mine} onReset={onReset}>
      {(id) => <Picker id={id} className="w-48" value={value} onChange={(e) => onPick(e.target.value)}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</Picker>}
    </PanelRow>
  );
}
export const PanelGroup = ({ title, children }) => <section>{title && <Heading className="mb-1">{title}</Heading>}{children}</section>;

/** A line in a small sum. */
export const Line = ({ label, value, total }) => <div className={cx('flex justify-between gap-3 py-1.5 text-sm', total ? 'font-semibold' : 'border-b border-line')}><span>{label}</span><span className="tabular-nums">{value}</span></div>;

export function PanelFrame({ title, onClose, footer, children }) {
  return (
    <>
      <div className="flex items-center gap-2 border-b border-line py-2 pl-4 pr-2"><Heading as="h2" size="title" className="flex-1">{title}</Heading><IconButton label="Close panel" onClick={onClose} /></div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">{children}</div>
      {footer && <div className="border-t border-line px-4 py-3">{footer}</div>}
    </>
  );
}

/** A heading for a part of the page, with what goes beside it. */
export const PartHead = ({ title, hint, children }) => <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2"><Heading as="h2" size="title">{title}</Heading>{hint && <span className="text-sm text-muted">{hint}</span>}{children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}</div>;

/** One bar in a list of them, from `from` to `to` out of 1. */
export const BarLine = ({ label, value, from = 0, to, colour }) => (
  <div className="grid min-h-8 grid-cols-[minmax(0,13rem)_minmax(0,1fr)_5.5rem] items-center gap-3 text-sm">
    <span>{label}</span>
    <span className="relative h-4"><i className="absolute inset-y-0 rounded-sm" style={{ left: `${from * 100}%`, width: `${Math.max(0.6, (to - from) * 100)}%`, background: colour }} /></span>
    <span className="text-right font-medium tabular-nums">{value}</span>
  </div>
);
