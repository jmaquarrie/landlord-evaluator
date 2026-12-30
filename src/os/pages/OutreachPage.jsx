// Vendor outreach: letters to owners of houses you'd like to buy. The app fills in and prints
// the letters; you post them and mark them as sent. Replies become deals with a vendor contact.
import { useState } from 'react';
import { Button, Card, Notice, Tag, TextArea, Chip, BackLink, DataTable, Picker, EmptyState, Heading } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { promptDialog } from '../ConfirmDialog.jsx';
import { dayMonth } from '../format.js';
import RecordOwner from '../components/RecordOwner.jsx';

export const TARGET_STATUSES = [
  { value: 'to_send', label: 'To send', tone: 'neutral' },
  { value: 'sent', label: 'Sent', tone: 'accent' },
  { value: 'replied', label: 'Replied', tone: 'warning' },
  { value: 'interested', label: 'Interested', tone: 'success' },
  { value: 'not_interested', label: 'Not interested', tone: 'neutral' },
  { value: 'deal', label: 'Deal', tone: 'success' },
  { value: 'returned', label: 'Returned to sender', tone: 'danger' },
  { value: 'do_not_contact', label: 'Do not contact', tone: 'danger' },
];

export default function OutreachPage({ id }) {
  return (
    <RequireServer title="Outreach">
      {id ? <Campaign id={id} /> : <Campaigns />}
    </RequireServer>
  );
}

function Campaigns() {
  const list = useLoad(() => api.get('/api/outreach/summary'), 'outreach');
  const [q, setQ] = useState('');
  const [error, setError] = useState(null);
  const create = async () => {
    const name = await promptDialog({ title: 'New campaign', label: 'Name', placeholder: 'e.g. Terraces near the station', confirmLabel: 'Start' });
    if (!name?.trim()) return;
    setError(null);
    try {
      const { letter } = await api.get('/api/outreach/default-letter');
      const c = await api.post('/api/outreach-campaigns', { name: name.trim(), letter });
      navigate(`/outreach/${c.id}`);
    } catch (e) {
      setError(e);
    }
  };
  const rows = (list.data || []).filter((c) => !q.trim() || c.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <PageHeader title="Outreach" main={{ label: 'New campaign', onClick: create }} />
      <ListFrame>
        <ListBar
          search={{ label: 'Search campaigns', placeholder: 'Search campaigns', value: q, onChange: setQ }}
          onClear={q ? () => setQ('') : undefined}
          facts={`${rows.length} ${rows.length === 1 ? 'campaign' : 'campaigns'}`}
        />
        {error || list.error ? <div className="border-b border-line px-3 py-2 sm:px-5"><ErrorNotice error={error || list.error} /></div> : null}
        {list.loading ? <div className="p-4"><Loading /></div> : (
          <ListTable
            name="outreach"
            label="Outreach campaigns"
            rows={rows}
            onRowClick={(c) => navigate(`/outreach/${c.id}`)}
            quickAdd={{ label: 'New campaign', onClick: create }}
            empty={<div className="px-3 py-6 sm:px-5"><EmptyState title="No campaigns yet" body="Write to the owners of houses you would like to buy." action={<Button onClick={create}>New campaign</Button>} /></div>}
            phone={(c) => ({
              title: c.name,
              sub: `${c.total} addresses · ${c.sent} written to · ${c.replies} replies`,
              right: c.due > 0 ? `${c.due} due` : c.replyRate != null ? `${c.replyRate}%` : undefined,
            })}
            columns={[
              { key: 'name', label: 'Campaign', render: (c) => <span className="font-medium text-ink">{c.name}</span> },
              { key: 'total', label: 'Addresses', align: 'right', format: 'number', value: (c) => c.total },
              { key: 'sent', label: 'Written to', align: 'right', format: 'number', value: (c) => c.sent },
              { key: 'replies', label: 'Replies', align: 'right', format: 'number', value: (c) => c.replies },
              { key: 'replyRate', label: 'Reply rate', align: 'right', render: (c) => (c.replyRate != null ? `${c.replyRate}%` : '—') },
              {
                key: 'status',
                label: 'Status',
                render: (c) => (
                  <span className="flex flex-wrap gap-1.5">
                    {c.due > 0 && <Tag tone="warning">{c.due} letters due</Tag>}
                    {c.deals > 0 && <Tag tone="success">{c.deals} deal{c.deals === 1 ? '' : 's'}</Tag>}
                    {!c.due && !c.deals && <span className="text-muted">—</span>}
                  </span>
                ),
              },
            ]}
          />
        )}
      </ListFrame>
    </>
  );
}

function Campaign({ id }) {
  const c = useLoad(() => api.get(`/api/outreach-campaigns/${id}`), id);
  const targets = useLoad(() => api.get('/api/outreach-targets', { campaign_id: id, sort: 'address', limit: 2000 }), `t-${id}`);
  const summary = useLoad(() => api.get('/api/outreach/summary'), `s-${id}`);
  const { deals, mergeDeals } = useStore();
  const [letter, setLetter] = useState(null);
  const [paste, setPaste] = useState('');
  const [pick, setPick] = useState([]);
  const [filter, setFilter] = useState('all');
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const run = async (fn) => {
    setError(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setError(e);
    }
  };
  if (c.loading) return <Loading />;
  if (c.error) return <ErrorNotice error={c.error} />;
  const camp = c.data;
  const s = summary.data?.find((x) => x.id === id);
  const rows = (targets.data || []).filter((t) => filter === 'all' || t.status === filter);
  const inCampaign = new Set((targets.data || []).map((t) => t.deal_id).filter(Boolean));
  const candidates = deals.filter((d) => !inCampaign.has(d.id) && d.address && (d.stage === 'Dropped' || (d.signals || []).some((x) => ['long-listed', 'price-cut', 'stale'].includes(x))));
  const reloadAll = () => { targets.reload(); summary.reload(); };

  const add = (body) => run(async () => {
    const r = await api.post(`/api/outreach/${id}/targets`, body);
    setMsg(`Added ${r.added}.${r.duplicate ? ` ${r.duplicate} already on the list.` : ''}${r.doNotContact ? ` ${r.doNotContact} skipped: marked do not contact.` : ''}`);
    setPaste('');
    setPick([]);
    reloadAll();
  });
  const setStatus = (t, status) => run(async () => {
    const upd = await api.patch(`/api/outreach-targets/${t.id}`, { status });
    targets.setData((l) => l.map((x) => (x.id === t.id ? upd : x)));
    summary.reload();
  });
  const toDeal = (t) => run(async () => {
    const r = await api.post(`/api/outreach/targets/${t.id}/deal`);
    const state = await api.get('/api/state');
    mergeDeals?.(state.deals || []);
    setMsg('Deal made. It is in Deals as a Lead, with the owner as a Vendor contact.');
    reloadAll();
    return r;
  });

  return (
    <>
      <PageHeader title={camp.name} subtitle={s ? `${s.total} addresses · ${s.sent} written to · ${s.replies} replies${s.replyRate != null ? ` (${s.replyRate}%)` : ''}` : ''} switcher={false} actions={<RecordOwner path="outreach-campaigns" id={id} owner={camp.owner_user_id} onSaved={c.reload} />}
        main={{ label: `Print ${s?.due || 0} letter${s?.due === 1 ? '' : 's'}`, disabled: !s?.due, onClick: () => navigate(`/outreach-letters/${id}`) }} />
      <div className="lg:-mx-5 lg:-my-4 lg:grid lg:min-h-[calc(100dvh-49px)] lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0">
          <div className="space-y-2 border-b border-line px-3 py-2.5 sm:px-5">
            <BackLink href="#/outreach">Outreach</BackLink>
            <ErrorNotice error={error || targets.error} />
            {msg && <Notice tone="success">{msg}</Notice>}
            <div className="no-scrollbar flex flex-nowrap gap-1.5 overflow-x-auto">
              {[{ value: 'all', label: 'All' }, ...TARGET_STATUSES].map((o) => {
                const n = o.value === 'all' ? targets.data?.length : targets.data?.filter((t) => t.status === o.value).length;
                if (o.value !== 'all' && !n) return null;
                return (
                  <Chip active={filter === o.value} key={o.value} onClick={() => setFilter(o.value)}>
                    {o.label} {n || 0}
                  </Chip>
                );
              })}
            </div>
          </div>
          <div className="overflow-x-auto border-b border-line">
            <DataTable grid>
              <thead><tr><th>Address</th><th>Owner</th><th>Letters</th><th>Next</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id}>
                    <td>{t.address}<div className="text-xs text-muted">{t.postcode}</div></td>
                    <td>{t.owner_name || <span className="text-muted">—</span>}</td>
                    <td className="tabular-nums">{t.sends}{t.sent_on ? <span className="text-xs text-muted"> · {dayMonth(t.sent_on)}</span> : ''}</td>
                    <td className="text-xs">{t.follow_up_on ? dayMonth(t.follow_up_on) : '—'}</td>
                    <td>
                      <Picker aria-label={`Status of ${t.address}`} value={t.status} onChange={(e) => setStatus(t, e.target.value)} >
                        {TARGET_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </Picker>
                    </td>
                    <td className="text-right">
                      {t.deal_id && t.status === 'deal' ? <a className="text-xs text-ink underline decoration-edge underline-offset-2" href={`#/deal/${t.deal_id}`}>Deal</a>
                        : ['replied', 'interested'].includes(t.status) && <Button onClick={() => toDeal(t)}>Add to deals</Button>}
                    </td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={6} className="px-3 sm:px-5 py-8 text-center text-muted">No addresses yet. Paste some on the right.</td></tr>}
              </tbody>
            </DataTable>
          </div>
        </div>
        <aside className="divide-y divide-line max-lg:mt-4 max-lg:border-t max-lg:border-line lg:border-l lg:border-line">
          <div className="px-3 py-3 sm:px-4">
            <Card fold title="Add addresses">
              <div className="space-y-2.5">
                <TextArea label="One per line, with the postcode. Add the owner's name after a ; if you know it." rows={5} value={paste} onChange={setPaste}
                  placeholder={'12 Sample Street, Town AB1 2CD; Mr Example\n14 Sample Street, Town AB1 2CD'} />
                <Button disabled={!paste.trim()} onClick={() => add({ text: paste })}>Add</Button>
              </div>
            </Card>
          </div>
          {candidates.length > 0 && (
            <div className="px-3 py-3 sm:px-4">
              <Card fold title="From deals" subtitle={`Dropped, long listed or reduced (${candidates.length})`}>
                <div className="space-y-2">
                  <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                    {candidates.map((d) => (
                      <li key={d.id}><label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" checked={pick.includes(d.id)} onChange={() => setPick((p) => (p.includes(d.id) ? p.filter((x) => x !== d.id) : [...p, d.id]))} />{d.address}<span className="text-xs text-muted">{d.stage}</span></label></li>
                    ))}
                  </ul>
                  <Button disabled={!pick.length} onClick={() => add({ dealIds: pick })}>Add {pick.length || ''} from deals</Button>
                </div>
              </Card>
            </div>
          )}
          <div className="px-3 py-3 sm:px-4">
            <Card fold title="Letter wording" subtitle="Template">
              <div className="space-y-2.5">
                <p className="text-xs leading-snug text-muted">Fields: {'{owner} {address} {postcode} {date} {sender_name} {sender_phone} {sender_email} {sender_address}'}</p>
                <TextArea label="Letter" rows={14} value={letter ?? camp.letter} onChange={setLetter} />
                {letter != null && letter !== camp.letter && (
                  <Button variant="primary" onClick={() => run(async () => { const upd = await api.patch(`/api/outreach-campaigns/${id}`, { letter }); c.setData(upd); setLetter(null); setMsg('Letter saved.'); })}>Save letter</Button>
                )}
              </div>
            </Card>
          </div>
        </aside>
      </div>
    </>
  );
}

/** Printable letters, one per page, then "mark as posted". */
export function OutreachLetters({ id }) {
  const due = useLoad(() => api.get(`/api/outreach/${id}/letters`), `letters-${id}`);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  if (due.loading) return <div className="p-8"><Loading /></div>;
  if (due.error) return <div className="p-8"><ErrorNotice error={due.error} /></div>;
  const x = due.data;
  const markSent = async () => {
    setError(null);
    try {
      const r = await api.post(`/api/outreach/${id}/sent`, { targetIds: x.letters.map((l) => l.target.id) });
      setDone(r.marked);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <div className="min-h-screen bg-paper print:bg-surface">
      <div className="mx-auto max-w-[800px] space-y-3 p-6 no-print">
        <BackLink href={`#/outreach/${id}`}>{x.campaign.name}</BackLink>
        <h1 className="font-display text-2xl font-bold">{x.letters.length} letter{x.letters.length === 1 ? '' : 's'} to print</h1>
        {x.senderMissing.length > 0 && <Notice tone="warning">Add your name and phone number in Settings › Deals › Outreach so owners can reach you.</Notice>}
        <ErrorNotice error={error} />
        {done != null ? <Notice tone="success">{done} marked as posted. The next letters come due in Settings › Deals › Outreach days.</Notice> : (
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => window.print()}>Print</Button>
            <Button disabled={!x.letters.length} onClick={markSent}>I have posted these {x.letters.length}</Button>
          </div>
        )}
      </div>
      {x.letters.map((l) => (
        <article key={l.target.id} className="mx-auto mb-4 min-h-[1000px] max-w-[800px] whitespace-pre-wrap bg-surface p-16 font-serif text-base leading-relaxed shadow-sm ring-1 ring-line print:mb-0 print:min-h-0 print:shadow-none print:ring-0" style={{ breakAfter: 'page' }}>
          {l.text}
        </article>
      ))}
    </div>
  );
}
