// Today's few most important things, ranked on the server by fixed rules (domain/brief.js), with the full list behind them.
import { useEffect, useRef, useState } from 'react';
import { Button, Notice, Tag, TextButton } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ActionsMenu, ErrorNotice, Loading } from '../components.jsx';
import { dueLabel } from '../format.js';

const fullDay = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

function BriefRow({ item, busy, onAnswer }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0 flex-1 basis-64">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium text-ink">{item.title}</span>
          <Tag tone={item.urgent ? 'danger' : item.legal ? 'warning' : 'neutral'}>{item.due_on ? dueLabel(item.due_on) : item.label}</Tag>
        </div>
        {item.why && <p className="mt-0.5 text-xs text-muted">{item.why}</p>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <ActionsMenu icon="more" label={`More for ${item.title}`} disabled={busy} items={[
          { label: 'Remind me next week', onClick: () => onAnswer(item, 'week') },
          { label: 'Remind me next month', onClick: () => onAnswer(item, 'month') },
          { label: 'Remind me next year', onClick: () => onAnswer(item, 'year') },
          { label: 'Ignore', hint: 'Unless there is more', onClick: () => onAnswer(item, 'ignore') },
          !item.legal && 'divider',
          !item.legal && { label: 'Not useful', hint: 'Show fewer', onClick: () => onAnswer(item, 'not_useful') },
        ]} />
        <Button size="sm" href={item.action.href}>{item.action.label}</Button>
      </div>
    </li>
  );
}

/**
 * @param {{ Card: any, section: string, title: string, filter: object, count: number, asked: number, children: any }} props
 * `Card` is Today's own folding card and `section` the name it is saved under, `children` the full list, and each rise in `asked` brings that list into view.
 */
export default function DailyBrief({ Card, section, title, filter, count, asked = 0, children }) {
  const box = useRef(null);
  const brief = useLoad(() => api.get('/api/brief', filter), `brief-${JSON.stringify(filter)}`, { remember: true });
  const [all, setAll] = useState(false);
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

  useEffect(() => {
    if (!asked) return;
    setAll(true);
    requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, [asked]);

  const change = async (fn) => {
    setBusy(true);
    setError(null);
    try { setSaid(await fn() || null); reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const answer = (item, choice) => change(() => api.post('/api/brief/answer', { key: item.key, choice }));
  const undo = () => change(async () => { await api.del(`/api/brief/answer/${encodeURIComponent(said.id)}`); });

  const items = brief.data?.items || [];
  if (brief.data && !items.length && !count && !said) return null;
  return (
    <div ref={box} className="h-full scroll-mt-16"><Card section={section} title={title} info="Ranked by legal risk, deadline and money, using fixed rules.">
      <ErrorNotice error={error || brief.error} onRetry={reload} />
      {said && (
        <div className="mb-2"><Notice>
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span>{said.choice === 'later' ? `“${said.title}” will be back on ${fullDay(said.until)}.${said.deadline ? ` Its legal deadline is before that, on ${fullDay(said.deadline)}.` : ''}`
              : said.choice === 'ignore' ? `“${said.title}” is ignored. It comes back only if there is more to it, and stays in the full list.` : `“${said.title}” is hidden, and items like it will rank lower.`}</span>
            <TextButton onClick={undo} disabled={busy}>Undo</TextButton>
          </span>
        </Notice></div>
      )}
      {brief.loading && !brief.data ? <Loading /> : (
        <>
          {items.length > 0 ? <ul className="divide-y divide-line/80">{items.map((i) => <BriefRow key={i.key} item={i} busy={busy} onAnswer={answer} />)}</ul>
            : brief.data && <p className="text-sm text-muted">Nothing to put first today.</p>}
          {count > 0 && <TextButton aria-expanded={all} onClick={() => setAll((v) => !v)} className="mt-2.5">{all ? 'Hide the full list' : `Everything that needs attention (${count})`}</TextButton>}
          {all && <div className="mt-1.5 border-t border-line pt-1.5">{children}</div>}
        </>
      )}
    </Card></div>
  );
}
