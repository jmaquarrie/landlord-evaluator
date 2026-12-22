import { createPortal } from 'react-dom';
import { Info } from './Info.jsx';

export { Info };
// Shared UI building blocks — ClickUp 3.0 inspired density, crisp micro-borders and mobile-friendly touch targets.
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

const FoldContext = createContext(null);

/**
 * A long settings page as a short list: every titled Card inside starts closed and opens in place.
 * The box at the top finds a card by its title or hint. Sections inside return their cards in a
 * fragment, not a spaced div, so this one gap sets the space between every card.
 */
export function FoldingCards({ children, placeholder = 'Find a setting' }) {
  const [query, setQuery] = useState('');
  return (
    <div className="flex flex-col gap-2">
      <input type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={(e) => setQuery(e.target.value)}
        className="h-8 w-full rounded-lg border border-line bg-white px-2.5 text-xs placeholder:text-muted/70 focus:border-brand focus:outline-none sm:w-72" />
      <FoldContext.Provider value={{ query: query.trim().toLowerCase() }}>{children}</FoldContext.Provider>
    </div>
  );
}

function FoldedCard({ query, title, subtitle, info, actions, children, className, padded }) {
  const [open, setOpen] = useState(false);
  if (query && !`${title} ${typeof info === 'string' ? info : ''}`.toLowerCase().includes(query)) return null;
  return (
    <section className={cx('rounded-xl border border-line bg-white shadow-card', className)}>
      <div className="flex items-center gap-1.5 pr-3">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-[40px] min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left">
          <svg viewBox="0 0 16 16" className={cx('h-3 w-3 shrink-0 text-muted transition', open && 'rotate-90')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 4 4 4-4 4" /></svg>
          <h2 className="shrink-0 text-[13px] font-semibold tracking-tight text-ink">{title}</h2>
          {subtitle && <span className="min-w-0 truncate text-[11px] text-muted">{subtitle}</span>}
        </button>
        {info && <Info>{info}</Info>}
        {open && actions}
      </div>
      {open && <FoldContext.Provider value={null}><div className={cx('border-t border-line', padded && 'p-3 sm:p-3.5')}>{children}</div></FoldContext.Provider>}
    </section>
  );
}

export function Card(props) {
  const fold = useContext(FoldContext);
  if (fold && typeof props.title === 'string' && !props.onHeaderClick) return <FoldedCard {...props} query={fold.query} padded={props.padded !== false} />;
  return <PlainCard {...props} />;
}

function PlainCard({ title, subtitle, info, actions, children, className, padded = true, onHeaderClick, collapsed }) {
  return (
    <section onClick={collapsed ? onHeaderClick : undefined} className={cx('rounded-xl border border-line bg-white shadow-card', collapsed && 'cursor-pointer self-start', padded && 'p-3 sm:p-3.5', className)}>
      {(title || actions) && (
        <header onClick={collapsed ? undefined : onHeaderClick} className={cx('flex flex-wrap items-center justify-between gap-x-2 gap-y-1',!collapsed && 'mb-2',onHeaderClick && 'cursor-pointer')}>
          <div className="min-w-0">
            {title && (
              <div className="flex items-center gap-1.5">
                <h2 className="min-w-0 text-[13px] font-semibold tracking-tight text-ink sm:text-sm">{title}</h2>
                {info && <Info>{info}</Info>}
              </div>
            )}
            {subtitle && <p className="text-[11px] leading-snug text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-1.5">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

const TONES = {
  neutral: 'bg-paper text-ink/80 ring-1 ring-inset ring-line',
  accent: 'bg-brand-soft text-brand ring-1 ring-inset ring-brand/15',
  success: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  warning: 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-500/20',
  danger: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-500/20',
  info: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-500/20',
  purple: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-500/20',
  solidSuccess: 'bg-emerald-600 text-white',
  solidInfo: 'bg-sky-600 text-white',
  solidWarning: 'bg-amber-500 text-white',
  solidDanger: 'bg-rose-600 text-white',
  solidPurple: 'bg-indigo-600 text-white',
};

export const TONE_TEXT = {
  neutral: 'text-ink',
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  danger: 'text-rose-700',
  accent: 'text-brand',
  info: 'text-sky-700',
  purple: 'text-indigo-700',
};

/** Headline figure card, compact ClickUp bento style. All cards share a uniform white style (F-121). */
export function Stat({ label, value, hint, info, dark: _dark, tone = 'neutral' }) {
  return (
    <div className="h-full min-w-0 rounded-xl border border-line bg-white px-3 py-2 shadow-card">
      <div className="flex items-center gap-1">
        <span className="truncate text-[10.5px] font-semibold uppercase tracking-wide text-muted">{label}</span>
        {info && <Info>{info}</Info>}
      </div>
      <div className={cx('mt-0.5 truncate font-display text-lg font-bold leading-tight tabular-nums sm:text-xl', TONE_TEXT[tone] || 'text-ink')}>{value}</div>
      {hint && <div className="truncate text-[11px] leading-tight text-muted" title={typeof hint === 'string' ? hint : undefined}>{hint}</div>}
    </div>
  );
}

export function Tag({ tone = 'neutral', children, className, title }) {
  return (
    <span title={title} className={cx('chip inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-none tracking-tight', TONES[tone] || TONES.neutral, className)}>
      {children}
    </span>
  );
}

export function Metric({ label, value, hint, tone = 'neutral', size = 'md' }) {
  return (
    <div className="min-w-0 rounded-lg border border-line/70 bg-paper/70 px-2.5 py-1.5">
      <div className="truncate text-[11px] font-medium text-muted">{label}</div>
      <div className={cx('font-semibold leading-tight tabular-nums', size === 'lg' ? 'text-lg' : 'text-base', TONE_TEXT[tone] || 'text-ink')}>{value}</div>
      {hint && <div className="mt-0.5 text-[11px] leading-tight text-muted">{hint}</div>}
    </div>
  );
}

/** Every button. Pass `href` for one that goes somewhere, so it is a real link that looks the same. */
export function Button({ variant = 'secondary', size = 'md', className, children, href, ...props }) {
  const styles = {
    primary: 'bg-brand-bright text-ink hover:brightness-95 border-brand-bright font-semibold shadow-card',
    secondary: 'bg-white text-ink hover:bg-paper border-line shadow-card',
    ghost: 'bg-transparent text-ink/80 hover:bg-paper border-transparent',
    danger: 'bg-white text-rose-700 hover:bg-rose-50 border-rose-200',
  };
  const sizes = {
    sm: 'h-7 min-h-[30px] sm:min-h-0 px-2 text-xs',
    md: 'h-8 min-h-[34px] sm:min-h-0 px-2.5 text-[13px]',
  };
  const look = cx('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border font-medium transition disabled:cursor-not-allowed disabled:opacity-50', styles[variant], sizes[size], className);
  if (href) return <a href={href} className={look} {...props}>{children}</a>;
  return <button type="button" className={look} {...props}>{children}</button>;
}

const GLYPHS = {
  close: 'm4 4 8 8M12 4l-8 8',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  add: 'M8 3v10M3 8h10',
  up: 'm4 10 4-4 4 4',
  down: 'm4 6 4 4 4-4',
  left: 'm10 4-4 4 4 4',
  right: 'm6 4 4 4-4 4',
};

export function Glyph({ name, className }) {
  return (
    <svg viewBox="0 0 16 16" className={cx('h-3.5 w-3.5 shrink-0', className)} fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 2.4 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={GLYPHS[name]} />
    </svg>
  );
}

/** A button that is only an icon: close, remove, move, or the ⋯ menu. `label` says what it does. */
export function IconButton({ icon = 'close', label, tone = 'neutral', className, ...props }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx('icon-button inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition disabled:cursor-not-allowed disabled:opacity-40',
        tone === 'danger' ? 'hover:bg-rose-50 hover:text-rose-700' : 'hover:bg-paper hover:text-ink', className)}
      {...props}
    >
      <Glyph name={icon} />
    </button>
  );
}

/** A small action inside text, a card or a list row that doesn't deserve a box. `inherit` for notices. */
export function TextButton({ tone = 'brand', className, children, href, ...props }) {
  const tones = {
    brand: 'text-xs text-brand',
    muted: 'text-xs text-muted hover:text-ink',
    danger: 'text-xs text-rose-700',
    inherit: 'underline',
  };
  const look = cx('font-medium hover:underline disabled:cursor-not-allowed disabled:opacity-40', tones[tone], className);
  if (href) return <a href={href} className={look} {...props}>{children}</a>;
  return <button type="button" className={look} {...props}>{children}</button>;
}

/** The way back to the list a record came from. Names the list, not "Back". */
export function BackLink({ className, children, href, ...props }) {
  const look = cx('mb-1 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-ink', className);
  const inner = <><Glyph name="left" className="h-3 w-3" />{children}</>;
  if (href) return <a href={href} className={look} {...props}>{inner}</a>;
  return <button type="button" className={look} {...props}>{inner}</button>;
}

export function Segmented({ value, onChange, options, size = 'md', label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-lg border border-line bg-paper p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'whitespace-nowrap rounded-md font-medium transition',
            size === 'sm' ? 'px-2 py-1 text-[11px] sm:py-0.5 sm:text-xs' : 'px-2.5 py-1 text-xs sm:text-[13px]',
            value === o.value ? 'bg-white text-ink shadow-sm ring-1 ring-line/80' : 'text-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, info, children, className }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-0.5', className)}>
      {label && (
        <div className="flex items-center gap-1">
          <label htmlFor={id} className="text-[11px] font-medium text-muted">{label}</label>
          {info && <Info>{info}</Info>}
        </div>
      )}
      {typeof children === 'function' ? children(id) : children}
      {hint && <p className="text-[11px] text-muted">{hint}</p>}
    </div>
  );
}

const inputClass =
  'h-9 sm:h-8 w-full rounded-lg border border-line bg-white px-2.5 text-[13px] text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand-soft';

export function TextInput({ label, hint, info, value, onChange, className, ...props }) {
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => <input id={id} className={inputClass} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...props} />}
    </Field>
  );
}

export function Select({ label, hint, info, value, onChange, options, className, disabled, 'aria-label': ariaLabel }) {
  const hasGroups = options.some((o) => o.group);
  const grouped = hasGroups
    ? options.reduce((acc, o) => {
        const g = o.group || '';
        const last = acc.find((x) => x.group === g);
        if (last) last.items.push(o);
        else acc.push({ group: g, items: [o] });
        return acc;
      }, [])
    : null;
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => (
        <select id={id} aria-label={ariaLabel} disabled={disabled} className={inputClass} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          {grouped
            ? grouped.map((sec) =>
                sec.group ? (
                  <optgroup key={sec.group} label={sec.group}>
                    {sec.items.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  sec.items.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))
                ),
              )
            : options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
        </select>
      )}
    </Field>
  );
}

export function TextArea({ label, hint, info, value, onChange, rows = 3, className, ...props }) {
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => (
        <textarea
          id={id}
          rows={rows}
          className={cx(inputClass, 'h-auto py-1.5')}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          {...props}
        />
      )}
    </Field>
  );
}

/**
 * Number input that formats as you leave it. kind: 'money' | 'percent' | 'number'.
 * Percent values are stored as fractions (0.05) and shown as 5.
 */
export function NumberInput({ label, hint, info, value, onChange, kind = 'number', step, min, max, className, suffix }) {
  const toText = (v) => {
    if (!Number.isFinite(v)) return '';
    if (kind === 'percent') return String(Math.round(v * 10000) / 100);
    if (kind === 'money') return Math.round(v).toLocaleString('en-GB');
    return String(v);
  };
  const [text, setText] = useState(toText(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(toText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);
  const commit = (raw) => {
    const n = Number(String(raw).replace(/[^0-9.\-]/g, ''));
    if (raw === '' || !Number.isFinite(n)) return;
    let v = kind === 'percent' ? n / 100 : n;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    onChange(v);
  };
  const prefix = kind === 'money' ? '£' : null;
  const unit = suffix ?? (kind === 'percent' ? '%' : null);
  return (
    <Field label={label} hint={hint} info={info} className={className}>
      {(id) => (
        <div className="relative">
          {prefix && <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted/70">{prefix}</span>}
          <input
            id={id}
            inputMode="decimal"
            className={cx(inputClass, 'tabular-nums', prefix && 'pl-6', unit && 'pr-8')}
            value={text}
            step={step}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              commit(text);
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            onChange={(e) => {
              setText(e.target.value);
              commit(e.target.value);
            }}
          />
          {unit && <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted/70">{unit}</span>}
        </div>
      )}
    </Field>
  );
}

/** Labelled slider with live value. */
export function Slider({ label, value, onChange, min, max, step = 1, format = (v) => v }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,130px)_minmax(0,1fr)_68px] items-center gap-2.5 py-0.5">
      <label htmlFor={id} className="text-[13px] text-muted">
        {label}
      </label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-ink" />
      <span className="text-right text-[13px] font-semibold tabular-nums text-ink">{format(value)}</span>
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, info }) {
  const control = (
    <label className="flex cursor-pointer items-start gap-2">
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-line transition peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/40" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition peer-checked:translate-x-4" />
      </span>
      <span>
        <span className="block text-[13px] leading-snug text-ink">{label}</span>
        {hint && <span className="block text-[11px] leading-snug text-muted">{hint}</span>}
      </span>
    </label>
  );
  return info ? <div className={cx('flex gap-1.5', hint ? 'items-start' : 'items-center')}>{control}<span className={hint ? 'mt-0.5' : undefined}><Info>{info}</Info></span></div> : control;
}

/** One filter or choice in a row of pills. Use for every "pick a view/filter" row that isn't a Segmented. */
export function Chip({ active, count, className, children, ...props }) {
  return (
    <button
      type="button"
      aria-pressed={!!active}
      className={cx(
        'inline-flex h-7 min-h-[30px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0',
        active ? 'border-brand/40 bg-brand-soft text-brand' : 'border-line bg-white text-muted hover:border-brand/30 hover:text-ink',
        className,
      )}
      {...props}
    >
      {children}
      {count !== undefined && <span className="tabular-nums opacity-70">{count}</span>}
    </button>
  );
}

export function Tabs({ tabs, active, onChange }) {
  const strip = useRef(null);
  useEffect(() => {
    const nav = strip.current;
    const selected = nav.querySelector('[aria-current="page"]');
    if (!selected) return;
    const {left,right} = selected.getBoundingClientRect();
    const bounds = nav.getBoundingClientRect();
    if (left < bounds.left || right > bounds.right) nav.scrollLeft += left - bounds.left - 12;
  }, [active]);
  return (
    <nav ref={strip} className="no-scrollbar -mb-px flex gap-0.5 overflow-x-auto border-b border-line" aria-label="Sections">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => onChange(t.id)}
          aria-current={active === t.id ? 'page' : undefined}
          className={cx(
            'whitespace-nowrap border-b-2 px-2 py-1.5 text-[12.5px] font-semibold transition',
            active === t.id ? 'border-brand text-ink' : 'border-transparent text-muted hover:text-ink',
          )}
        >
          {t.label}
        </button>
      ))}
    </nav>
  );
}

export function EmptyState({ title, body, action }) {
  return (
    <div className="flex flex-col items-center rounded-xl border border-dashed border-line bg-white px-4 py-5 text-center">
      <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
      {body && <p className="mt-1 max-w-md text-xs text-muted">{body}</p>}
      {action && <div className="mt-2.5">{action}</div>}
    </div>
  );
}

export function Notice({ tone = 'neutral', children }) {
  const styles = {
    neutral: 'border-line bg-paper text-ink/80',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    danger: 'border-rose-200 bg-rose-50 text-rose-800',
    success: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  };
  return <div className={cx('rounded-lg border px-2.5 py-1.5 text-xs leading-snug sm:text-[13px]', styles[tone])}>{children}</div>;
}

export function Row({ label, value, strong, tone, hint, info }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-2 border-t border-line/80 py-1 text-[13px] first:border-t-0', strong && 'font-semibold')}>
      <span className={strong ? 'text-ink' : 'text-muted'}>
        {label}
        {hint && <span className="ml-1 text-[11px] font-normal text-muted/70">{hint}</span>}
        {info && <span className="ml-1"><Info>{info}</Info></span>}
      </span>
      <span className={cx('tabular-nums', tone ? TONE_TEXT[tone] : 'text-ink')}>{value}</span>
    </div>
  );
}

export function Modal({ open, title, onClose, children, footer, wide }) {
  const panel = useRef(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    if (!panel.current.contains(previous)) panel.current.focus({preventScroll:true});
    return () => previous?.focus?.({preventScroll:true});
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (dialogs[dialogs.length - 1] === panel.current) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="modal-overlay fixed inset-0 z-[100] flex items-end justify-center overflow-y-auto overscroll-contain bg-ink/45 backdrop-blur-[1px] sm:items-start sm:p-6" onMouseDown={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx('flex min-w-0 max-h-[90dvh] w-full flex-col rounded-t-2xl bg-white text-left shadow-float outline-none sm:mt-4 sm:max-h-[calc(100dvh-3rem)] sm:rounded-xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
          <h2 className="truncate text-[15px] font-semibold text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose} />
        </header>
        <div className={cx('min-h-0 min-w-0 flex-1 overflow-auto px-4 py-3.5', !footer && 'pb-safe')}>{children}</div>
        {footer && <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-line bg-paper/40 px-4 py-2.5 pb-safe">{footer}</footer>}
      </div>
    </div>, document.body
  );
}

export function Spinner({ label = 'Loading' }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs text-muted">
      <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-brand" aria-hidden="true" />
      {label}
    </span>
  );
}

export function verdictTone(verdict) {
  return { works: 'success', tight: 'warning', fails: 'danger' }[verdict] ?? 'neutral';
}

export function scoreTone(score) {
  if (score >= 75) return 'success';
  if (score >= 55) return 'warning';
  return 'danger';
}
