// Letting agent statements: upload the monthly PDF, review what was read, post it to the ledger.
// Server side: server/src/routes/statements.js. The n8n recipe in docs/AUTOMATIONS.md sends them in by email.
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Notice, Tag, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { api, openFile, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';
import { EntityDot, ErrorNotice, Loading, PageHeader, RequireServer, Table, TableHeader } from '../components.jsx';
import { dayMonth } from '../format.js';
import { Stat } from './PropertyPage.jsx';

const STATUS_TONE = { draft: 'warning', posted: 'success', rejected: 'neutral' };
const LEVEL_TONE = { error: 'danger', warning: 'warning', info: 'neutral' };
const period = (s) => (s.period_start ? `${dayMonth(s.period_start)} to ${dayMonth(s.period_end)} ${s.period_end.slice(0, 4)}` : `Received ${dayMonth(s.received_on)}`);
// Statements are checked to the penny, so always show pence.
const money = (n) => (n === null || n === undefined ? '—' : `${n < 0 ? '−' : ''}£${Math.abs(Number(n)).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const inputCls = 'w-full rounded-md border border-line bg-white px-2 py-1 text-sm focus:border-teal focus:outline-none disabled:bg-paper';

/** Finance > Agent statements: upload and list. */
export function StatementsList() {
  const session = useSession();
  const list = useLoad(() => api.get('/api/statements'), 'statements');
  const cfg = useLoad(() => api.get('/api/statements/config'), 'statements-config');
  const agents = useLoad(() => api.get('/api/contacts', { kind: 'Letting agent', sort: 'name' }), 'agents');
  const input = useRef(null);
  const [agent, setAgent] = useState('');
  const [parser, setParser] = useState('rules');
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

  const rows = list.data || [];
  const drafts = rows.filter((s) => s.status === 'draft');
  return (
    <div className="space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold text-ink">Add a statement</h2>
            <p className="mt-0.5 text-sm text-muted">
              Drop in the agent's PDF. Lines are matched and checked, then wait for you to post.
            </p>
          </div>
          <label className="text-xs text-muted">
            Agent
            <select className={cx(inputCls, 'mt-1 min-w-[160px]')} value={agent} onChange={(e) => setAgent(e.target.value)}>
              <option value="">Not set</option>
              {(agents.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="text-xs text-muted">
            Reader
            <select className={cx(inputCls, 'mt-1')} value={parser} onChange={(e) => setParser(e.target.value)}>
              <option value="rules">Built-in (free)</option>
              <option value="ai" disabled={!cfg.data?.aiAvailable}>AI{cfg.data?.aiModel ? ` (${cfg.data.aiModel})` : ' (not set up)'}</option>
            </select>
          </label>
          <input ref={input} type="file" accept="application/pdf" multiple className="hidden" onChange={(e) => upload(e.target.files)} />
          <Button variant="accent" disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Reading…' : 'Upload PDF'}</Button>
        </div>
        {error && <div className="mt-3"><ErrorNotice error={error} /></div>}
      </Card>

      {list.loading ? <Loading /> : list.error ? <ErrorNotice error={list.error} onRetry={list.reload} /> : (
        <Card padded={false}>
          <TableHeader title="Statements" subtitle={drafts.length ? `${drafts.length} waiting for review` : 'All reviewed'} />
          <Table rows={rows} onRowClick={(s) => navigate(`/statement/${s.id}`)}
            empty={<p className="px-3 sm:px-4 pb-5 text-sm text-muted">No statements yet. Upload one above, or forward agent emails with the n8n recipe in docs/AUTOMATIONS.md.</p>}
            columns={[
              { key: 'period', label: 'Period', render: (s) => <div><div className="font-medium">{period(s)}</div><div className="text-xs text-muted">{s.filename || 'Pasted text'}</div></div> },
              { key: 'agent_name', label: 'Agent', render: (s) => s.agent_name || '—' },
              { key: 'line_count', label: 'Lines', align: 'right' },
              { key: 'checks', label: 'Checks', render: (s) => <ProblemCount problems={s.status === 'draft' ? s.problems : []} /> },
              { key: 'total', label: 'Net', align: 'right', render: (s) => money(s.total) },
              { key: 'status', label: 'Status', render: (s) => <Tag tone={STATUS_TONE[s.status]}>{s.status}</Tag> },
            ]} />
        </Card>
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

  return (
    <>
      <PageHeader eyebrow={<a href="#/finance/statements" className="hover:underline">Agent statements</a>} title={period(s)} switcher={false}
        subtitle={`${s.filename || 'Pasted text'} · read by the ${s.parser === 'ai' ? 'AI' : 'built-in'} reader · received ${dayMonth(s.received_on)}`}
        actions={(
          <>
            <Tag tone={STATUS_TONE[s.status]}>{s.status}</Tag>
            {s.attachment_id && <Button size="sm" onClick={() => openFile(`/api/statements/${id}/file`).catch(setError)}>Open PDF</Button>}
          </>
        )} />

      <div className="space-y-3 sm:space-y-4">
        {error && <ErrorNotice error={{ message: error.message, details: Array.isArray(error.details) ? null : error.details }} />}
        {s.status === 'posted' && <Notice tone="success">Posted to the ledger {s.posted_at ? `on ${dayMonth(s.posted_at.slice(0, 10))}` : ''}.</Notice>}

        <div className="grid gap-4 sm:grid-cols-3">
          <Stat dark label="Lines add up to" value={money(total)} hint={`${lines.filter((l) => !l.skip).length} lines`} />
          <Card>
            <div className="text-xs font-medium text-muted">Statement says paid to you</div>
            <input className={cx(inputCls, 'mt-1 text-lg font-semibold tabular-nums')} type="number" step="0.01" disabled={!editable}
              defaultValue={s.stated_payout ?? ''} key={`payout-${s.stated_payout}`}
              onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== s.stated_payout) saveStatement({ stated_payout: v }); }} />
            <div className="mt-1 text-xs text-muted">Fix this if the reader got it wrong.</div>
          </Card>
          <Card>
            <div className="text-xs font-medium text-muted">Split by owner</div>
            <ul className="mt-2 space-y-1 text-sm">
              {split.map((x) => (
                <li key={x.entity_id || 'none'} className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">{x.entity_id ? <EntityDot entity={{ color: x.color }} /> : null}{x.name}</span>
                  <span className="tabular-nums font-medium">{money(x.amount)}</span>
                </li>
              ))}
            </ul>
            {split.filter((x) => x.entity_id).length > 1 && <div className="mt-2 text-xs text-muted">The agent paid one lump sum for several owners. Each owner's books get their share.</div>}
          </Card>
        </div>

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
          <TableHeader title="Lines" subtitle="Saves as you go"
            actions={editable && (
              <>
                <Button size="sm" disabled={busy} onClick={() => act(() => api.post(`/api/statements/${id}/lines`, { amount: 0, description: 'New line' }))}>Add line</Button>
                <Button size="sm" disabled={busy} onClick={async () => {
                  if (!(await confirmDialog({
                    title: 'Read PDF again',
                    message: 'Read the PDF again? Your edits to lines will be lost.',
                    confirmLabel: 'Read again',
                    cancelLabel: 'Cancel',
                    danger: true,
                  }))) return;
                  act(() => api.post(`/api/statements/${id}/reparse`, { parser: 'rules' }));
                }}>Read again</Button>
                {cfg.data?.aiAvailable && (
                  <Button size="sm" disabled={busy} onClick={async () => {
                    if (!(await confirmDialog({
                      title: 'Read again with AI',
                      message: 'Read again with the AI reader? The statement text is sent to the AI service set on the server.',
                      confirmLabel: 'Read with AI',
                      cancelLabel: 'Cancel',
                      danger: false,
                    }))) return;
                    act(() => api.post(`/api/statements/${id}/reparse`, { parser: 'ai' }));
                  }}>Read with AI</Button>
                )}
              </>
            )} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line bg-paper/60 text-left text-xs font-medium text-muted">
                  <th className="px-3 py-2.5 font-medium">Property</th>
                  <th className="px-3 py-2.5 font-medium">Date</th>
                  <th className="px-3 py-2.5 font-medium">Description</th>
                  <th className="px-3 py-2.5 font-medium">Category</th>
                  <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-3 py-2.5 font-medium">Include</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <LineRow key={`${l.id}-${l.property_id}-${l.category}-${l.amount}-${l.skip}-${l.project_id}`} line={l} editable={editable && !busy} problems={lineProblems(l.id)}
                    propOptions={propOptions} categories={categories} projects={projects.data || []} onSave={(patch) => saveLine(l.id, patch)}
                    onDelete={() => act(() => api.del(`/api/statements/${id}/lines/${l.id}`))} />
                ))}
              </tbody>
            </table>
            {!lines.length && <p className="px-3 sm:px-4 py-5 text-sm text-muted">No lines were read. Add them by hand, or try the AI reader.</p>}
          </div>
        </Card>

        {editable && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-white px-3 sm:px-4 py-3 text-ink shadow-card">
            <span className="text-sm font-medium text-ink">
              {errors.length ? `${errors.length} thing${errors.length === 1 ? '' : 's'} to fix before posting.` : `Ready to post ${lines.filter((l) => !l.skip).length} lines to the ledger.`}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button size="sm" variant="danger" disabled={busy} onClick={() => saveStatement({ status: 'rejected' })}>Reject</Button>
              {errors.length > 0 && errors.every((p) => p.code === 'total_mismatch') && (
                <Button size="sm" variant="secondary" disabled={busy} onClick={async () => {
                  if (!(await confirmDialog({
                    title: 'Post statement anyway',
                    message: 'Post even though the lines do not add up to the amount paid?',
                    confirmLabel: 'Post anyway',
                    cancelLabel: 'Cancel',
                    danger: true,
                  }))) return;
                  post(true);
                }}>Post anyway</Button>
              )}
              <Button size="sm" variant="primary" disabled={busy || errors.length > 0} onClick={() => post(false)}>Post to ledger</Button>
            </span>
          </div>
        )}
        {s.status === 'rejected' && (
          <div className="flex gap-2">
            <Button size="sm" onClick={() => saveStatement({ status: 'draft' })}>Back to draft</Button>
            <Button size="sm" variant="danger" onClick={async () => {
              if (!(await confirmDialog({
                title: 'Delete statement',
                message: 'Delete this statement and its PDF?',
                confirmLabel: 'Delete',
                cancelLabel: 'Cancel',
                danger: true,
              }))) return;
              await act(() => api.del(`/api/statements/${id}`));
              navigate('/finance/statements');
            }}>Delete</Button>
          </div>
        )}
      </div>
    </>
  );
}

function LineRow({ line, editable, problems, propOptions, categories, projects, onSave, onDelete }) {
  const [draft, setDraft] = useState(line);
  useEffect(() => setDraft(line), [line]);
  const commit = (key, value) => {
    if (value === line[key] || (value === '' && line[key] === null)) return;
    onSave({ [key]: value === '' ? null : value });
  };
  const bad = problems.some((p) => p.level === 'error');
  const warn = problems.some((p) => p.level === 'warning');
  const cats = categories.includes(line.category) ? categories : [line.category, ...categories];
  return (
    <tr className={cx('border-b border-line last:border-b-0', line.skip && 'opacity-50', bad && 'bg-rose-50/60', warn && !bad && 'bg-amber-50/60')}>
      <td className="px-3 py-2 align-top">
        <select className={inputCls} disabled={!editable} value={draft.property_id || ''} onChange={(e) => commit('property_id', e.target.value)}>
          {propOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {!line.property_id && line.property_hint && <div className="mt-1 text-xs text-muted">Statement: {line.property_hint}</div>}
      </td>
      <td className="px-3 py-2 align-top">
        <input type="date" className={inputCls} disabled={!editable} value={draft.date || ''}
          onChange={(e) => setDraft({ ...draft, date: e.target.value })} onBlur={(e) => commit('date', e.target.value)} />
      </td>
      <td className="min-w-[220px] px-3 py-2 align-top">
        <input className={inputCls} disabled={!editable} value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })} onBlur={(e) => commit('description', e.target.value)} />
        {projects.length > 0 && (line.project_id || ['Repairs', 'Refurbishment'].includes(line.category)) && (
          <select aria-label="Project" className={cx(inputCls, 'mt-1 text-xs')} disabled={!editable} value={line.project_id || ''} onChange={(e) => commit('project_id', e.target.value)}>
            <option value="">No project</option>
            {projects.filter((pr) => !pr.property_id || pr.property_id === line.property_id).map((pr) => <option key={pr.id} value={pr.id}>Project: {pr.name}</option>)}
          </select>
        )}
      </td>
      <td className="px-3 py-2 align-top">
        <select className={inputCls} disabled={!editable} value={draft.category} onChange={(e) => commit('category', e.target.value)}>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </td>
      <td className="w-32 px-3 py-2 align-top">
        <input type="number" step="0.01" className={cx(inputCls, 'text-right tabular-nums', Number(draft.amount) < 0 ? 'text-rose-700' : 'text-teal')} disabled={!editable}
          value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })}
          onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v !== line.amount) onSave({ amount: v }); }} />
      </td>
      <td className="px-3 py-2 text-center align-top">
        <input type="checkbox" aria-label="Include this line" className="mt-2 h-4 w-4 accent-teal" disabled={!editable} checked={!line.skip} onChange={(e) => onSave({ skip: !e.target.checked })} />
      </td>
      <td className="px-3 py-2 align-top">
        {editable && <button type="button" className="mt-1 text-xs text-muted hover:text-rose-700" onClick={onDelete} aria-label="Delete line">Delete</button>}
      </td>
    </tr>
  );
}
