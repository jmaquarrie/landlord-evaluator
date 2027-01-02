import { OwnerOnly } from '../session.jsx';
import { api, useLoad } from '../api.js';
import { FeedbackItem } from '../Feedback.jsx';
import { useState } from 'react';
import { Input } from '../../components/ui.jsx';
import { PageHeader } from '../components.jsx';
import { calendarDay } from '../../lib/calendar.js';
import { groupBy } from '../../lib/groupBy.js';
import changes from '../../lib/changelog.json';

const dates = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'Europe/London' });
const rows = changes.map(change => ({ ...change, day: calendarDay(change.mergedAt) }));

function ReadyForTest() {
  const feedback = useLoad(() => api.get('/api/feedback', { status:'uat', limit:5000, sort:'created_at', dir:'desc' }), 'changelog-uat');
  const items = (feedback.data || []).filter(item => item.status === 'uat');
  return <details className="rounded-xl border border-line bg-surface p-4">
    <summary className="cursor-pointer text-sm font-semibold">Ready for UAT · {items.length}</summary>
    {feedback.error && <p role="alert">{feedback.error.message}</p>}
    <ul>{items.map(item => <FeedbackItem key={item.id+item.updated_at} item={item} showPage
      onSaved={()=>feedback.reload()} onDeleted={()=>feedback.reload()}/>)}</ul>
  </details>;
}

export default function ChangelogPage() {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const matches = rows.filter(row => !query || (row.day + ' #' + row.number + ' ' + row.title).toLowerCase().includes(query));
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Changelog" subtitle="NectarOS updates by merge date, in UK time." />
      <OwnerOnly><ReadyForTest /></OwnerOnly>
      <Input type="search" aria-label="Search changes" placeholder="Search changes, dates or PR numbers" value={search} onChange={e => setSearch(e.target.value)} />
      <p className="text-sm text-muted" role="status">
        {matches.length ? matches.length + (matches.length === 1 ? ' change' : ' changes') : 'No changes found. Try another search.'}
      </p>
      {Array.from(groupBy(matches, 'day'), ([day, items], index) => (
        <details key={day} open={Boolean(query) || index === 0} className="rounded-xl border border-line bg-surface">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold">
            <time dateTime={day}>{dates.format(new Date(items[0].mergedAt))}</time>
            <span className="ml-2 font-normal text-muted">{items.length}</span>
          </summary>
          <ul className="divide-y divide-line border-t border-line text-sm">
            {items.map(row => (
              <li key={row.number} className="flex items-start gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 break-words">{row.title}{row.feedback?.length>0&&<span className="block text-xs text-muted">{row.feedback.map(id=>'F-'+id).join(' · ')}</span>}</span>
                <a className="text-muted hover:underline" href={'https://github.com/jmaquarrie/landlord-evaluator/pull/' + row.number}
                  target="_blank" rel="noreferrer" aria-label={'View pull request ' + row.number}>#{row.number}</a>
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
