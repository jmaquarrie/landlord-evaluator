import { useState } from 'react';
import { Button, Card, Chip, EmptyState, Glyph, IconButton, Tag, cx } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';

const formatWhen = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
};

const KIND_META = {
  email: { label: 'Scheduled email', icon: 'mail', tone: 'blue' },
  call: { label: 'Queued AI call', icon: 'phone', tone: 'amber' },
  recipe: { label: 'Next recipe step', icon: 'sparkle', tone: 'teal' },
};

function QueueContent() {
  const { data, error, loading, reload } = useLoad(() => api.get('/api/queue'), []);
  const [filter, setFilter] = useState('all');
  const [busyId, setBusyId] = useState(null);
  const [err, setErr] = useState(null);

  const items = data?.items || [];
  const counts = data?.counts || { email: 0, call: 0, recipe: 0 };
  const visible = filter === 'all' ? items : items.filter((i) => i.kind === filter);

  const cancelItem = async (item) => {
    setBusyId(item.id);
    setErr(null);
    try {
      await api.del(`/api/queue/${item.kind}/${encodeURIComponent(item.id)}`);
      window.dispatchEvent(new Event('nectar:queue'));
      await reload();
    } catch (e) {
      setErr(e);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Scheduled"
        subtitle="Scheduled emails, queued AI calls, and the next step of running recipes and one-shots."
        refresh={{ onClick: reload }}
      />

      <div className="flex flex-wrap items-center gap-2">
        {[
          ['all', `All (${data?.total || 0})`],
          ['email', `Emails (${counts.email || 0})`],
          ['call', `AI calls (${counts.call || 0})`],
          ['recipe', `Recipes & one-shots (${counts.recipe || 0})`],
        ].map(([id, label]) => (
          <Chip key={id} active={filter === id} onClick={() => setFilter(id)}>
            {label}
          </Chip>
        ))}
      </div>

      {err && <ErrorNotice error={err} />}
      {error && <ErrorNotice error={error} />}

      {loading && !data ? (
        <Card><Loading /></Card>
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState
            title="Nothing queued"
            body="Scheduled emails, queued AI calls, and upcoming recipe steps will appear here."
          />
        </Card>
      ) : (
        <Card padded={false}>
          <ul className="divide-y divide-edge/60">
            {visible.map((item) => {
              const meta = KIND_META[item.kind] || KIND_META.recipe;
              return (
                <li key={`${item.kind}:${item.id}`} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-paper/50">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-edge bg-paper text-muted">
                      <Glyph name={meta.icon} className="h-3.5 w-3.5" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <a href={item.href} className="truncate text-sm font-medium text-ink hover:underline">
                          {item.title}
                        </a>
                        <Tag tone={meta.tone}>{meta.label}</Tag>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">{item.subtitle}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {item.scheduledAt && (
                      <span className="text-xs tabular-nums text-muted">
                        {formatWhen(item.scheduledAt)}
                      </span>
                    )}
                    {item.cancellable && (
                      <Button
                        disabled={busyId === item.id}
                        onClick={() => cancelItem(item)}
                      >
                        Cancel
                      </Button>
                    )}
                    <a
                      href={item.href}
                      className={cx('inline-flex items-center rounded-md border border-edge bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-paper')}
                    >
                      Open
                    </a>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}

export default function QueuePage() {
  return (
    <RequireServer>
      <QueueContent />
    </RequireServer>
  );
}
