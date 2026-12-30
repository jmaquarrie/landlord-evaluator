// Letting agent statements: upload the monthly PDF, review what was read, post it to the ledger.
// Server side: server/src/routes/statements.js. The n8n recipe in docs/AUTOMATIONS.md sends them in by email.
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Notice, Tag, cx, Heading, DataTable, IconButton, Input, Picker, Answer, Stat } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, openFile, useLoad } from '../api.js';
import { useAgencyChoices } from '../agencyChoices.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { EntityDot, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader, ActionsMenu } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { dayMonth } from '../format.js';

const STATUS_TONE = { draft: 'warning', posted: 'success', rejected: 'neutral' };
const LEVEL_TONE = { error: 'danger', warning: 'warning', info: 'neutral' };
const period = (s) => (s.period_start ? `${dayMonth(s.period_start)} to ${dayMonth(s.period_end)} ${s.period_end.slice(0, 4)}` : `Received ${dayMonth(s.received_on)}`);
// Statements are checked to the penny, so always show pence.
const money = (n) => (n === null || n === undefined ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

/** Finance > Agent statements: upload and list. */
export function StatementsList() {
  const session = useSession();
  const list = useLoad(() => api.get('/api/statements'), 'statements');
  const cfg = useLoad(() => api.get('/api/statements/config'), 'statements-config');
  const agents = useAgencyChoices();
  const input = useRef(null);
  const [agent, setAgent] = useState('');
  const [parser, setParser] = useState('rules');
  const [statusFilter, setStatusFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!session.isOwner) return <Notice>Only an owner can see agent statements, because one statement can cover several entities.</Notice>;

  const upload = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      for (const f of files) form.append('file', f, f.name);
      const q = new URLSearchParams({ parser, ...(agent ? { agent_contact_id: agent } : {}) });
      const res = await api.post(`/api/statements?${q}`, form);
      const first = Array.isArray(res) ? res[0] : res;
      if (Array.isArray(res) && res.length > 1) list.reload();
      else navigate(`/statement/${first.statement.id}`);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const allRows = list.data || [];
  const rows = statusFilter ? allRows.filter((s) => s.status === statusFilter) : allRows;
  const drafts = allRows.filter((s) => s.status === 'draft');
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <Heading as="h2" info="PDF, Word, Excel or CSV. Lines are matched and checked, then wait for you to post.">Add a statement</Heading>
          </div>
          <label className="text-xs text-muted">
            Agent
            <Picker className="w-full mt-1 min-w-[160px]" value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="">Not set</option>
              {(agents.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Picker>
          </label>
          <label className="text-xs text-muted">
            Reader
            <Picker className="w-full mt-1" value={parser} onChange={(e) => setParser(e.target.value)}>
              <option value="rules">Built-in (free)</option>
              <option value="ai" disabled={!cfg.data?.aiAvailable}>AI{cfg.data?.aiModel ? ` (${cfg.data.aiModel})` : ' (not set up)'}</option>
            </Picker>
          </label>
          <input ref={input} type="file" accept=".pdf,.docx,.xlsx,.csv" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          <Button variant="primary" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : 'Upload document'}</Button>
        </div>
        {error && <div className="mt-3"><ErrorNotice error={error} /></div>}
      </Card>

      {list.loading ? <Loading /> : list.error ? <ErrorNotice error={list.error} onRetry={list.reload} /> : (
        <ListFrame>
          <ListBar first={false}
            filters={[{ key: 'status', label: 'Status', value: statusFilter, onChange: setStatusFilter, options: [{ value: '', label: 'All statuses' }, { value: 'draft', label: 'Draft' }, { value: 'posted', label: 'Posted' }, { value: 'rejected', label: 'Rejected' }] }]}
            onClear={() => setStatusFilter('')}
            facts={drafts.length ? `${drafts.length} waiting for review` : `${rows.length} statements`}
          />
          <ListTable name="statements" label="Statements" rows={rows} onRowClick={(s) => navigate(`/statement/${s.id}`)}
            phone={(s) => ({ title: period(s), sub: [s.agent_name, s.status].filter(Boolean).join(' · '), right: money(s.total) })}
            empty={<p className="px-3 py-6 text-center text-sm text-muted sm:px-5">No statements yet. Upload one above, or let them arrive from your letting agent’s emails: add the mailbox in <a className="underline" href="#/settings/email">Settings › Email</a>.</p>}
            columns={[
              { key: 'period', label: 'Period', render: (s) => <div><div className="font-medium">{period(s)}</div><div className="text-xs text-muted">{s.filename || 'Pasted text'}</div></div> },
              { key: 'agent_name', label: 'Agent', render: (s) => s.agent_name || '—' },
              { key: 'line_count', label: 'Lines', align: 'right' },
              { key: 'checks', label: 'Checks', render: (s) => <ProblemCount problems={s.status === 'draft' ? s.problems : []} /> },
              { key: 'total', label: 'Net', align: 'right', format: 'money', value: (s) => (s.total == null ? null : Number(s.total)), render: (s) => money(s.total) },
              { key: 'status', label: 'Status', render: (s) => <Tag tone={STATUS_TONE[s.status]}>{s.status}</Tag> },
            ]} />
        </ListFrame>
      )}
    </div>
  );
}

function ProblemCount({ problems = [] }) {
  const errors = problems.filter((p) => p.level === 'error').length;
  const warnings = problems.filter((p) => p.level === 'warning').length;
  if (!errors && !warnings) return <span className="text-muted">—</span>;
  return (
    <span className="flex gap-1">
      {errors > 0 && <Tag tone="danger">{errors} to fix</Tag>}
      {warnings > 0 && <Tag tone="warning">{warnings} to check</Tag>}
    </span>
  );
}

/** #/statement/:id: review lines, fix them, post. */
export default function StatementPage({ id }) {
  return (
    <RequireServer title="Agent statement">
      <Statement id={id} />
    </RequireServer>
  );
}

function Statement({ id }) {
  const session = useSession();
  const detail = useLoad(() => api.get(`/api/statements/${id}`), id);
  const props = useLoad(() => api.get('/api/properties', { sort: 'name' }), 'all-properties');
  const lists = useLoad(() => api.get('/api/config/lists'), 'lists');
  const cfg = useLoad(() => api.get('/api/statements/config'), 'statements-config');
  const projects = useLoad(() => api.get('/api/projects', { sort: 'name' }), 'all-projects');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  if (!session.isOwner) return <Notice>Only an owner can see agent statements.</Notice>;
  if (detail.loading && !detail.data) return <Loading />;
  if (detail.error) return <ErrorNotice error={detail.error} onRetry={detail.reload} />;

  const { statement: s, lines, total, split } = detail.data;
  const editable = s.status === 'draft';
  const problems = s.problems || [];
  const errors = problems.filter((p) => p.level === 'error');
  const lineProblems = (lineId) => problems.filter((p) => p.line_id === lineId);

  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fn();
      if (res?.statement) detail.setData(res);
      return res;
    } catch (e) {
      setError(e);
      return null;
    } finally {
      setBusy(false);
    }
  };
  const saveLine = (lineId, patch) => act(() => api.patch(`/api/statements/${id}/lines/${lineId}`, patch));
  const saveStatement = (patch) => act(() => api.patch(`/api/statements/${id}`, patch));
  const post = async (force = false) => {
    const res = await act(() => api.post(`/api/statements/${id}/post`, { force }));
    if (res) window.scrollTo(0, 0);
  };

  const propOptions = [{ value: '', label: 'Choose property…' }, ...(props.data || []).map((p) => ({ value: p.id, label: p.name }))];
  const categories = lists.data?.cost_categories || [];
  const owners = split.filter((x) => x.entity_id);
  const counted = lines.filter((l) => !l.skip).length;
  const apart = s.stated_payout == null ? null : Math.round((total - s.stated_payout) * 100) / 100;
  const agrees = apart === null ? 'Enter what the statement says was paid, to check it.'
    : apart === 0 ? 'This matches what the agent paid you.' : `That is ${money(Math.abs(apart))} ${apart > 0 ? 'more' : 'less'} than the agent says they paid you.`;
  const state = s.status === 'posted' ? { tone: 'success', title: `Posted to the ledger${s.posted_at ? ` on ${dayMonth(s.posted_at.slice(0, 10))}` : ''}`, body: agrees }
    : s.status === 'rejected' ? { title: 'Rejected, so not in the ledger', body: agrees }
      : errors.length ? { tone: 'danger', title: `${errors.length} thing${errors.length === 1 ? '' : 's'} to fix before posting`, body: agrees }
        : { tone: apart === null ? 'warning' : 'success', title: `Ready to post ${counted} line${counted === 1 ? '' : 's'} to the ledger`, body: agrees };

  return (
    <>
      <PageHeader eyebrow={<a href="#/finance/statements" className="hover:underline">Agent statements</a>} title={period(s)} switcher={false}
        subtitle={`${s.filename || 'Pasted text'} · read by the ${s.parser === 'ai' ? 'AI' : 'built-in'} reader · received ${dayMonth(s.received_on)}`}
        actions={(
          <>
            <Tag tone={STATUS_TONE[s.status]}>{s.status}</Tag>
            {s.attachment_id && <Button onClick={() => openFile(`/api/statements/${id}/file`).catch(setError)}>Open PDF</Button>}
          </>
        )} />

      <div className="space-y-3 sm:space-y-4">
        {error && <ErrorNotice error={{ message: error.message, details: Array.isArray(error.details) ? null : error.details }} />}

        <Answer label="Lines add up to" figure={money(total)} {...state}
          info={owners.length > 1 ? "The agent paid one lump sum for several owners. Each owner's books get their share." : null}
          picture={(
            <label className="block">
              <span className="text-xs font-medium text-ink/70">Statement says paid to you</span>
              <Input size="title" className="w-full mt-1 tabular-nums" type="number" step="0.01" disabled={!editable}
                defaultValue={s.stated_payout ?? ''} key={`payout-${s.stated_payout}`}
                onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== s.stated_payout) saveStatement({ stated_payout: v }); }} />
              {editable && <span className="mt-1 block text-xs text-ink/70">Change this if the reader got it wrong.</span>}
            </label>
          )}
          actions={s.status === 'rejected' ? (
            <>
              <Button onClick={() => saveStatement({ status: 'draft' })}>Back to draft</Button>
              <Button variant="danger" onClick={async () => {
                if (!(await confirmDialog({
                  title: 'Delete this statement?',
                  message: 'Its PDF goes too.',
                  confirmLabel: 'Delete',
                  cancelLabel: 'Cancel',
                  danger: true,
                }))) return;
                await act(() => api.del(`/api/statements/${id}`));
                navigate('/finance/statements');
              }}>Delete</Button>
            </>
          ) : editable && (
            <>
              <Button variant="danger" disabled={busy} onClick={() => saveStatement({ status: 'rejected' })}>Reject</Button>
              {errors.length > 0 && errors.every((p) => p.code === 'total_mismatch') && (
                <Button disabled={busy} onClick={async () => {
                  if (!(await confirmDialog({
                    title: 'Post it anyway?',
                    message: 'The lines don’t add up to the amount paid.',
                    confirmLabel: 'Post anyway',
                    cancelLabel: 'Cancel',
                    danger: true,
                  }))) return;
                  post(true);
                }}>Post anyway</Button>
              )}
              <Button variant="primary" disabled={busy || errors.length > 0} onClick={() => post(false)}>Post to ledger</Button>
            </>
          )}
          figures={split.length > 1 && split.map((x) => <Stat key={x.entity_id || 'none'} label={x.name} value={money(x.amount)} hint="Their share" />)} />

        {problems.length > 0 && (
          <Card title="Checks" subtitle={editable ? 'Red items stop posting. Amber items need a look.' : 'As they stood when posted.'}>
            <ul className="space-y-2">
              {problems.map((p, i) => (
                <li key={i} className="flex items-start gap-2 text-sm">
                  <Tag tone={LEVEL_TONE[p.level]}>{p.level === 'error' ? 'Fix' : p.level === 'warning' ? 'Check' : 'Note'}</Tag>
                  <span>{p.message}</span>
                </li>
              ))}
            </ul>
          </Card>
        )}

        <Card padded={false}>
          <TableHeader title="Lines"
            actions={editable && (
              <>
                <Button disabled={busy} onClick={() => act(() => api.post(`/api/statements/${id}/lines`, { amount: 0, description: 'New line' }))}>Add line</Button>
                <ActionsMenu items={[
                  { label: 'Read again', disabled: busy, onClick: async () => {
                  if (!(await confirmDialog({
                    title: 'Read the PDF again?',
                    message: 'Your changes to the lines will be lost.',
                    confirmLabel: 'Read again',
                    cancelLabel: 'Cancel',
                    danger: true,
                  }))) return;
                  act(() => api.post(`/api/statements/${id}/reparse`, { parser: 'rules' }));
                  } },
                  cfg.data?.aiAvailable && { label: 'Read with AI', icon: 'ai', disabled: busy, onClick: async () => {
                    if (!(await confirmDialog({
                      title: 'Read it again with AI?',
                      message: 'The statement’s text is sent to the AI service you chose.',
                      confirmLabel: 'Read with AI',
                      cancelLabel: 'Cancel',
                      danger: false,
                    }))) return;
                    act(() => api.post(`/api/statements/${id}/reparse`, { parser: 'ai' }));
                  } },
                ].filter(Boolean)} />
              </>
            )} />
          <div className="overflow-x-auto">
            <DataTable>
              <thead>
                <tr>
                  <th>Property</th>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Category</th>
                  <th className="text-right">Amount</th>
                  <th>Include</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <LineRow number={i + 1} key={`${l.id}-${l.property_id}-${l.category}-${l.amount}-${l.skip}-${l.project_id}`} line={l} editable={editable && !busy} problems={lineProblems(l.id)}
                    propOptions={propOptions} categories={categories} projects={projects.data || []} onSave={(patch) => saveLine(l.id, patch)}
                    onDelete={() => act(() => api.del(`/api/statements/${id}/lines/${l.id}`))} />
                ))}
              </tbody>
            </DataTable>
            {!lines.length && <p className="px-3 sm:px-4 py-5 text-sm text-muted">No lines were read. Add them by hand, or try the AI reader.</p>}
          </div>
        </Card>
      </div>
    </>
  );
}

function LineRow({ line, number, editable, problems, propOptions, categories, projects, onSave, onDelete }) {
  const [draft, setDraft] = useState(line);
  const of = `, line ${number}`;
  useEffect(() => setDraft(line), [line]);
  const commit = (key, value) => {
    if (value === line[key] || (value === '' && line[key] === null)) return;
    onSave({ [key]: value === '' ? null : value });
  };
  const bad = problems.some((p) => p.level === 'error');
  const warn = problems.some((p) => p.level === 'warning');
  const cats = categories.includes(line.category) ? categories : [line.category, ...categories];
  return (
    <tr className={cx(line.skip && 'opacity-50', bad && 'bg-rose-50/60', warn && !bad && 'bg-amber-50/60')}>
      <td className="align-top">
        <Picker aria-label={`Property${of}`} className="w-full" disabled={!editable} value={draft.property_id || ''} onChange={(e) => commit('property_id', e.target.value)}>
          {propOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Picker>
        {!line.property_id && line.property_hint && <div className="mt-1 text-xs text-muted">Statement: {line.property_hint}</div>}
      </td>
      <td className="align-top">
        <Input aria-label={`Date${of}`} type="date" className="w-full" disabled={!editable} value={draft.date || ''}
          onChange={(e) => setDraft({ ...draft, date: e.target.value })} onBlur={(e) => commit('date', e.target.value)} />
      </td>
      <td className="min-w-[220px] align-top">
        <Input aria-label={`Description${of}`} className="w-full" disabled={!editable} value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })} onBlur={(e) => commit('description', e.target.value)} />
        {projects.length > 0 && (line.project_id || ['Repairs', 'Refurbishment'].includes(line.category)) && (
          <Picker aria-label={`Project${of}`} className="w-full mt-1" disabled={!editable} value={line.project_id || ''} onChange={(e) => commit('project_id', e.target.value)}>
            <option value="">No project</option>
            {projects.filter((pr) => !pr.property_id || pr.property_id === line.property_id).map((pr) => <option key={pr.id} value={pr.id}>Project: {pr.name}</option>)}
          </Picker>
        )}
      </td>
      <td className="align-top">
        <Picker aria-label={`Category${of}`} className="w-full" disabled={!editable} value={draft.category} onChange={(e) => commit('category', e.target.value)}>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </Picker>
      </td>
      <td className="w-32 align-top">
        <Input aria-label={`Amount${of}`} type="number" step="0.01" className={cx('w-full', 'text-right tabular-nums', Number(draft.amount) < 0 ? 'text-rose-700' : 'text-emerald-700')} disabled={!editable}
          value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
          onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== line.amount) onSave({ amount: v }); }} />
      </td>
      <td className="text-center align-top">
        <input type="checkbox" aria-label={`Include line ${number}`} className="mt-2 h-4 w-4 accent-brand" disabled={!editable} checked={!line.skip} onChange={(e) => onSave({ skip: !e.target.checked })} />
      </td>
      <td className="align-top">
        {editable && <IconButton icon="bin" className="mt-1" onClick={onDelete} label={`Delete line ${number}`} />}
      </td>
    </tr>
  );
}
