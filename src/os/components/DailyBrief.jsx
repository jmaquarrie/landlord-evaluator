// Today's few most important things, ranked on the server by fixed rules (domain/brief.js), with the full list behind them.
import { useEffect, useState } from 'react';
import { Button, Glyph, Heading, Notice, Tag, TextButton, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ActionsMenu, ErrorNotice, Loading } from '../components.jsx';
import { dueLabel } from '../format.js';

const fullDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Asks whether the rest of the project should wait too (F-584). */
export function ProjectToo({ project, busy, onYes, onNo }) {
  return (
    <span className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
      <span>Do the same for the other {project.tasks === 1 ? 'open task' : `${project.tasks} open tasks`} in “{project.name}”?</span>
      <span className="flex items-center gap-1.5"><Button disabled={busy} onClick={onYes}>Yes</Button><Button disabled={busy} onClick={onNo}>No</Button></span>
    </span>
  );
}

const KIND_ICONS = { compliance: 'shield', tenancy: 'people', rental_rules: 'shield', insurance: 'file', loan: 'money', advice: 'money', details: 'edit', email: 'mail', email_urgent: 'mail', call: 'phone', recipe: 'refresh', task: 'check', rent: 'money' };
const TILES = { danger: 'bg-rose-50 text-rose-700', warning: 'bg-amber-50 text-amber-800', neutral: 'bg-paper text-muted' };

/** `on`: the property whose page this is, so its name is not said again on each row. */
function BriefRow({ item, busy, onAnswer, on }) {
  const tone = item.urgent ? 'danger' : item.legal ? 'warning' : 'neutral';
  return (
    <li className="relative flex items-start gap-2.5 py-2.5">
      {!on && <a href={item.action.href} aria-label={`Open ${item.title}`}
        className="absolute inset-0 rounded-lg active:bg-paper/40 focus-visible:ring-2 focus-visible:ring-brand lg:hidden" />}
      <span aria-hidden="true" className={cx('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', TILES[tone])}><Glyph name={KIND_ICONS[item.kind] || 'flag'} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium leading-snug text-ink">{on ? item.title.replace(` · ${on}`, '') : item.title}</span>
          <Tag tone={tone}>{item.due_on ? dueLabel(item.due_on) : item.label}</Tag>
        </div>
        {item.why && <p className="mt-0.5 text-xs leading-snug text-muted">{item.why}</p>}
      </div>
      <div className="relative flex shrink-0 items-center gap-1 sm:gap-1.5">
        <ActionsMenu icon="more" label={`More for ${item.title}`} disabled={busy} items={[
          { label: 'Remind me next week', onClick: () => onAnswer(item, 'week') },
          { label: 'Remind me next month', onClick: () => onAnswer(item, 'month') },
          { label: 'Remind me next year', onClick: () => onAnswer(item, 'year') },
          { label: window.location.hash.startsWith('#/today/priorities') ? 'Clear' : 'Ignore', hint: 'Unless there is more', onClick: () => onAnswer(item, 'ignore') },
          !item.legal && 'divider',
          !item.legal && { label: 'Not useful', hint: 'Show fewer', onClick: () => onAnswer(item, 'not_useful') },
        ]} />
        <span className={on ? undefined : 'hidden lg:inline-flex'}><Button href={item.action.href} aria-label={`Open ${item.title}`} title={item.action.label}>Open</Button></span>
      </div>
    </li>
  );
}

/**
 * @param {{ Card: any, section: string, title: string, filter: object, count: number, children: any }} props
 * `Card` is Today's own folding card and `section` the name it is saved under, `children` the full list.
 */
export default function DailyBrief({ Card, section, title, filter, count, on, children, notices, expanded = false, focus = false }) {
  const brief = useLoad(() => api.get('/api/brief', {...filter, priorities:true}), `brief-priorities-${JSON.stringify(filter)}`, { remember: true });
  const [all, setAll] = useState(expanded);
  const [said, setSaid] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { reload } = brief;
  useEffect(() => {
    const refresh = () => { if (!document.hidden) reload(); };
    window.addEventListener('focus', refresh);
    const every = setInterval(refresh, 300000);
    return () => { window.removeEventListener('focus', refresh); clearInterval(every); };
  }, [reload]);

  const change = async (fn) => {
    setBusy(true);
    setError(null);
    try { setSaid(await fn() || null); reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const answer = (item, choice) => change(() => api.post('/api/brief/answer', { key: item.key, choice }));
  const undo = () => change(async () => { await api.del(`/api/brief/answer/${encodeURIComponent(said.id)}${said.whole ? '?project=true' : ''}`); });
  const wholeProject = () => change(() => api.post(`/api/brief/answer/${encodeURIComponent(said.id)}/project`, {}));

  const items = brief.data?.items || [];
  if (!notices && !focus && brief.data && !items.length && !count && !said) return null;
  const rows = focus && !all ? items.slice(0, 3) : items;
  const Container = focus ? FocusPriorities : Card;
  return (
    <div><Container section={section} title={<>{title}{!focus && count > 0 && <Tag tone="neutral" className="tabular-nums">{count}</Tag>}</>} info="Ranked by legal risk, deadline and money, using fixed rules.">
      {notices}
      <ErrorNotice error={error || brief.error} onRetry={reload} />
      {said && (
        <div className="mb-2"><Notice>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>{said.whole ? `All ${said.whole} open tasks in “${said.title}” will be back on ${fullDay(said.until)}.` : said.choice === 'later' ? `“${said.title}” will be back on ${fullDay(said.until)}.${said.deadline ? ` Its legal deadline is before that, on ${fullDay(said.deadline)}.` : ''}`
              : said.choice === 'ignore' ? `“${said.title}” is ignored. It comes back only if there is more to it, and stays in the full list.` : `“${said.title}” is hidden, and items like it will rank lower.`}</span>
            <TextButton onClick={undo} disabled={busy}>Undo</TextButton>
          </span>
          {said.project && <ProjectToo project={said.project} busy={busy} onYes={wholeProject} onNo={() => setSaid({ ...said, project: null })} />}
        </Notice></div>
      )}
      {brief.loading && !brief.data ? <Loading /> : (
        <>
          {items.length > 0 ? <ul className="divide-y divide-line">{rows.map((i) => <BriefRow key={i.key} item={i} busy={busy} onAnswer={answer} on={on} />)}</ul>
            : !focus && count > 0 ? <div className="mt-1">{children}</div>
            : !notices && brief.data && <p className="text-sm text-muted">Nothing to put first today.</p>}
          {focus && !expanded && (items.length > 0 || count > 0 || notices) && <a className="mt-3 inline-flex min-h-9 items-center text-sm text-brand" href="#/today/priorities">View all priorities</a>}
          {!focus && items.length > 0 && (count > 0 || (focus && items.length > 3)) && <TextButton aria-expanded={all} onClick={() => setAll((v) => !v)} className="mt-2.5">{all ? 'Show less' : `Show all (${count})`}</TextButton>}
          {!focus && items.length > 0 && all && <div className="mt-1.5 border-t border-line pt-1.5">{children}</div>}
        </>
      )}
    </Container></div>
  );
}

function FocusPriorities({ title, children }) {
  return <>
    <Heading as="h2">{title}</Heading>
    {children}
  </>;
}
