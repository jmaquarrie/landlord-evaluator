// Ask: search and questions over your documents. Approvals and AI spend live in Settings > AI and Hermes.
// Server: server/src/routes/agent.js.
import { useEffect, useState } from 'react';
import { hashQuery } from '../../router.js';
import { Library } from './DocumentLibrary.jsx';
import { Button, Card, Notice, Tag, TextButton, Input, TextBox } from '../../components/ui.jsx';
import { api, openFile, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { ListFrame } from '../components/ListBar.jsx';

/** Ask: search your documents, or ask a question and get an answer with its sources. */
export default function AskPage() {
  return (
    <RequireServer title="Ask docs">
      <Ask />
    </RequireServer>
  );
}

const RECORD_HREF = {
  property: (id) => `#/property/${id}/documents`, contact: (id) => `#/contact/${id}`, project: (id) => `#/project/${id}`,
  entity: (id) => `#/entity/${id}`, deal: (id) => `#/deal/${id}`,
};

function Ask() {
  const session = useSession();
  const cfg = useLoad(() => api.get('/api/documents/config'), 'askcfg');
  const wanted = hashQuery().q || ''; // from the search box: finding passages costs nothing, so it starts at once
  const [q, setQ] = useState(wanted);
  const [state, setState] = useState(null);
  const run = async (useAi, words = q) => {
    if (!words.trim()) return;
    setState({ loading: true });
    try {
      const r = await api.post('/api/documents/ask', { question: words.trim(), useAi });
      setState({ r });
    } catch (e) {
      setState({ error: e });
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (wanted) { setQ(wanted); run(false, wanted); } }, [wanted]);
  const ai = cfg.data?.aiAvailable;
  return (
    <>
      <PageHeader title="Search documents" info="Searches your uploaded documents" switcher={false} />
      <ListFrame>
        <div className="list-top border-b border-line px-3 py-3 sm:px-5">
          <form className="flex flex-nowrap items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); run(true); }}>
            <Input aria-label="Question" className="min-w-0 flex-1" placeholder="When does the gas certificate at 12 Sample Street run out?" value={q} onChange={(e) => setQ(e.target.value)} />
            {ai && <Button type="button" onClick={() => run(false)} disabled={!q.trim() || state?.loading}>Search only</Button>}
            <Button variant="primary" type="submit" disabled={!q.trim() || state?.loading}>{ai ? 'Ask' : 'Search'}</Button>
          </form>
          <p className="mt-1.5 text-xs leading-snug text-muted">
            {ai ? `Answered by ${cfg.data.aiModel}. Counts towards the AI cap.` : 'No AI model set, so this shows matching passages.'}
            {session.isOwner && <> <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/ai">Settings › AI and Hermes</a></>}
          </p>
        </div>
        {(state?.loading || state?.error || state?.r) && (
          <div className="divide-y divide-line border-b border-line">
            {state?.loading && <div className="px-3 py-4 sm:px-5"><Loading /></div>}
            {state?.error && <div className="px-3 py-3 sm:px-5"><ErrorNotice error={state.error} /></div>}
            {state?.r && (
              <>
                {state.r.answer && (
                  <div className="bg-paper/40 px-3 py-3 text-ink sm:px-5 sm:py-4">
                    <div className="text-xs font-medium text-brand">Answer</div>
                    <p className="mt-1 whitespace-pre-wrap text-base leading-relaxed text-ink">{state.r.answer}</p>
                  </div>
                )}
                {state.r.note && <div className="px-3 py-3 sm:px-5"><Notice>{state.r.note}</Notice></div>}
                {state.r.sources.map((s) => (
                  <div key={s.id} className="px-3 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 leading-snug">
                      <TextButton onClick={() => openFile(`/api/attachments/file/${s.id}`)}>{s.filename}</TextButton>
                      <span className="flex items-center gap-2 text-xs text-muted">
                        {s.used && <Tag tone="success">Used in the answer</Tag>}
                        {RECORD_HREF[s.record_type] ? <a className="text-ink underline decoration-edge underline-offset-2" href={RECORD_HREF[s.record_type](s.record_id)}>Open the {s.record_type}</a> : s.record_type}
                      </span>
                    </div>
                    {s.passages.map((p, i) => <p key={i} className="mt-1.5 text-sm leading-snug text-ink/80">{p}</p>)}
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </ListFrame>
      <div className="mt-4">
        <Library />
      </div>
    </>
  );
}

const TEMPLATE_FIELDS = [
  ['complianceSubject', 'Certificates email: subject', 1],
  ['complianceBody', 'Certificates email: body. {{agent}} first name, {{items}} the list, {{properties}}, {{signoff}}', 8],
  ['repairSubject', 'Repair query: subject', 1],
  ['repairBody', 'Repair query: body. {{agent}}, {{property}}, {{description}}, {{amount}}, {{limit}}, {{period}}, {{signoff}}', 8],
  ['quoteSubject', 'Ask for a quote: subject', 1],
  ['quoteBody', 'Ask for a quote: body. {{agent}}, {{job}}, {{property}}, {{signoff}}', 6],
  ['acceptSubject', 'Accept a quote: subject', 1],
  ['acceptBody', 'Accept a quote: body. {{agent}}, {{job}}, {{property}}, {{amount}}, {{signoff}}', 8],
  ['jobChaseSubject', 'Chase a repair: subject', 1],
  ['jobChaseBody', 'Chase a repair: body. {{agent}}, {{job}}, {{property}}, {{waiting}}, {{signoff}}', 6],
  ['photosSubject', 'Ask for photos: subject', 1],
  ['photosBody', 'Ask for photos: body. {{agent}}, {{job}}, {{property}}, {{signoff}}', 6],
  ['invoiceQuerySubject', 'Query an invoice: subject', 1],
  ['invoiceQueryBody', 'Query an invoice: body. {{agent}}, {{job}}, {{property}}, {{invoice}}, {{amount}}, {{signoff}}', 6],
  ['rentSubject', 'Raise the rent: subject', 1],
  ['rentBody', 'Raise the rent: body. {{agent}}, {{property}}, {{from}}, {{to}}, {{starts}}, {{giveBy}}, {{signoff}}', 8],
  ['petSubject', 'Answer a pet request: subject', 1],
  ['petBody', 'Answer a pet request: body. {{agent}}, {{property}}, {{asked}}, {{pet}}, {{answer}}, {{reason}}, {{due}}, {{signoff}}', 6],
  ['watchSubject', 'Questions for the agent: subject', 1],
  ['watchBody', 'Questions for the agent: body. {{agent}}, {{items}} the questions, {{replyBy}}, {{signoff}}', 8],
  ['signoff', 'Sign-off (your name)', 1],
];

/** Settings > Assistant: run the chasers now, and edit their wording. */
export function ChaserSettings() {
  const settings = useLoad(() => api.get('/api/config/settings'), 'settings-chasers');
  const [form, setForm] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  if (settings.loading) return <Loading />;
  const value = settings.data?.chaser_templates || {};
  const f = form || value;
  const run = async (dryRun) => {
    setError(null);
    try {
      const r = await api.post('/api/chasers/run', { dryRun });
      const skipped = r.skipped.filter((s) => s.reason !== 'already chased');
      setMsg(`${dryRun ? 'Would draft' : 'Drafted'} ${r.count}: ${r.drafted.map((d) => d.title).join('; ') || 'nothing due'}.${skipped.length ? ` Skipped ${skipped.length}: ${skipped.map((s) => `${s.title} (${s.reason})`).join('; ')}.` : ''}${dryRun ? '' : ' They are waiting on Today.'}`);
    } catch (e) {
      setError(e);
    }
  };
  const save = async () => {
    setError(null);
    try {
      await api.put('/api/config/settings/chaser_templates', { value: f });
      setForm(null);
      settings.reload();
      setMsg('Wording saved.');
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Card title="Message wording" info="Chasers and repair messages. Drafts only, sent after you approve"
      actions={<><Button onClick={() => run(true)}>Preview</Button><Button onClick={() => run(false)}>Draft now</Button></>}>
      <ErrorNotice error={error} />
      {msg && <Notice>{msg}</Notice>}
      <div className="mt-3 space-y-3">
        {TEMPLATE_FIELDS.map(([k, label, rows]) => (
          <label key={k} className="block text-xs font-medium text-muted">{label}
            {rows > 1
              ? <TextBox rows={rows} className="mt-1 block w-full font-mono" value={f[k] || ''} onChange={(e) => setForm({ ...f, [k]: e.target.value })} />
              : <Input className="mt-1 block w-full" value={f[k] || ''} onChange={(e) => setForm({ ...f, [k]: e.target.value })} />}
          </label>
        ))}
      </div>
      {form && <div className="mt-3"><Button variant="primary" onClick={save}>Save wording</Button></div>}
    </Card>
  );
}

