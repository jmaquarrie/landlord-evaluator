import { useEffect, useState } from 'react';
import { api, openAttachment, openFile, useLoad } from '../api.js';
import { Button, Card, Notice, TextButton, BackLink, Heading, Input } from '../../components/ui.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';

const sections = {
  statement: 'Agent statements',
  property: 'Properties',
  contact: 'Contacts',
  email: 'Emails',
  capture: 'Scans to check',
  chat: 'Ask chats',
  project: 'Projects',
  deal: 'Deals',
  task: 'Tasks',
  entity: 'Owning entities',
  person: 'People',
  loan: 'Loans',
  insurance: 'Insurance',
  ledger: 'Transactions',
  compliance: 'Compliance',
  tenancy: 'Tenancies',
  service_charge: 'Service charges',
};

function parent(a) {
  const id = encodeURIComponent(a.record_id);
  const page = {
    statement: '/statement/' + id,
    property: '/property/' + id + '/documents',
    project: '/project/' + id,
    contact: '/contact/' + id,
    email: '/email/' + id,
    capture: '/scan/' + id,
    chat: '/chat/' + id,
    deal: '/deal/' + id + '/viewing',
    entity: '/entity/' + id,
    person: '/owners/people',
    task: a.project_id ? '/project/' + encodeURIComponent(a.project_id) + '?task=' + id : '/tasks',
    loan: '/finance/loans',
    insurance: '/finance/insurance',
    ledger: '/finance/transactions',
  }[a.record_type];
  return page && a.label ? '#' + page : null;
}

function Files({ files, onError }) {
  return (
    <ul className="divide-y divide-line">
      {files.map((a) => (
        <li key={a.id} className="py-2">
          {a.google_id ? (
            <a
              className="block break-words text-sm font-medium text-ink underline decoration-edge underline-offset-2"
              target="_blank"
              rel="noreferrer"
              href={'https://drive.google.com/open?id=' + encodeURIComponent(a.google_id)}
            >
              {a.filename} ↗
            </a>
          ) : (
            <TextButton className="block w-full break-words text-left"
              onClick={() =>
                (a.record_type === 'statement'
                  ? openFile('/api/statements/' + encodeURIComponent(a.record_id) + '/file')
                  : openAttachment(a)
                ).catch(onError)
              }
            >
              {a.filename}
            </TextButton>
          )}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted">
            {parent(a) ? (
              <a className="break-words underline" href={parent(a)}>
                {a.label}
              </a>
            ) : (
              <span>{a.label || 'Unlinked file'}</span>
            )}
            <time>{dayMonth(a.created_at)}</time>
          </div>
          {a.tags?.length > 0 && <p className="mt-1 break-words text-xs text-muted">{a.tags.join(' · ')}</p>}
        </li>
      ))}
    </ul>
  );
}

export function Library() {
  const [text, setText] = useState('');
  const [q, search] = useState('');
  const [type, group] = useState('');
  const [offset, page] = useState(0);
  const [error, setError] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => {
      page(0);
      search(text.trim());
    }, 220);
    return () => clearTimeout(t);
  }, [text]);
  const result = useLoad(
    () => api.get('/api/documents/library', { type, q, offset }),
    JSON.stringify([type, q, offset]),
  );
  const files = result.data || [];
  const groups = Object.entries(sections)
    .map(([key, label]) => ({ key, label, rows: files.filter((a) => a.record_type === key) }))
    .filter((x) => x.rows.length);
  const change = (k) => {
    setError(null);
    page(0);
    group(k);
  };
  const total = files[0]?.total || 0;
  return (
    <section className="mt-6">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <Heading as="h2" size="title">Document library</Heading>
          <p className="text-sm text-muted">
            {type ? sections[type] : 'Five most recent files in each section, including files without searchable text.'}
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          {type && <BackLink onClick={() => change('')}>All sections</BackLink>}
          <Input
            type="search"
            value={text}
            aria-label="Filter the document library"
            placeholder="Filter by file, record or tag"
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 sm:w-64"
          />
        </div>
      </div>
      <ErrorNotice error={error || result.error} onRetry={result.reload} />
      {result.loading ? (
        <Loading />
      ) : !files.length && !result.error ? (
        <Notice>
          {text
            ? 'No files match that filter.'
            : 'No files in this section yet. Attach a file to a property, contact or project to find it here.'}
        </Notice>
      ) : null}
      <div className={type ? '' : 'grid gap-4 md:grid-cols-2 xl:grid-cols-3'}>
        {groups.map(({ key, label, rows }) => (
          <Card
            key={key}
            title={label + ' · ' + rows[0].total}
            actions={
              !type &&
              rows[0].total > rows.length && (
                <Button
                  size="sm"
                  aria-label={'View all ' + label.toLowerCase() + ' documents'}
                  onClick={() => change(key)}
                >
                  View all
                </Button>
              )
            }
          >
            <Files files={rows} onError={setError} />
          </Card>
        ))}
      </div>
      {type && (total > 50 || offset > 0) && (
        <div className="mt-3 flex items-center gap-3 text-sm">
          <Button disabled={offset === 0} onClick={() => page(Math.max(0, offset - 50))}>
            Previous
          </Button>
          {offset + 1}–{offset + files.length} of {total}
          <Button disabled={offset + files.length >= total} onClick={() => page(offset + files.length)}>
            Next
          </Button>
        </div>
      )}
    </section>
  );
}
