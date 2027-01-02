import { useState, useEffect } from 'react';
import { api, useLoad } from '../api.js';
import { Button, Card, Tag, TextButton, RefreshButton } from '../../components/ui.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import DecisionModal, { decisionOutcome } from './DecisionModal.jsx';
import MaestroPortrait from './MaestroPortrait.jsx';

export default function MaestroWork() {
  const work = useLoad(() => api.get('/api/maestro/work'), 'maestro-work', { topics: ['approvals', 'contacts', 'email'] });
  const [review, setReview] = useState(null),
    [result, setResult] = useState(null);
  const { reload } = work;
  useEffect(() => {
    const update = () => {
      if (!document.hidden) reload();
    };
    window.addEventListener('focus', update);
    const timer = setInterval(update, 60000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, [reload]);
  const { pending = [], activity = [], findings = [] } = work.data || {};
  const stamp = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div className="flex items-center gap-2">
        <MaestroPortrait />
        <strong>Maestro</strong>
        <TextButton href="#/">Back to Today</TextButton>
        <span className="ml-auto">
          <RefreshButton onClick={reload} />
        </span>
      </div>
      <ErrorNotice error={work.error} onRetry={reload} />
      {result && decisionOutcome(result)}
      {work.loading && !work.data ? (
        <Loading />
      ) : (
        work.data && (
          <>
            <Card
              title={'Needs your approval · ' + pending.length}
              subtitle="Maestro prepares messages and calls. Only you can release them."
            >
              {!pending.length && <p className="text-sm text-muted">No drafts waiting.</p>}
              <div className="divide-y divide-line">
                {pending.map((r) => (
                  <div key={r.id} className="flex items-start gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1 break-words">
                      <strong>{r.title}</strong>
                      <p>
                        {r.recipient} · {stamp(r.at)}
                      </p>
                      <p className="whitespace-pre-line text-muted">{r.why}</p>
                    </div>
                    <Button onClick={() => setReview(r.id)}>Review</Button>
                  </div>
                ))}
              </div>
            </Card>
            <Card title="Letting agent checks" actions={<TextButton href="#/finance/suppliers">Agents</TextButton>}>
              {!findings.length && <p className="text-sm text-muted">No unresolved questions from the latest checks.</p>}
              {findings.map((r) => (
                <div key={r.id} className="border-b border-line py-2 text-sm">
                  <strong>{r.title}</strong>
                  <p>{r.detail}</p>
                  <span className="text-muted">
                    {r.agent} · {r.state}
                  </span>
                </div>
              ))}
            </Card>
            <Card title="Recent activity" subtitle="What changed and why">
              <div className="divide-y divide-line">
                {activity.map((r) => (
                  <div className="py-3 text-sm" key={r.id}>
                    <div className="flex flex-wrap items-center gap-2">
                      <strong>{r.title}</strong>
                      <Tag>{r.status}</Tag>
                      <span className="text-xs text-muted">{stamp(r.at)}</span>
                      {r.path?.startsWith('#/') && <TextButton href={r.path}>Open</TextButton>}
                    </div>
                    <p className="whitespace-pre-line break-words text-muted">{r.why}</p>
                  </div>
                ))}
              </div>
              {!activity.length && <p className="text-sm text-muted">No recent activity.</p>}
            </Card>
          </>
        )
      )}
      {review && (
        <DecisionModal
          id={review}
          onDone={(r) => {
            setResult(r);
            window.dispatchEvent(new Event('nectar:approvals'));
            reload();
          }}
          onClose={() => setReview(null)}
        />
      )}
    </div>
  );
}
