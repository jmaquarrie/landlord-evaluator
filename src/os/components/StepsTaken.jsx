// What was done about an email or a call, as small marks on its timeline (F-563).
// Server: server/src/domain/stepsTaken.js.
import { useEffect, useState } from 'react';
import { Glyph, Tag, TextButton, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice } from '../components.jsx';

const stamp = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const TONES = { Finished: 'success', Done: 'success', Failed: 'danger', 'Ran out of time': 'danger', 'Needs your approval': 'warning', Waiting: 'warning', Running: 'accent' };
const FIRST = 6;

/** The steps, oldest first. They load again after anything is changed in the app. */
export function useSteps(type, id) {
  const { isOwner, can } = useSession();
  const on = isOwner && can('recipes');
  const steps = useLoad(() => (on && id ? api.get(`/api/steps-taken/${type}/${encodeURIComponent(id)}`) : Promise.resolve([])), `steps/${type}/${id}/${on}`);
  const { reload } = steps;
  useEffect(() => {
    let timer;
    const later = () => { clearTimeout(timer); timer = setTimeout(reload, 400); };
    window.addEventListener('nectar:actions', later);
    window.addEventListener('focus', later);
    return () => { clearTimeout(timer); window.removeEventListener('nectar:actions', later); window.removeEventListener('focus', later); };
  }, [reload]);
  return steps;
}

/** One step. `mark` places its icon on the line drawn by the list around it. */
export function Step({ step, mark = '-left-[29px]' }) {
  const by = step.by && !['owner', 'engine', 'calls'].includes(step.by) ? step.by : null;
  const when = step.until ? ` for ${stamp.format(new Date(step.until))}` : '';
  return (
    <li className="relative min-w-0">
      <span aria-hidden="true" className={cx('absolute top-0 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface text-muted', mark)}><Glyph name={step.icon} className="!h-3 !w-3" /></span>
      <div className="flex min-h-6 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
        <span className="font-medium text-ink">{step.text}{when}</span>
        {step.detail && (step.href
          ? <a href={step.href} className="min-w-0 max-w-full truncate text-brand hover:underline">{step.detail}</a>
          : <span className="min-w-0 max-w-full truncate text-muted">{step.detail}</span>)}
        {!step.detail && step.href && <TextButton href={step.href}>Open</TextButton>}
        {step.state && <Tag tone={TONES[step.state] || 'neutral'}>{step.state}</Tag>}
        <span className="ml-auto text-muted">{by && `${by} · `}<time dateTime={step.at}>{stamp.format(new Date(step.at))}</time></span>
      </div>
    </li>
  );
}

/** A call's own timeline: the call, then each step taken after it. */
export default function StepsTaken({ type, id, start }) {
  const steps = useSteps(type, id);
  const [all, setAll] = useState(false);
  const list = steps.data || [];
  const shown = all ? list : list.slice(-FIRST);
  return (
    <section aria-label="Steps taken" className="space-y-2">
      <ErrorNotice error={steps.error} onRetry={steps.reload} />
      <ol className="relative ml-3 space-y-2 pl-5 before:absolute before:bottom-3 before:left-0 before:top-3 before:border-l-2 before:border-dotted before:border-line">
        <Step step={start} mark="-left-8" />
        {shown.length < list.length && <li><TextButton onClick={() => setAll(true)}>Show {list.length - shown.length} earlier</TextButton></li>}
        {shown.map((s) => <Step key={s.key} step={s} mark="-left-8" />)}
        {!list.length && !steps.loading && !steps.error && <li className="text-xs text-muted">Nothing done about this yet.</li>}
      </ol>
    </section>
  );
}
