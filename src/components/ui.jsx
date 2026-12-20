// Shared UI building blocks. Every page uses these so spacing, type and colour stay consistent.
import { useEffect, useId, useRef, useState } from 'react';

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

export function Card({ title, subtitle, actions, children, className, padded = true }) {
  return (
    <section className={cx('rounded-lg border border-line bg-white', padded && 'p-3 sm:p-4', className)}>
      {(title || actions) && (
        <header className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

const TONES = {
  neutral: 'bg-paper text-ink/80',
  accent: 'bg-teal-soft text-teal',
  success: 'bg-teal-soft text-teal',
  warning: 'bg-amber-50 text-amber-800',
  danger: 'bg-rose-50 text-rose-700',
};

export const TONE_TEXT = {
  neutral: 'text-ink',
  success: 'text-teal',
  warning: 'text-amber-700',
  danger: 'text-rose-700',
  accent: 'text-teal',
};

/** Headline figure card, as on Today. `dark` makes the lead card ink with a lime figure. */
export function Stat({ label, value, hint, dark, tone = 'neutral' }) {
  return (
    <div className={cx('min-w-0 rounded-lg px-3 py-2.5 sm:px-4 sm:py-3', dark ? 'bg-ink text-white' : 'border border-line bg-white')}>
      <div className={cx('truncate text-[11px] font-medium uppercase tracking-wide', dark ? 'text-white/70' : 'text-muted')}>{label}</div>
      <div className={cx('mt-0.5 truncate font-display text-xl font-bold tabular-nums sm:text-2xl', dark ? (tone === 'danger' ? 'text-rose-300' : 'text-lime') : TONE_TEXT[tone])}>{value}</div>
      {hint && <div className={cx('truncate text-xs', dark ? 'text-white/60' : 'text-muted')} title={typeof hint === 'string' ? hint : undefined}>{hint}</div>}
    </div>
  );
}

export function Tag({ tone = 'neutral', children, className, title }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium', TONES[tone], className)}>
      {children}
    </span>
  );
}

export function Metric({ label, value, hint, tone = 'neutral', size = 'md' }) {
  return (
    <div className="min-w-0 rounded-lg bg-paper px-3 py-2">
      <div className="truncate text-xs font-medium text-muted">{label}</div>
      <div className={cx('font-semibold tabular-nums', size === 'lg' ? 'text-xl' : 'text-lg', TONE_TEXT[tone])}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted">{hint}</div>}
    </div>
  );
}

export function Button({ variant = 'secondary', size = 'md', className, children, ...props }) {
  const styles = {
    primary: 'bg-ink text-white hover:bg-ink-soft border-ink',
    accent: 'bg-lime text-ink hover:brightness-95 border-lime',
    secondary: 'bg-white text-ink hover:bg-paper border-line',
    ghost: 'bg-transparent text-ink/80 hover:bg-paper border-transparent',
    danger: 'bg-white text-rose-700 hover:bg-rose-50 border-rose-200',
  };
  const sizes = { sm: 'h-7 px-2.5 text-xs', md: 'h-8 px-3 text-sm' };
  return (
    <button
      type="button"
      className={cx('inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition disabled:cursor-not-allowed disabled:opacity-50', styles[variant], sizes[size], className)}
      {...props}
    >
      {children}
    </button>
  );
}

export function Segmented({ value, onChange, options, size = 'md', label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-md border border-line bg-white p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cx(
            'whitespace-nowrap rounded font-medium transition',
            size === 'sm' ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-1 text-sm',
            value === o.value ? 'bg-ink text-white' : 'text-muted hover:bg-paper',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children, className }) {
  const id = useId();
  return (
    <div className={cx('flex flex-col gap-1', className)}>
      {label && (
        <label htmlFor={id} className="text-xs font-medium text-muted">
          {label}
        </label>
      )}
      {typeof children === 'function' ? children(id) : children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

const inputClass =
  'h-9 w-full rounded-md border border-line bg-white px-2.5 text-sm text-ink placeholder:text-muted/70 focus:border-teal focus:outline-none focus:ring-2 focus:ring-teal-soft';

export function TextInput({ label, hint, value, onChange, className, ...props }) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id) => <input id={id} className={inputClass} value={value ?? ''} onChange={(e) => onChange(e.target.value)} {...props} />}
    </Field>
  );
}

export function Select({ label, hint, value, onChange, options, className, disabled, 'aria-label': ariaLabel }) {
  return (
    <Field label={label} hint={hint} className={className}>
      {(id) => (
        <select id={id} aria-label={ariaLabel} disabled={disabled} className={inputClass} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function TextArea({ label, value, onChange, rows = 4, className, ...props }) {
  return (
    <Field label={label} className={className}>
      {(id) => (
        <textarea
          id={id}
          rows={rows}
          className={cx(inputClass, 'h-auto py-2')}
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
export function NumberInput({ label, hint, value, onChange, kind = 'number', step, min, max, className, suffix }) {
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
    <Field label={label} hint={hint} className={className}>
      {(id) => (
        <div className="relative">
          {prefix && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted/70">{prefix}</span>}
          <input
            id={id}
            inputMode="decimal"
            className={cx(inputClass, 'tabular-nums', prefix && 'pl-7', unit && 'pr-9')}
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
          {unit && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted/70">{unit}</span>}
        </div>
      )}
    </Field>
  );
}

/** Labelled slider with live value. */
export function Slider({ label, value, onChange, min, max, step = 1, format = (v) => v }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)_72px] items-center gap-3 py-1">
      <label htmlFor={id} className="text-sm text-muted">
        {label}
      </label>
      <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-ink" />
      <span className="text-right text-sm font-semibold tabular-nums text-ink">{format(value)}</span>
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input type="checkbox" className="peer sr-only" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
        <span className="h-5 w-9 rounded-full bg-line transition peer-checked:bg-ink peer-focus-visible:ring-2 peer-focus-visible:ring-teal/40" />
        <span className="absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition peer-checked:translate-x-4" />
      </span>
      <span>
        <span className="block text-sm text-ink">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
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
            'whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition',
            active === t.id ? 'border-teal text-ink' : 'border-transparent text-muted hover:text-ink',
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
    <div className="flex flex-col items-center rounded-lg border border-dashed border-line bg-white px-4 py-6 text-center">
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      {body && <p className="mt-1 max-w-md text-sm text-muted">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Notice({ tone = 'neutral', children }) {
  const styles = {
    neutral: 'border-line bg-paper text-ink/80',
    warning: 'border-amber-200 bg-amber-50 text-amber-900',
    danger: 'border-rose-200 bg-rose-50 text-rose-800',
    success: 'border-teal/20 bg-teal-soft text-teal',
  };
  return <div className={cx('rounded-lg border px-3 py-2 text-sm', styles[tone])}>{children}</div>;
}

export function Row({ label, value, strong, tone, hint }) {
  return (
    <div className={cx('flex items-baseline justify-between gap-3 border-t border-line py-1.5 text-sm first:border-t-0', strong && 'font-semibold')}>
      <span className={strong ? 'text-ink' : 'text-muted'}>
        {label}
        {hint && <span className="ml-1 text-xs font-normal text-muted/70">{hint}</span>}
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
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-contain bg-ink/40 p-2 sm:p-8" onMouseDown={onClose}>
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx('w-full rounded-lg bg-white text-left shadow-xl outline-none', wide ? 'max-w-3xl' : 'max-w-lg')}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-muted hover:bg-paper" aria-label="Close">
            ✕
          </button>
        </header>
        <div className="px-4 py-3">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-2.5">{footer}</footer>}
      </div>
    </div>
  );
}

export function Spinner({ label = 'Loading' }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-muted">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-ink" aria-hidden="true" />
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
