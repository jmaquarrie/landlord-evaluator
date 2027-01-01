import { BookLines } from './Behind.jsx';
import AddBox from './AddBox.jsx';
import { useState } from 'react';
import { Button, Glyph, Heading, IconButton, TextBox, Select, TextButton, cx } from '../../components/ui.jsx';
import { calendarDay, calendarTime, daysAway } from '../../lib/calendar.js';
import { ActionsMenu, ErrorNotice, Loading } from '../components.jsx';
import { useSession } from '../session.jsx';
import { money } from '../fields.js';
import EventLink from './EventLink.jsx';
import MaestroPortrait from './MaestroPortrait.jsx';
import { OwnerMark } from './RecordOwner.jsx';

export function TodaySettings({ focus }) {
  const session = useSession();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  async function select(layout) {
    setSaving(true);
    setError(null);
    try {
      await session.updatePreferences({ todayLayout: layout });
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <ErrorNotice error={error} />
      <ActionsMenu
        label="Today settings"
        icon="settings"
        disabled={saving}
        items={[
          { label: 'Focus view', icon: 'cards', selected: focus, onClick: () => select('focus') },
          { label: 'Original view', icon: 'table', selected: !focus, onClick: () => select('original') },
        ]}
      />
    </>
  );
}

export function FocusHeader({ date, welcome }) {
  const s = useSession();
  const properties = s.properties.filter((p) => !s.entity || p.entity_id === s.entity.id);
  return (
    <div className="mx-auto max-w-[1180px] mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <Heading as="h1" size="page">{welcome}</Heading>
        <span className="text-sm text-muted">{date}</span>
      </div>
      <div className="order-last grid w-full grid-cols-2 gap-2 md:order-none md:ml-auto md:w-auto md:max-w-[55%]">
        <Select
          aria-label="Today entity"
          value={s.entityId}
          onChange={s.setEntityId}
          options={[
            { value: 'household', label: 'All entities' },
            ...s.entities.map((e) => ({ value: e.id, label: e.name })),
          ]}
        />
        <Select
          aria-label="Today property"
          value={s.property?.id || ''}
          onChange={(v) => (v ? s.setPropertyId(v) : s.setEntityId(s.entityId))}
          options={[{ value: '', label: 'All properties' }, ...properties.map((p) => ({ value: p.id, label: p.name }))]}
        />
      </div>
      <div className="ml-auto flex items-center md:ml-0">
        <TodaySettings focus />
      </div>
    </div>
  );
}

const icons = {
  finance: 'money',
  'deal-inbox': 'search',
  deals: 'filter',
  projects: 'folder',
  email: 'mail',
  calls: 'phone',
};
const labels = { 'deal-inbox': 'Opportunities', email: 'Unread emails', calls: 'Unread calls' };

export function FocusFigures({ tiles, work, scoped, previous, added, cards }) {
  const order = cards.figures;
  const key = (t) => t.id || t.label;
  const rank = (t) => (order.includes(key(t)) ? order.indexOf(key(t)) : order.length);
  const ordered = tiles.filter(t => t.id || !cards.removed.includes(t.label))
    .sort((a, b) => Number(b.page === 'finance') - Number(a.page === 'finance'))
    .sort((a, b) => rank(a) - rank(b));
  function move(from, to) {
    if (from === to || from < 0 || to < 0 || to >= ordered.length) return;
    const ids = ordered.map(key);
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    cards.setFigures(ids);
  }
  return (
    <div
      aria-label="Headline figures"
      role="group"
      className="group/figures relative grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6 xl:gap-3"
    >
      <div className="absolute -right-2 -top-3 z-10 rounded-full bg-surface shadow-sm [@media(hover:hover)]:opacity-0 group-hover/figures:opacity-100 focus-within:opacity-100">
        <AddBox added={added} onAdd={cards.addBox} />
      </div>
      {cards.error && <ErrorNotice error={cards.error} />}
      {ordered.map((t, i) => {
        const global = scoped && ['deal-inbox', 'deals'].includes(t.page);
        const late = t.page === 'projects' && work.behind;
        const compare = t.page === 'finance' && previous && (previous.income || previous.costs);
        const hint = compare
          ? 'Last month ' + money(previous.net)
          : global
            ? 'All deals'
            : late && work.overdue
              ? work.overdue + ' behind plan'
              : t.page === 'email'
                ? 'Open inbox'
                : t.page === 'calls'
                  ? 'Open calls'
                  : t.hint;
        return (
          <div
            key={key(t)}
            className="relative group/tile min-w-0"
            draggable
            onDragStart={(e) => e.dataTransfer.setData('application/x-nectar-tile', key(t))}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              move(
                ordered.findIndex((x) => key(x) === e.dataTransfer.getData('application/x-nectar-tile')),
                i,
              );
            }}
          >
            <a
              draggable={false}
              className="panel group block h-full min-w-0 p-3 pb-9 sm:p-4 [@media(hover:none)]:pb-9 transition hover:border-brand/50 hover:shadow-card"
              key={t.id || t.page}
              href={t.href}
            >
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted group-hover:text-brand">
                <Glyph name={icons[t.page] || 'chart'} />
                {labels[t.page] || t.label}
              </span>
              <span
                className={cx(
                  'sm:my-1 block break-words text-xl font-semibold tracking-tight tabular-nums',
                  t.tone === 'danger' ? 'text-rose-700' : 'text-ink',
                )}
              >
                {t.value}
              </span>
              <span className={cx('block truncate text-xs', late ? 'text-amber-800' : 'text-muted')} title={hint}>
                {hint}
              </span>
            </a>
            <div className="absolute bottom-1 right-1 hidden sm:flex rounded-lg bg-surface [@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 focus-within:opacity-100">
              <IconButton
                icon="left"
                label={'Move ' + t.label + ' earlier'}
                disabled={!i}
                onClick={() => move(i, i - 1)}
              />
              <IconButton
                icon="right"
                label={'Move ' + t.label + ' later'}
                disabled={i === ordered.length - 1}
                onClick={() => move(i, i + 1)}
              />

            </div>
            <div className="absolute bottom-1 left-1 rounded-full bg-surface [&_button]:!h-8 [&_button]:!w-8 [@media(hover:hover)]:opacity-0 group-hover/tile:opacity-100 focus-within:opacity-100"><IconButton icon="close" label={'Remove '+t.label} onClick={()=>t.id ? cards.dropBox(t.id) : cards.remove(t.label)} /></div>
          </div>
        );
      })}
    </div>
  );
}

function PanelTitle({ title, href, link }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <Heading as="h2">{title}</Heading>
      {href && (
        <TextButton href={href}>
          {link}
          <Glyph name="external" />
        </TextButton>
      )}
    </div>
  );
}

export function Schedule({ entries, day, dots }) {
  const session = useSession();
  return (
    <section className="panel flex min-w-0 flex-col p-3 sm:p-4">
      <PanelTitle
        title="Today’s schedule"
        href={session.can('calendar') && session.isOwner ? '#/viewings' : null}
        link="Calendar"
      />
      <ScheduleList entries={entries} day={day} dots={dots} />
      <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-line pt-2">
        <EventLink text />
      </div>
    </section>
  );
}

function EntityBar({ rows, field, label, inspect, value, target }) {
  const [selected, select] = useState(null);
  const total = value ?? Math.round(rows.reduce((a, r) => a + r[field], 0) * 100) / 100;
  const scale = Math.max(
    rows.reduce((a, r) => a + Math.abs(r[field]), 0),
    1,
  );
  const hint = (r) => r.name + ' · ' + money(r[field]) + (r[field] < 0 ? ' loss' : '');
  const detail = rows.find((r) => r.id === selected);
  return (
    <div className="mb-3 text-sm">
      <div className="flex justify-between gap-2">
        <strong>{label}</strong>
        <span className="tabular-nums">
          {money(total)}{target != null && ' / ' + money(target)}
          {field === 'rent' && <span className="text-xs text-muted"> · FreeAgent</span>}
        </span>
      </div>
      <div className="mt-1 flex h-4 overflow-hidden rounded-full bg-paper" role="group" aria-label={label}>
        {rows.map(
          (r, i) =>
            r[field] !== 0 && (
              <button
                key={r.id}
                type="button"
                title={hint(r)}
                aria-label={hint(r)}
                className="border-r border-surface hover:brightness-110"
                style={{
                  width: (Math.abs(r[field]) / scale) * 100 + '%',
                  backgroundColor: entityColour(r,i),
                  backgroundImage:
                    r[field] < 0
                      ? 'repeating-linear-gradient(135deg,transparent 0 4px,rgba(0,0,0,.45) 4px 7px)'
                      : undefined,
                }}
                onFocus={() => select(r.id)}
                onBlur={() => select(null)}
                onMouseEnter={() => select(r.id)}
                onMouseLeave={() => select(null)}
                onClick={() => inspect ? inspect(r, field, label) : select(r.id)}
              />
            ),
        )}
      </div>
      <div className="min-h-4 text-xs text-muted" aria-live="polite">
        {detail
          ? hint(detail)
          : rows.some((r) => r[field] < 0)
            ? 'Striped segments show losses. Widths show absolute amounts.'
            : ''}
      </div>
    </div>
  );
}

const entityColour = (r,i) => r.color || ['#eb6b36', '#6366f1', '#0891b2', '#ca8a04'][i % 4];

export function Health({ result, expanded, toggle }) {
  const { rent, occupancy, scope, asOf, profit } = result.data || {};
  const [pick, setPick] = useState(null);
  const inspect = (entity, side, label) => setPick({
    title: label + ' · ' + entity.name, entity_id: entity.id, side,
    from: asOf.slice(0,7) + '-01', to: asOf,
    property_id: scope?.type === 'property' ? scope.id : undefined,
  });
  const vacant = occupancy?.vacant || [];
  return (
    <section className="panel min-w-0 p-3 sm:p-4">
      {pick && <BookLines pick={pick} filter={{entity_id:pick.entity_id}} onClose={() => setPick(null)} />}
      <PanelTitle title="Portfolio health"  href="#/finance" link="Finance" />
      <ErrorNotice error={result.error} onRetry={result.reload} />
      {result.loading && !rent && <Loading />}
      {rent && (
        <>
          {rent.incomplete && <p className="mb-2 text-sm text-muted">FreeAgent data incomplete · <a className="underline" href="#/finance/rent-ledger">Check sync</a></p>}
          <EntityBar rows={rent.contributions || []} field="rent" label="Rent collected" target={rent.planned ?? 0} inspect={inspect} value={rent.finance?.received} />
          {result.data.profit === null ? <p className="mb-3 text-sm">Profit this month · Nothing booked yet</p>
            : <EntityBar rows={rent.contributions || []} field="profit" label="Profit this month" inspect={inspect} value={profit} />}
          {result.data.sources?.length > 0 && <details className="mb-3 text-xs text-muted">
            <summary className="cursor-pointer">{result.data.sources.some(s => s.issue || !s.syncedAt) ? 'Check FreeAgent sync' : 'FreeAgent sync times'}</summary>
            {result.data.sources.map(s => <p className="mt-1" key={s.id}>{s.name} · {s.syncedAt ? new Date(s.syncedAt).toLocaleString('en-GB') : 'No successful sync'}{s.issue && ' · Check connection or missing entries'}</p>)}
          </details>}
          {rent.contributions?.length > 0 && <>
            {rent.contributions.every(r => r.equity != null)
              ? <EntityBar rows={rent.contributions} field="equity" label="Equity" />
              : <p className="text-sm text-muted">Equity unavailable for some properties</p>}
            <ul className="flex flex-wrap gap-3 text-xs">
              {rent.contributions.map((r,i) => <li key={r.id} className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: entityColour(r,i) }} />{r.name}
              </li>)}
            </ul>
          </>}
          {rent.arrears > 0 && (
            <a href="#/finance/rent-ledger" className="mt-1 block text-xs text-rose-700">
              {money(rent.arrears)} overdue across all months
            </a>
          )}
        </>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
        {occupancy && (
          <a href="#/portfolio" className="inline-flex items-center gap-1.5 font-medium hover:text-brand">
            <Glyph name="home" />
            {occupancy.let} of {occupancy.total} let
          </a>
        )}
        {!!vacant.length && (
          <a
            className="text-muted hover:text-brand"
            href={vacant.length === 1 ? '#/property/' + vacant[0].id + '/tenancy' : '#/portfolio'}
          >
            {vacant.length} vacant{vacant.length === 1 && ' · ' + vacant[0].name}
          </a>
        )}
        <TextButton className="ml-auto" aria-expanded={expanded} onClick={toggle}>
          {expanded ? 'Hide briefing' : 'Business briefing'}
        </TextButton>
      </div>
    </section>
  );
}

export function Automations({ summary, day, notices, runs }) {
  const s = useSession();
  const next = summary.next;
  const [open, setOpen] = useState(false);
  return (
    <section className="panel min-w-0 p-3 sm:p-4">
      <PanelTitle
        title="Automations"
        href={s.canOpen('queue') ? '#/queue' : '#/recipes/runs'}
        link={s.canOpen('queue') ? 'Queue' : 'All runs'}
      />
      <a href="#/recipes/runs" className="flex items-center gap-2 text-sm font-medium hover:text-brand">
        <Glyph name="check" className="text-emerald-700" />
        {summary.completed} completed today
      </a>
      <div className="my-2 border-t border-line pt-2 text-sm">
        {next ? (
          <a className="flex gap-2 hover:text-brand" href={'#/recipes/runs/' + next.id}>
            <Glyph name="clock" className="mt-1" />
            <span>
              <strong>
                Next · {daysAway(day, calendarDay(next.at))} {calendarTime(next.at)}
              </strong>
              <span className="block break-words text-muted">{next.name}</span>
            </span>
          </a>
        ) : (
          <span className="text-muted">No scheduled recipe steps.</span>
        )}
      </div>
      <TextButton aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide activity' : 'Recent activity'}
        {notices.length ? ' (' + notices.length + ' notices)' : ''}
      </TextButton>
      {open && <div className="mt-2">{runs}</div>}
    </section>
  );
}

export function AskMaestro() {
  const [expanded, expand] = useState(false);
  const [question, setQuestion] = useState('');
  return (
    <form
      className="panel flex items-center gap-2 px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!question.trim()) return;
        window.dispatchEvent(new CustomEvent('nectar:ask', { detail: question.trim() }));
        setQuestion('');
      }}
    >
      <MaestroPortrait />
      <TextBox
        look="bare"
        rows={expanded ? 5 : 1}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !expanded && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form.requestSubmit();
          }
        }}
        className="min-w-0 flex-1 resize-none bg-transparent text-ink"
        aria-label="Ask Maestro"
        placeholder="Ask Maestro…"
        value={question}
        onChange={(e) => setQuestion(e.target.value)}
      />
      <IconButton
        icon="mic"
        label="Speak to Maestro"
        onClick={() => window.dispatchEvent(new Event('nectar:voice-maestro'))}
      />
      <IconButton
        icon={expanded ? 'down' : 'up'}
        label={expanded ? 'Collapse message' : 'Expand message'}
        onClick={() => expand(!expanded)}
      />
      <Button type="submit" variant="primary" disabled={!question.trim()} aria-label="Send question">
        Send
      </Button>
    </form>
  );
}

export function ScheduleList({ entries, day, dots }) {
  const list = entries.slice(0, 5);
  const next = list.findIndex(v => calendarDay(v.scheduled_for) > day);
  return <>
      {!list.length && (
        <p className="pb-4 text-sm text-muted">
          Nothing scheduled this week.
        </p>
      )}
      <ul className="flex-1">
        {list.map((v, index) => (
          <li key={v.id} className="group">
            {index === next && <div className="my-2 text-xs text-muted">
              <svg aria-hidden="true" className="mb-1 h-2 w-full text-line" preserveAspectRatio="none" viewBox="0 0 240 8">
                <path d={'M0 4 ' + 'q3 -6 6 0 t6 0 '.repeat(20)} fill="none" stroke="currentColor" />
              </svg>
              {next === 0 ? 'Nothing else today · ' : ''}Next 7 days
            </div>}
            <a href={v.href} className="flex gap-3 rounded-lg hover:bg-paper">
              <span className="w-16 shrink-0 pt-2 text-right text-sm font-medium tabular-nums">
                {calendarDay(v.scheduled_for) > day && (
                  <span className="block text-xs text-muted">{daysAway(day, calendarDay(v.scheduled_for))}</span>
                )}
                {v.category === 'Tasks' ? 'Due' : v.all_day ? 'All day' : calendarTime(v.scheduled_for)}
              </span>
              <span className="relative mt-1 border-l border-dashed border-edge group-last:border-transparent">
                <span className={cx('absolute -left-1 top-2 h-2 w-2 rounded-full', dots[v.category])} />
              </span>
              <span className="min-w-0 flex-1 py-2">
                <span className="block break-words text-sm font-semibold group-hover:text-brand">
                  {v.title || v.category}
                </span>
                <span className="block truncate text-xs text-muted">{v.project || v.category}</span>
              </span>
              <span className="self-center">
                <OwnerMark id={v.owner_user_id} />
              </span>
            </a>
          </li>
        ))}
      </ul>
  </>;
}
