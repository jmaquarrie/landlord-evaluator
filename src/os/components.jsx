import { menuOrder } from '../lib/menuOrder.js';
import { menuIcon } from '../lib/menuIcons.js';
import { useComputer, usePhone } from '../lib/phone.js';
import { columnIcon } from '../lib/columnIcons.js';
import { dayMonth } from './format.js';
import ObjectActions from './components/ObjectActions.jsx';
// Building blocks shared by the NectarOS screens.
import { createPortal } from 'react-dom';
import { Suspense, createContext, lazy, useContext, useEffect, useRef, useState } from 'react';
import { Button, Card, CardCorner, CardLink, CornerEnd, cx, EmptyState, RefreshButton, Info, Notice, Select, LogoLoader, Spinner, Tag, TextInput, Toggle, Chip, IconButton, TextButton, Heading, DataTable, Input, Glyph, useSaidAbove } from '../components/ui.jsx';
// Drive picker loads only when opened, keeping it out of the first page load.
const DriveFiles = lazy(() => import('./DriveFiles.jsx'));
import { useStore } from '../state/store.jsx';
import { api, openAttachment, useLoad } from './api.js';
import { confirmDialog } from './ConfirmDialog.jsx';
import { useSession } from './session.jsx';
import { passkeysSupported } from '../lib/webauthn.js';

export const FALLBACK_COLOR = '#5B6660';

export function EntityDot({ entity, className }) {
  return (
    <span
      aria-hidden="true"
      className={cx('inline-block h-2 w-2 shrink-0 rounded-full', className)}
      style={{ background: entity?.color || FALLBACK_COLOR }}
    />
  );
}

export function EntityChip({ id }) {
  const { entityById } = useSession();
  const e = entityById[id];
  if (!e) return <span className="text-sm text-muted">—</span>;
  return (
    <span className="chip border border-line bg-surface text-ink">
      <EntityDot entity={e} />
      {e.name}
    </span>
  );
}

/** Set by the app shell when a section bar (title + page tabs) is shown above the page. */
export const SectionBarContext = createContext(null);
/** The phone's top bar: { slot, pin, setTaken }. A page's main button and menu go there. null on a page that is out of sight. */
export const PhoneBarContext = createContext(null);

/** Where a page's buttons go on a computer: the right of the top bar, before the bell. null on a page that is out of sight. */
export const TopActionsContext = createContext(null);
/** A page's buttons: in the top bar on a computer, and where they are written, in `className`, on anything smaller. */
export function TopActions({ className, children }) {
  const slot = useContext(TopActionsContext);
  if (useComputer() && slot) return createPortal(children, slot);
  return <div className={className}>{children}</div>;
}

/** Gives the open record's name to the bar at the top. Set by the app shell. `phone`: say it there on a phone too. */
export const RecordNameContext = createContext(() => {});
export function useRecordName(name, phone = false) {
  const tell = useContext(RecordNameContext);
  useEffect(() => {
    const path = window.location.hash.slice(2).split('?')[0].split('/').slice(0, 2).join('/');
    if (typeof name === 'string' && name && path.includes('/')) tell(path, name, phone);
  }, [tell, name, phone]);
}

/** True when the section bar above the page already shows this title, so the page need not repeat it. */
export function useTitleInBar(title) {
  const bar = useContext(SectionBarContext);
  if (!bar || typeof title !== 'string') return false;
  const t = title.trim().toLowerCase();
  return [bar.title, bar.group, bar.tab].some((x) => t === String(x || '').toLowerCase());
}

/**
 * A page's buttons, always in this order whatever the page passes: facts and the view switch (`actions`),
 * refresh, Actions, then the one orange button (`main`). A menu of one choice is a plain button.
 */
export function PageActions({ actions, refresh, menu, main }) {
  const items = (menu || []).filter(Boolean);
  const choices = items.filter((i) => i !== 'divider');
  return (
    <>
      {actions}
      {refresh && <RefreshButton {...refresh} />}
      {choices.length === 1 ? <Button variant={choices[0].danger ? 'danger' : undefined} disabled={choices[0].disabled} onClick={choices[0].onClick}>{choices[0].label}</Button>
        : choices.length > 1 && <ActionsMenu items={items} />}
      {main && <Button variant="primary" disabled={main.disabled} href={main.href} onClick={main.onClick}>{main.label}</Button>}
    </>
  );
}

/** On a phone: the one orange button as a +, and everything else in ⋯, both in the top bar. */
function PhoneActions({ bar, refresh, menu, main }) {
  const items = (menu || []).filter(Boolean);
  const { setTaken } = bar;
  const more = items.length > 0 || Boolean(refresh);
  useEffect(() => {
    if (!more) return undefined;
    setTaken(true);
    return () => setTaken(false);
  }, [more, setTaken]);
  const look = 'flex h-9 w-9 items-center justify-center rounded-lg';
  const plus = 'ml-0.5 bg-brand-bright text-onbright disabled:opacity-50';
  return createPortal(<>
    {more && <ActionsMenu label="Actions" items={[
      refresh && { label: refresh.busy ? 'Refreshing…' : refresh.label || 'Refresh', icon: 'refresh', disabled: refresh.busy || refresh.disabled, onClick: refresh.onClick },
      ...items, bar.pin && bar.pin,
    ].filter(Boolean)} trigger={({ open, toggle }) => (
      <button type="button" aria-label="Actions" aria-haspopup="true" aria-expanded={open} onClick={toggle} className={cx(look, 'text-menu-ink/80 hover:bg-menu-soft')}><Glyph name="more" className="!h-5 !w-5" /></button>
    )} />}
    {main && (main.href
      ? <a href={main.href} aria-label={main.label} title={main.label} className={cx(look, plus)}><Glyph name={main.icon || 'add'} className="!h-5 !w-5" /></a>
      : <button type="button" aria-label={main.label} title={main.label} disabled={main.disabled} onClick={main.onClick} className={cx(look, plus)}><Glyph name={main.icon || 'add'} className="!h-5 !w-5" /></button>)}
  </>, bar.slot);
}

/**
 * Page title, one optional line of facts (subtitle), an (i) hint (info) and the page's buttons.
 * On pages with a section bar the bar already shows the title, so the hint and buttons go into the
 * bar and the header takes no space of its own.
 * `refresh` { onClick, busy, label? }, `menu` as in ActionsMenu, `main` { label, onClick | href, disabled? }.
 */
export function PageHeader({ eyebrow, title, subtitle, info, actions, refresh, menu, main }) {
  menu = menu || [];
  const phoneBar = useContext(PhoneBarContext);
  // Only something new is a +. "Save" or "Approve" keeps its words, under the bar.
  const inTop = usePhone() && phoneBar?.slot && (!main || /^New /.test(main.label));
  const phone = inTop && (refresh || menu.some(Boolean) || main) && <PhoneActions bar={phoneBar} {...{ refresh, menu, main }} />;
  const buttons = inTop ? actions && <PageActions actions={actions} />
    : (actions || refresh || menu.some(Boolean) || main) && <PageActions {...{ actions, refresh, menu, main }} />;
  const bar = useContext(SectionBarContext);
  const inBar = useTitleInBar(title);
  useRecordName(inBar ? null : title);
  if (inBar) {
    return (
      <>
        {info && bar.infoSlot && createPortal(<Info>{info}</Info>, bar.infoSlot)}
        {phone}
        {buttons && bar.actionsSlot && createPortal(buttons, bar.actionsSlot)}
        {subtitle && <p className="mb-2 mt-0.5 min-w-0 break-words text-xs leading-snug text-muted">{subtitle}</p>}
      </>
    );
  }
  return (
    <div className="mb-3 sm:mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      {phone}
      <div className="min-w-0">
        {eyebrow && <div className="text-xs font-medium leading-snug text-brand">{eyebrow}</div>}
        <div className="flex items-center gap-1.5">
          <Heading as="h1" size="page">{title}</Heading>
          {info && <Info>{info}</Info>}
        </div>
        {subtitle && <p className="mt-0.5 break-words text-xs leading-snug text-muted">{subtitle}</p>}
      </div>
      {buttons && (
        <TopActions className="no-scrollbar ml-auto flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">{buttons}</TopActions>
      )}
    </div>
  );
}

export function ErrorNotice({ error, onRetry }) {
  if (!error || error.quiet) return null;
  const details = error.details && typeof error.details === 'object' && !error.details.noAccess
    ? Object.entries(error.details).map(([k, v]) => `${k}: ${v}`).join('; ')
    : null;
  return (
    <Notice tone="danger">
      {error.message}
      {/set up ask ai|ai.*(not configured|unavailable)/i.test(error.message) && <a href="#/settings/ai" className="ml-2 underline">Open AI settings</a>}
      {details && <span className="block text-xs">{details}</span>}
      {onRetry && (
        <TextButton tone="inherit" onClick={onRetry} className="ml-2">
          Try again
        </TextButton>
      )}
    </Notice>
  );
}

/** A record's page when the record can't be opened: gone, or a fault worth trying again. */
export function RecordError({ error, name, back, onRetry }) {
  if (![403, 404].includes(error.status)) return <ErrorNotice error={error} onRetry={onRetry} />;
  return <EmptyState as="h1" title={error.status === 404 ? `${name} not found` : `You can’t open this ${name.toLowerCase()}`}
    body={error.status === 404 ? 'It may have been deleted.' : 'Ask an owner for access.'} action={<Button variant="primary" href={back.href}>Back to {back.label}</Button>} />;
}

export function Loading() {
  return (
    <div className="flex justify-center py-6" role="status" aria-label="Loading">
      <LogoLoader />
    </div>
  );
}

/** Pulsing row placeholder shown while lists load for the first time. */
export function SkeletonList({ rows = 4, className }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className={cx('panel divide-y divide-line overflow-hidden', className)}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-3 sm:px-4 animate-pulse">
          <div className="h-4 w-4 shrink-0 rounded-md bg-line/60" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className={cx('h-3.5 rounded-md bg-line/60', i % 3 === 0 ? 'w-3/5' : i % 3 === 1 ? 'w-4/5' : 'w-1/2')} />
            <div className={cx('h-2.5 rounded-md bg-paper', i % 2 === 0 ? 'w-2/5' : 'w-1/3')} />
          </div>
          <div className="hidden h-5 w-14 shrink-0 rounded-full bg-paper sm:block" />
        </div>
      ))}
    </div>
  );
}

/** Pulsing card grid placeholder shown while dashboards load for the first time. */
export function SkeletonCards({ count = 4, className }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className={cx('grid gap-3 sm:grid-cols-2 sm:gap-4', className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="panel space-y-2.5 p-3 sm:p-4 animate-pulse">
          <div className="h-3 w-1/3 rounded-md bg-line/60" />
          <div className="h-6 w-1/2 rounded-md bg-line/60" />
          <div className="h-2.5 w-3/4 rounded-md bg-paper" />
        </div>
      ))}
    </div>
  );
}

/** Pulsing KPI stat strip placeholder shown while summary figures load. */
export function SkeletonStats({ count = 4, className }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className={cx('grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4', className)}>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="panel space-y-2 px-3 py-2 animate-pulse">
          <div className="h-2.5 w-1/2 rounded-md bg-line/60" />
          <div className="h-5 w-2/3 rounded-md bg-line/70" />
        </div>
      ))}
    </div>
  );
}

/** Pulsing table placeholder matching DataTable layout while records load. */
export function SkeletonTable({ rows = 6, cols = 5, className }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className={cx('panel overflow-hidden', className)}>
      <div className="flex items-center gap-3 border-b border-line bg-paper/75 px-3 py-2.5 animate-pulse">
        {Array.from({ length: cols }).map((_, i) => (
          <div key={i} className={cx('h-2.5 rounded-md bg-line/70', i === 0 ? 'w-28' : 'flex-1')} />
        ))}
      </div>
      <div className="divide-y divide-line">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="flex items-center gap-3 px-3 py-3 animate-pulse">
            {Array.from({ length: cols }).map((_, c) => (
              <div key={c} className={cx('h-3.5 rounded-md', c === 0 ? 'w-32 bg-line/65' : 'flex-1 bg-paper', r % 2 === 1 && c === 0 && 'w-24')} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Pulsing detail-page placeholder (header, stats strip, two content cards). */
export function SkeletonDetail({ className }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading" className={cx('space-y-3 sm:space-y-4', className)}>
      <div className="panel space-y-2.5 p-3 sm:p-4 animate-pulse">
        <div className="h-5 w-1/3 rounded-md bg-line/70" />
        <div className="h-3 w-1/2 rounded-md bg-paper" />
      </div>
      <SkeletonStats count={4} />
      <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
        <div className="panel h-40 space-y-3 p-3 sm:p-4 animate-pulse">
          <div className="h-3.5 w-1/3 rounded-md bg-line/60" />
          <div className="h-3 w-4/5 rounded-md bg-paper" />
          <div className="h-3 w-3/5 rounded-md bg-paper" />
          <div className="h-3 w-2/3 rounded-md bg-paper" />
        </div>
        <div className="panel h-40 space-y-3 p-3 sm:p-4 animate-pulse">
          <div className="h-3.5 w-1/3 rounded-md bg-line/60" />
          <div className="h-3 w-3/4 rounded-md bg-paper" />
          <div className="h-3 w-1/2 rounded-md bg-paper" />
          <div className="h-3 w-4/5 rounded-md bg-paper" />
        </div>
      </div>
    </div>
  );
}

/** Header row for a Card that holds a full-width table (Card padded={false}). */
export function TableHeader({ title, subtitle, info, actions }) {
  const said = useSaidAbove(title);
  const [link, corner] = [useContext(CardLink), useContext(CardCorner)];
  if (said && !subtitle && !info && !actions && !corner && !link) return null;
  return (
    <div className="flex min-h-[44px] items-center gap-2 px-3 py-2.5 sm:min-h-[40px] sm:px-4">
      <div className="relative flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          {!said && <Heading as="h2">{title}</Heading>}
          {info && <Info>{info}</Info>}
        </div>
        {subtitle && <p className="mt-0.5 text-xs leading-snug text-muted">{subtitle}</p>}
      </div>
      <CornerEnd link={link} className="ml-auto max-w-full">{actions && <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto sm:flex-wrap sm:overflow-visible">{actions}</div>}</CornerEnd>
      </div>
      {corner && <div className="-mr-1.5 flex shrink-0 items-center">{corner}</div>}
    </div>
  );
}

/** A plain table in the design's style. Cells don't wrap (the table scrolls sideways on phones) unless the column sets wrap. columns: [{ key, label, render?, className?, align?, wrap?, sortable? }] */
/** `groups` ([{ id, head, rows }]) puts rows under headings in one table, so every group's columns line up. */
/**
 * Lines between columns and a picture on each name. Use ListTable for one that fills the page. Columns can also give `icon`, `head` (in place of the name) and `onHide`. `foot` goes under the rows.
 */
export function Table({ columns, rows, groups, onRowClick, empty, rowKey = (r) => r.id, sticky = false, sort = null, onSort = null, grid = true, rowProps, foot, label, widths = null, onResize = null, onReorder = null }) {
  const parts = groups?.filter((g) => g.rows.length) || (rows?.length ? [{ id: 'all', rows }] : []);
  if (!parts.length) return empty ?? null;
  const specialStart = new Set(['select', 'tick', 'check']);
  const specialEnd = new Set(['actions', 'action', 'menu']);
  const firstDataKey = columns.find((col) => !specialStart.has(col.key) && !specialEnd.has(col.key))?.key;
  const isMovable = (col) => Boolean(grid && onReorder && !specialStart.has(col.key) && !specialEnd.has(col.key) && col.key !== firstDataKey);
  const startResize = (e, key) => {
    if (!onResize) return;
    e.preventDefault();
    e.stopPropagation();
    const th = e.currentTarget.closest('th');
    const startX = e.clientX;
    const startWidth = th ? th.getBoundingClientRect().width : 160;
    const onMove = (ev) => {
      const next = Math.max(80, Math.round(startWidth + (ev.clientX - startX)));
      onResize(key, next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };
  return (
    <DataTable sticky={sticky} grid={grid} label={label}>
      <thead>
        <tr className={grid ? 'border-b border-line' : 'border-t'}>
          {columns.map((c) => {
            const canSort = Boolean(c.sortable && onSort);
            const activeSort = sort?.key === c.key ? sort.dir : null;
            const movable = isMovable(c);
            const resizable = Boolean(grid && onResize && !specialStart.has(c.key) && !specialEnd.has(c.key));
            const colWidth = widths?.[c.key];
            return (
              <th
                key={c.key}
                scope="col"
                aria-sort={activeSort ? (activeSort === 'desc' ? 'descending' : 'ascending') : undefined}
                style={colWidth ? { width: colWidth, minWidth: colWidth } : undefined}
                draggable={movable || undefined}
                onDragStart={movable ? (e) => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/x-nectar-col', c.key);
                } : undefined}
                onDragOver={movable ? (e) => {
                  if (e.dataTransfer.types.includes('text/x-nectar-col')) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                  }
                } : undefined}
                onDrop={movable ? (e) => {
                  const fromKey = e.dataTransfer.getData('text/x-nectar-col');
                  if (fromKey && fromKey !== c.key) {
                    e.preventDefault();
                    onReorder(fromKey, c.key);
                  }
                } : undefined}
                className={cx('whitespace-nowrap', c.wrap && 'cell-wrap', grid && 'group relative', c.align === 'right' && 'text-right', c.className)}
              >
                {c.head ?? (grid && c.label) ? c.head ?? (
                  <span className={cx('flex items-center gap-1.5', c.align === 'right' && 'justify-end')}>
                    <Glyph name={c.icon || columnIcon(c.label)} className="text-muted/80" />
                    {canSort ? <button type="button" onClick={() => onSort(c.key)} className="inline-flex items-center gap-1 hover:text-ink">
                      <span>{c.label}</span>{activeSort && <Glyph name={activeSort === 'desc' ? 'down' : 'up'} className="!h-3 !w-3 text-ink" />}
                    </button> : c.label}
                    {c.onHide && <IconButton icon="close" label={`Hide ${c.label} column`} onClick={c.onHide} className="-my-1 ml-auto opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-60" />}
                  </span>
                ) : canSort ? (
                  <button
                    type="button"
                    onClick={() => onSort(c.key)}
                    className={cx('inline-flex items-center gap-1 hover:text-ink', c.align === 'right' && 'ml-auto flex-row-reverse')}
                  >
                    <span>{c.label}</span>
                    {activeSort && <Glyph name={activeSort === 'desc' ? 'down' : 'up'} className="!h-3 !w-3 text-brand" />}
                  </button>
                ) : (c.label || <span className="sr-only">Actions</span>)}
                {resizable && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${c.label || c.key} column`}
                    title="Drag to resize column (double-click to reset)"
                    onPointerDown={(e) => startResize(e, c.key)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      onResize(c.key, null);
                    }}
                    className="absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize select-none transition-colors hover:bg-brand/40"
                  />
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      {parts.map((part) => (
        <tbody key={part.id}>
          {part.head && (
            <tr>
              <th scope="colgroup" colSpan={columns.length} className="border-t border-line bg-paper/70 text-left"><div className="sticky left-3 inline-flex max-w-[85vw] items-center gap-2 normal-case sm:left-4">{part.head}</div></th>
            </tr>
          )}
          {part.rows.map((r) => (
            <tr
              key={rowKey(r)}
              tabIndex={onRowClick ? 0 : undefined}
              onKeyDown={onRowClick ? (e) => {
                if (e.target === e.currentTarget && e.key === 'Enter') onRowClick(r);
              } : undefined}
              onClick={onRowClick ? () => onRowClick(r) : undefined}
              {...rowProps?.(r)}
              className={cx(onRowClick && 'cursor-pointer', rowProps?.(r)?.className)}
            >
              {columns.map((c) => {
                const colWidth = widths?.[c.key];
                return (
                  <td
                    key={c.key}
                    style={colWidth ? { width: colWidth, minWidth: colWidth } : undefined}
                    className={cx('align-middle', c.wrap ? 'cell-wrap' : 'whitespace-nowrap', c.align === 'right' && 'text-right tabular-nums', c.className)}
                  >
                    {c.render ? c.render(r) : (r[c.key] ?? '—')}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      ))}
      {foot}
    </DataTable>
  );
}

/** Inputs for the custom fields defined in Settings > Fields for one record type. */
/** `only`: 'needed' for the required ones, which stay in sight, and 'rest' for the others, which wait in More details. */
export function CustomFieldInputs({ defs, value = {}, onChange, only }) {
  const active = (defs || []).filter((d) => !d.archived && (!only || (only === 'needed') === !!d.required)).sort((a, b) => a.position - b.position);
  if (!active.length) return null;
  const set = (k, v) => onChange({ ...value, [k]: v === '' ? null : v });
  const opts = (d) => (d.options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : { value: o.value, label: o.label ?? o.value }));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {active.map((d) => {
        const { label } = d;
        const v = value[d.key];
        switch (d.type) {
          case 'boolean':
            return <Toggle key={d.key} label={d.label} checked={!!v} onChange={(x) => set(d.key, x)} />;
          case 'number':
          case 'currency':
            return (
              <TextInput key={d.key} label={label} inputMode="decimal" value={v ?? ''}
                onChange={(x) => set(d.key, x === '' ? '' : Number(x.replace(/[^0-9.-]/g, '')))} />
            );
          case 'date':
            return <TextInput key={d.key} label={label} type="date" value={v ?? ''} onChange={(x) => set(d.key, x)} />;
          case 'select':
            return <Select key={d.key} label={label} value={v ?? ''} onChange={(x) => set(d.key, x)} options={[{ value: '', label: 'Not set' }, ...opts(d)]} />;
          case 'multiselect':
            return (
              <fieldset key={d.key} className="flex flex-col gap-1">
                <legend className="text-xs font-medium text-muted">{label}</legend>
                <div className="flex flex-wrap gap-1.5">
                  {opts(d).map((o) => {
                    const on = (v || []).includes(o.value);
                    return (
                      <Chip active={on} key={o.value}
                        onClick={() => set(d.key, on ? (v || []).filter((x) => x !== o.value) : [...(v || []), o.value])}>
                        {o.label}
                      </Chip>
                    );
                  })}
                </div>
              </fieldset>
            );
          default:
            return <TextInput key={d.key} label={label} type={d.type === 'email' ? 'email' : d.type === 'url' ? 'url' : 'text'} value={v ?? ''} onChange={(x) => set(d.key, x)} />;
        }
      })}
    </div>
  );
}

/** Custom field values shown read-only. */
export function formatCustom(def, v) {
  if (v === null || v === undefined || v === '') return '—';
  if (def.type === 'boolean') return v ? 'Yes' : 'No';
  if (def.type === 'currency') return `£${Number(v).toLocaleString('en-GB')}`;
  if (Array.isArray(v)) return v.join(', ');
  return String(v);
}

export function useFieldDefs(recordType) {
  return useLoad(
    () => (recordType ? api.get('/api/field-definitions', { record_type: recordType, sort: 'position' }) : Promise.resolve([])),
    recordType || '',
  );
}

function ProposeTask({ finding, attachment, projectId }) {
  const [open, toggle] = useState(false);
  const [name, setName] = useState(finding.next.slice(0, 200));
  const [due, setDue] = useState('');
  const [queued, setQueued] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const p = await api.get('/api/projects/' + projectId);
      const a = await api.post('/api/approvals', {
        kind: 'task',
        executor: 'app',
        record_type: 'project',
        record_id: p.id,
        entity_id: p.entity_id,
        title: name,
        payload: {
          action: 'project_follow_up',
          name,
          due_on: due || null,
          ...(attachment
            ? { attachment_id: attachment, quote: finding.quote }
            : { source: finding.facts || finding.title }),
        },
      });
      setQueued(a.id);
      window.dispatchEvent(new Event('nectar:approvals'));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (queued)
    return (
      <p role="status" className="mt-2">
        Queued for approval.{' '}
        <a className="font-medium text-ink underline decoration-edge underline-offset-2" href={'#/?approval=' + queued}>
          Review on Today
        </a>
      </p>
    );
  return open ? (
    <div className="mt-2 space-y-2">
      <TextInput label="Task" maxLength={200} value={name} onChange={setName} />
      <TextInput label="Due date" type="date" value={due} onChange={setDue} />
      <ErrorNotice error={error} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !name.trim()} onClick={submit}>
          {busy ? 'Queuing…' : 'Queue for approval'}
        </Button>
        <Button disabled={busy} onClick={() => toggle(false)}>
          Cancel
        </Button>
      </div>
    </div>
  ) : (
    <Button className="mt-2" onClick={() => toggle(true)}>
      Propose task
    </Button>
  );
}

export function Insights(props) {
  // A response may arrive after the owner has changed entity or opened another record.
  return <Review key={JSON.stringify([props.entity_id, props.attachment, props.projectId])} {...props} />;
}

function Review({ attachment, entity_id, projectId, config }) {
  const model = useLoad(() => (config ? Promise.resolve(config) : api.get('/api/documents/config')), config);
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setItems(await api.post('/api/investor/insights', { attachment, entity_id }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  if (model.loading) return null;
  if (model.error) return <ErrorNotice error={model.error} onRetry={model.reload} />;
  if (!model.data?.aiAvailable)
    return (
      <p className="my-2 text-xs text-muted">
        Weekly totals come from your records.{' '}
        <a href="#/settings/ai" className="text-ink underline decoration-edge underline-offset-2">
          Set up AI reviews
        </a>
      </p>
    );
  return (
    <div className={cx('my-2 min-w-0 break-words text-sm', items && 'w-full')}>
      <Button disabled={busy} onClick={items ? () => setItems(null) : run}>
        {busy ? 'Reading…' : items ? 'Close review' : attachment ? 'Review with AI' : 'Generate weekly AI briefing'}
      </Button>
      {!items && (
        <p className="mt-1 text-xs text-muted">
          {attachment
            ? 'Shares the first 18,000 indexed characters and relevant project costs'
            : 'Shares up to 100 summaries of cash, projects, properties, offers, goals and email subjects'}{' '}
          with {model.data.aiModel}.
        </p>
      )}
      <ErrorNotice error={error} />
      {items && (
        <div className="mt-2 rounded-lg bg-paper p-3">
          <p className="text-xs text-muted">
            {attachment
              ? 'Check each AI finding against the quoted text.'
              : 'Check AI suggestions against the figures from your records. Task completions cover the last seven days.'}
          </p>
          {!items.length && <p>No supported findings returned.</p>}
          {items.map((i, n) => (
            <div className="mt-3 border-t border-line pt-3" key={n}>
              {i.path ? (
                <a className="font-medium text-ink underline decoration-edge underline-offset-2" href={i.path}>
                  {i.title}
                </a>
              ) : (
                <strong>{i.title}</strong>
              )}
              {i.facts && <p className="mt-1 text-xs tabular-nums text-muted">{i.facts}</p>}
              <p className="mt-1">{i.finding}</p>
              {i.quote && <blockquote className="my-1 border-l-2 border-brand pl-3">“{i.quote}”</blockquote>}
              <p className="text-muted">{i.next}</p>
              {(projectId || i.projectId) && (
                <ProposeTask finding={i} attachment={attachment} projectId={projectId || i.projectId} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The files box for any record. It is loaded when first needed. */
export function AttachmentsPanel(props) {
  return <Suspense fallback={<Spinner />}><DriveFiles {...props} /></Suspense>;
}

/** Server address + first-run setup or sign-in. Shown wherever a screen needs the server. */
export function ConnectPanel() {
  const session = useSession();
  const { server, setServerSettings } = useStore();
  const [url, setUrl] = useState(server.url || '');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState(null); // asked for only when the account has two-step on
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [linkSent, setLinkSent] = useState(null);
  useEffect(() => setUrl(server.url || ''), [server.url]);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const { status } = session;
  return (
    <div className="mx-auto max-w-xl">
      <Card
        title={status === 'setup' ? 'Create the owner account' : status === 'signin' ? 'Sign in' : 'Connect to your server'}
        subtitle={
          status === 'setup'
            ? 'This server has no users yet. The first account is the owner, with access to everything.'
            : status === 'signin'
              ? 'Sign in with the email and password your owner account set up.'
              : 'Portfolio, contacts, projects and settings live on your own server. Deals keep working in this browser without one.'
        }
      >
        <div className="space-y-3">
          <ErrorNotice error={error || session.error} />
          {(status === 'no-server' || status === 'error') && (
            <>
              <TextInput label="Server address" hint='For example http://192.168.1.20:8787, or "same-origin" when the server serves this app' value={url} onChange={setUrl} />
              <Button variant="primary" disabled={!url.trim() || busy} onClick={() => setServerSettings({ url, token: '' })}>
                Connect
              </Button>
            </>
          )}
          {status === 'setup' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => session.setup(name, email, password)); }}>
              <TextInput label="Your name" value={name} onChange={setName} autoComplete="name" />
              <TextInput label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" />
              <TextInput label="Password" type="password" hint="At least 10 characters" value={password} onChange={setPassword} autoComplete="new-password" />
              <Button type="submit" variant="primary" disabled={busy}>Create owner account</Button>
            </form>
          )}
          {status === 'signin' && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(() => session.signIn(email, password, code || undefined).catch((err) => {
              if (err.details?.twoStep && code === null) setCode('');
              else throw err;
            })); }}>
              <TextInput label="Email" type="email" value={email} onChange={(v) => { setEmail(v); setCode(null); }} autoComplete="email" />
              <TextInput label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" />
              {code !== null && <TextInput label="Code from your authenticator app" hint="Or one of your recovery codes" autoComplete="one-time-code" autoFocus value={code} onChange={setCode} />}
              <div className="flex flex-wrap items-center gap-3">
                <Button type="submit" variant="primary" disabled={busy}>Sign in</Button>
                {passkeysSupported() && (
                  <Button type="button" disabled={busy} onClick={() => run(() => session.signInWithPasskey(email))}>
                    Sign in with passkey
                  </Button>
                )}
                {session.magicLinks && (
                  <TextButton disabled={busy || !email.trim()}
                    onClick={() => run(async () => setLinkSent((await session.requestLink(email)).message))}>
                    Email me a sign-in link instead
                  </TextButton>
                )}
              </div>
              {linkSent && <Notice tone="success">{linkSent}</Notice>}
            </form>
          )}
          {status === 'loading' && <Spinner label="Connecting" />}
          {(status === 'setup' || status === 'signin') && (
            <TextButton tone="muted" onClick={() => setServerSettings({ url: '', token: '' })}>
              Use a different server
            </TextButton>
          )}
        </div>
      </Card>
    </div>
  );
}

/** #/sign-in-link?token=… from the sign-in email. */
export function SignInLink() {
  const session = useSession();
  const [error, setError] = useState(null);
  const [code, setCode] = useState(null);
  const redeem = () => {
    const token = new URLSearchParams(window.location.hash.split('?')[1] || '').get('token');
    if (!token) { setError(new Error('This link has no token in it.')); return; }
    setError(null);
    session.redeemLink(token, code || undefined).then(() => { window.location.hash = '#/'; }).catch((e) => {
      if (e.details?.twoStep && code === null) setCode('');
      else setError(e);
    });
  };
  useEffect(() => {
    redeem();
    // Run once for the token in the address.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="mx-auto max-w-xl">
      <Card title="Signing you in">
        {error ? (
          <>
            <ErrorNotice error={error} />
            {code === null && <a className="mt-3 inline-block text-sm font-medium text-ink underline decoration-edge underline-offset-2" href="#/">Go to sign in</a>}
          </>
        ) : code === null && <Spinner label="Checking the link" />}
        {code !== null && (
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); redeem(); }}>
            <TextInput label="Code from your authenticator app" hint="Or one of your recovery codes" autoComplete="one-time-code" autoFocus value={code} onChange={setCode} />
            <Button type="submit" variant="primary" disabled={!code.trim()}>Sign in</Button>
          </form>
        )}
      </Card>
    </div>
  );
}

/** Renders children only when signed in to the server; otherwise the connect panel. */
export function RequireServer({ children, title }) {
  const { status } = useSession();
  if (status === 'ready') return children;
  return (
    <>
      {title && <PageHeader title={title} switcher={false} />}
      {status === 'loading' ? <Loading /> : <ConnectPanel />}
    </>
  );
}

export function SectionEmpty({ title, body, action }) {
  return <EmptyState title={title} body={body} action={action} />;
}

/**
 * Right-click menu. items: [{ label, onClick, danger?, disabled?, hint?, icon? } | 'divider'].
 * Open with openAt(event) from onContextMenu; closes on click elsewhere, Escape or scroll.
 */
export function useContextMenu() {
  const [menu, setMenu] = useState(null); // { x, y, items }
  useEffect(() => {
    if (!menu) return undefined;
    const close = () => setMenu(null);
    const key = (e) => { if (e.key === 'Escape') close(); };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); window.removeEventListener('keydown', key); };
  }, [menu]);
  const openAt = (e, items) => {
    e.preventDefault();
    e.stopPropagation();
    const anchor = e.currentTarget.getBoundingClientRect();
    const keyboard = e.type === 'click' && e.detail === 0;
    const x = Math.max(8, Math.min(keyboard ? anchor.left : e.clientX, window.innerWidth - 258));
    const y = Math.max(8, Math.min(keyboard ? anchor.bottom : e.clientY, window.innerHeight - 40 - items.length * 34));
    setMenu({ x, y, items });
  };
  const element = menu && <MenuList style={{ position: 'fixed', left: menu.x, top: menu.y }} items={menu.items} onPick={() => setMenu(null)} />;
  return { openAt, element, close: () => setMenu(null) };
}

function MenuList({ items, onPick, style }) {
  return (
    <div role="menu" style={style} className="panel-pop anim-pop action-menu z-[115] flex max-h-[calc(100dvh-1rem)] w-[248px] max-w-[calc(100vw-20px)] flex-col gap-0.5 overflow-y-auto p-1.5 text-sm" onClick={(e) => e.stopPropagation()}>
      <MenuItems items={items} onPick={onPick} />
    </div>
  );
}

export function MenuItems({ items, onPick }) {
  return menuOrder(items).map((it, i) => (it === 'divider' ? <hr key={`d${i}`} className="border-line" /> : (
    <button key={it.label} type="button" role="menuitem" disabled={it.disabled} aria-current={it.selected || undefined}
      onClick={() => { onPick?.(); it.onClick(); }} className={it.danger ? 'text-rose-700' : undefined}>
      <Glyph name={it.icon || menuIcon(it.label)} className={it.danger ? undefined : 'text-muted'} />
      <span className="min-w-0 flex-1 leading-snug">{it.label}</span>
      {it.hint && <span className="shrink-0 text-xs font-normal leading-snug text-muted">{it.hint}</span>}
      {it.selected && <Glyph name="check" className="shrink-0 text-brand" />}
    </button>
  )));
}

/** A menu from a list: { label, onClick, hint?, danger?, disabled?, selected? }, 'divider' or null. */
export function ActionsMenu({ items, ...props }) {
  return <ObjectActions {...props}><MenuItems items={items} /></ObjectActions>;
}
