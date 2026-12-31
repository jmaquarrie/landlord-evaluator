import RentBreakdown from './RentBreakdown.jsx';
import { useState } from 'react';
import { Button, Glyph, Heading, IconButton, Input, Select, TextButton, cx } from '../../components/ui.jsx';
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
    try { await session.updatePreferences({ todayLayout: layout }); }
    catch (e) { setError(e); }
    finally { setSaving(false); }
  }
  return <>
    <ErrorNotice error={error} />
    <ActionsMenu label="Today settings" icon="settings" disabled={saving} items={[
      { label: 'Focus view', icon: 'cards', selected: focus, onClick: () => select('focus') },
      { label: 'Original view', icon: 'table', selected: !focus, onClick: () => select('original') },
    ]} />
  </>;
}

export function FocusHeader({ date }) {
  const s = useSession();
  const properties = s.properties.filter(p => !s.entity || p.entity_id === s.entity.id);
  return <div className="mx-auto max-w-[1180px] mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
    <div className="flex flex-wrap items-baseline gap-x-3">
      <Heading as="h1" size="page">Today</Heading>
      <span className="text-sm text-muted">{date}</span>
    </div>
    <div className="order-last grid w-full grid-cols-2 gap-2 md:order-none md:ml-auto md:w-auto md:max-w-[55%]">
      <Select aria-label="Today entity" value={s.entityId} onChange={s.setEntityId}
        options={[{ value: 'household', label: 'All entities' }, ...s.entities.map(e => ({ value: e.id, label: e.name }))]} />
      <Select aria-label="Today property" value={s.property?.id || ''} onChange={v => v ? s.setPropertyId(v) : s.setEntityId(s.entityId)}
        options={[{ value: '', label: 'All properties' }, ...properties.map(p => ({ value: p.id, label: p.name }))]} />
    </div>
    <div className="ml-auto flex items-center md:ml-0"><TodaySettings focus /></div>
  </div>;
}

const icons = { finance: 'money', 'deal-inbox': 'search', deals: 'filter', projects: 'folder', email: 'mail', calls: 'phone' };
const labels = { 'deal-inbox': 'Opportunities', email: 'Unread emails', calls: 'Unread calls' };

export function FocusFigures({ tiles, work, scoped, previous }) {
  const ordered = [...tiles].sort((a,b) => Number(b.page === 'finance') - Number(a.page === 'finance'));
  return <div aria-label="Headline figures" role="group" className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6 xl:gap-3">
    {ordered.map(t => {
      const global = scoped && ['deal-inbox', 'deals'].includes(t.page);
      const late = t.page === 'projects' && work.behind;
      const compare = t.page === 'finance' && previous && (previous.income || previous.costs);
      const hint = compare ? 'Last month ' + money(previous.net) : global ? 'All deals' : late && work.overdue ? work.overdue + ' behind plan'
        : t.page === 'email' ? 'Open inbox' : t.page === 'calls' ? 'Open calls' : t.hint;
      return <a className="panel group min-w-0 p-3 sm:p-4 transition hover:border-brand/50 hover:shadow-card" key={t.id || t.page} href={t.href}>
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted group-hover:text-brand">
          <Glyph name={icons[t.page] || 'chart'} />{labels[t.page] || t.label}
        </span>
        <span className={cx('sm:my-1 block break-words text-xl font-semibold tracking-tight tabular-nums', t.tone === 'danger' ? 'text-rose-700' : 'text-ink')}>{t.value}</span>
        <span className={cx('block truncate text-xs', late ? 'text-amber-800' : 'text-muted')} title={hint}>{hint}</span>
      </a>;
    })}
  </div>;
}

function PanelTitle({ title, href, link }) {
  return <div className="mb-3 flex items-center justify-between gap-2">
    <Heading as="h2">{title}</Heading>
    {href && <TextButton href={href}>{link}<Glyph name="external" /></TextButton>}
  </div>;
}

export function Schedule({ entries, day, dots }) {
  const session = useSession();
  const [week, setWeek] = useState(false);
  const [more, setMore] = useState(false);
  const list = entries.filter(v => v.status !== 'completed' && (week || calendarDay(v.scheduled_for) === day));
  return <section className="panel flex min-w-0 flex-col p-3 sm:p-4">
    <PanelTitle title={week ? 'Next seven days' : 'Today’s schedule'} href={session.can('calendar') && session.isOwner ? '#/viewings' : '#/tasks'} link={session.can('calendar') && session.isOwner ? 'Calendar' : 'Tasks'} />
    {!list.length && <p className="pb-4 text-sm text-muted">{week ? 'Nothing scheduled this week.' : 'No more events or tasks today.'}</p>}
    <ul className="flex-1">
      {(more ? list : list.slice(0,4)).map(v => <li key={v.id} className="group">
        <a href={v.href} className="flex gap-3 rounded-lg hover:bg-paper">
          <span className="w-16 shrink-0 pt-2 text-right text-sm font-medium tabular-nums">
            {week && <span className="block text-xs text-muted">{daysAway(day, calendarDay(v.scheduled_for))}</span>}
            {v.category === 'Tasks' ? 'Due' : v.all_day ? 'All day' : calendarTime(v.scheduled_for)}
          </span>
          <span className="relative mt-1 border-l border-dashed border-edge group-last:border-transparent">
            <span className={cx('absolute -left-1 top-2 h-2 w-2 rounded-full', dots[v.category])} />
          </span>
          <span className="min-w-0 flex-1 py-2">
            <span className="block break-words text-sm font-semibold group-hover:text-brand">{v.title || v.category}</span>
            <span className="block truncate text-xs text-muted">{v.project || v.category}</span>
          </span>
          <span className="self-center"><OwnerMark id={v.owner_user_id} /></span>
        </a>
      </li>)}
    </ul>
    <div className="mt-2 flex flex-wrap justify-between gap-2 border-t border-line pt-2">
      <EventLink text />
      {list.length > 4 && <TextButton onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show all (' + list.length + ')'}</TextButton>}
      <TextButton onClick={() => { setMore(false); setWeek(!week); }}>{week ? 'Today only' : 'Next 7 days'}</TextButton>
    </div>
  </section>;
}

export function Health({ result, expanded, toggle }) {
  const { rent, occupancy } = result.data || {};
  const vacant = occupancy?.vacant || [];
  return <section className="panel min-w-0 p-3 sm:p-4">
    <PanelTitle title="Portfolio health" href="#/finance" link="Finance" />
    <ErrorNotice error={result.error} onRetry={result.reload} />
    {result.loading && !rent && <Loading />}
    {rent && <a href="#/finance/rent-ledger" className="block text-sm hover:text-brand">
      <span className="flex flex-wrap items-baseline justify-between gap-1">
        <strong>Rent collected</strong>
        {rent.collectedPct == null ? <span className="text-muted">No expected rent recorded</span>
          : <span className="tabular-nums">{money(rent.received)} of {money(rent.expected)} <strong className="ml-2">{rent.collectedPct}%</strong></span>}
      </span>
      {rent.collectedPct != null && <span className="mt-2 block h-2.5 overflow-hidden rounded-full bg-paper">
        <span className="block h-full rounded-full bg-emerald-600" style={{width: Math.min(100, Math.max(0, rent.collectedPct)) + '%'}} />
      </span>}
      {rent.arrears > 0 && <span className="mt-1 block text-xs text-rose-700">{money(rent.arrears)} overdue across all months</span>}
    </a>}
    <RentBreakdown rent={rent} month={result.data?.month} />
    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3 text-sm">
      {occupancy && <a href="#/portfolio" className="inline-flex items-center gap-1.5 font-medium hover:text-brand"><Glyph name="home" />{occupancy.let} of {occupancy.total} let</a>}
      {!!vacant.length && <a className="text-muted hover:text-brand" href={vacant.length === 1 ? '#/property/' + vacant[0].id + '/tenancy' : '#/portfolio'}>{vacant.length} vacant{vacant.length === 1 && ' · ' + vacant[0].name}</a>}
      <TextButton className="ml-auto" aria-expanded={expanded} onClick={toggle}>{expanded ? 'Hide briefing' : 'Business briefing'}</TextButton>
    </div>
  </section>;
}

export function Automations({ summary, day, notices, runs }) {
  const s = useSession();
  const next = summary.next;
  const [open, setOpen] = useState(false);
  return <section className="panel min-w-0 p-3 sm:p-4">
    <PanelTitle title="Automations" href={s.canOpen('queue') ? '#/queue' : '#/recipes/runs'} link={s.canOpen('queue') ? 'Queue' : 'All runs'} />
    <a href="#/recipes/runs" className="flex items-center gap-2 text-sm font-medium hover:text-brand">
      <Glyph name="check" className="text-emerald-700" />{summary.completed} completed today
    </a>
    <div className="my-2 border-t border-line pt-2 text-sm">
      {next ? <a className="flex gap-2 hover:text-brand" href={'#/recipes/runs/' + next.id}><Glyph name="clock" className="mt-1" />
        <span><strong>Next · {daysAway(day, calendarDay(next.at))} {calendarTime(next.at)}</strong><span className="block break-words text-muted">{next.name}</span></span>
      </a> : <span className="text-muted">No scheduled recipe steps.</span>}
    </div>
    <TextButton aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide activity' : 'Recent activity'}{notices.length ? ' (' + notices.length + ' notices)' : ''}</TextButton>
    {open && <div className="mt-2">{runs}</div>}
  </section>;
}

export function AskMaestro() {
  const [question, setQuestion] = useState('');
  return <form className="panel flex items-center gap-2 px-3 py-2" onSubmit={e => {
    e.preventDefault();
    if (!question.trim()) return;
    window.dispatchEvent(new CustomEvent('nectar:ask', { detail: question.trim() }));
    setQuestion('');
  }}>
    <MaestroPortrait />
    <Input look="bare" className="min-w-0 flex-1" aria-label="Ask Maestro" placeholder="Ask Maestro…" value={question} onChange={e => setQuestion(e.target.value)} />
    <IconButton icon="mic" label="Speak to Maestro" onClick={() => window.dispatchEvent(new Event('nectar:voice-maestro'))} />
    <Button type="submit" variant="primary" disabled={!question.trim()} aria-label="Send question"><Glyph name="up" /></Button>
  </form>;
}
