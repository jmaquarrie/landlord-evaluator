// Vendor outreach: letters to owners of houses you'd like to buy. The app fills in and prints
// the letters; you post them and mark them as sent. Replies become deals with a vendor contact.
import { useState } from 'react';
import { Button, Card, Notice, Tag, TextArea, TextInput, cx } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { dayMonth } from '../format.js';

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
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const create = async () => {
    setError(null);
    try {
      const { letter } = await api.get('/api/outreach/default-letter');
      const c = await api.post('/api/outreach-campaigns', { name: name.trim(), letter });
      navigate(`/outreach/${c.id}`);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <>
      <PageHeader title="Outreach" subtitle="Letters to owners of houses you would like to buy. Print them here, post them, and log the replies." switcher={false} />
      <ErrorNotice error={error || list.error} />
      <Card title="New campaign">
        <div className="flex flex-wrap items-end gap-3">
          <TextInput className="min-w-[260px] flex-1" label="Name" placeholder="e.g. Terraces near the station" value={name} onChange={setName} />
          <Button variant="primary" disabled={!name.trim()} onClick={create}>Start</Button>
        </div>
      </Card>
      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {list.loading ? <Loading /> : (list.data || []).map((c) => (
          <a key={c.id} href={`#/outreach/${c.id}`} className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-line hover:ring-ink/30">
            <div className="font-semibold">{c.name}</div>
            <div className="mt-1 text-sm text-muted">{c.total} addresses · {c.sent} written to · {c.replies} replies{c.replyRate != null ? ` (${c.replyRate}%)` : ''}</div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {c.due > 0 && <Tag tone="warning">{c.due} letters due</Tag>}
              {c.deals > 0 && <Tag tone="success">{c.deals} deal{c.deals === 1 ? '' : 's'}</Tag>}
            </div>
          </a>
        ))}
      </div>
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
      <a href="#/outreach" className="text-sm text-muted hover:text-ink">← Outreach</a>
      <PageHeader title={camp.name} subtitle={s ? `${s.total} addresses · ${s.sent} written to · ${s.replies} replies${s.replyRate != null ? ` (${s.replyRate}%)` : ''}` : ''} switcher={false}
        actions={<Button variant="primary" disabled={!s?.due} onClick={() => navigate(`/outreach-letters/${id}`)}>Print {s?.due || 0} letter{s?.due === 1 ? '' : 's'}</Button>} />
      <ErrorNotice error={error || targets.error} />
      {msg && <div className="mb-4"><Notice tone="success">{msg}</Notice></div>}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card title="Addresses">
          <div className="flex flex-wrap gap-1.5 pb-3">
            {[{ value: 'all', label: 'All' }, ...TARGET_STATUSES].map((o) => {
              const n = o.value === 'all' ? targets.data?.length : targets.data?.filter((t) => t.status === o.value).length;
              if (o.value !== 'all' && !n) return null;
              return (
                <button key={o.value} type="button" onClick={() => setFilter(o.value)} aria-pressed={filter === o.value}
                  className={cx('rounded-full px-3 py-1 text-xs font-medium', filter === o.value ? 'bg-ink text-white' : 'bg-paper text-ink')}>
                  {o.label} {n || 0}
                </button>
              );
            })}
          </div>
          <div className="-mx-5 -mb-5 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="border-y border-line bg-paper/60 text-left text-xs text-muted"><th className="px-5 py-2 font-medium">Address</th><th className="font-medium">Owner</th><th className="font-medium">Letters</th><th className="font-medium">Next</th><th className="font-medium">Status</th><th /></tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.id} className="border-b border-line">
                    <td className="px-5 py-2">{t.address}<div className="text-xs text-muted">{t.postcode}</div></td>
                    <td>{t.owner_name || <span className="text-muted">—</span>}</td>
                    <td className="tabular-nums">{t.sends}{t.sent_on ? <span className="text-xs text-muted"> · {dayMonth(t.sent_on)}</span> : ''}</td>
                    <td className="text-xs">{t.follow_up_on ? dayMonth(t.follow_up_on) : '—'}</td>
                    <td>
                      <select aria-label={`Status of ${t.address}`} value={t.status} onChange={(e) => setStatus(t, e.target.value)} className="h-8 rounded-md border border-line bg-white px-1.5 text-xs">
                        {TARGET_STATUSES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    </td>
                    <td className="pr-5 text-right">
                      {t.deal_id && t.status === 'deal' ? <a className="text-xs text-teal underline" href={`#/deal/${t.deal_id}`}>Deal</a>
                        : ['replied', 'interested'].includes(t.status) && <Button size="sm" onClick={() => toDeal(t)}>Make a deal</Button>}
                    </td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={6} className="px-5 py-6 text-center text-muted">No addresses yet. Paste some on the right.</td></tr>}
              </tbody>
            </table>
          </div>
        </Card>
        <div className="space-y-5">
          <Card title="Add addresses">
            <TextArea label="One per line, with the postcode. Add the owner's name after a ; if you know it." rows={5} value={paste} onChange={setPaste}
              placeholder={'12 Sample Street, Town AB1 2CD; Mr Example\n14 Sample Street, Town AB1 2CD'} />
            <Button className="mt-2" disabled={!paste.trim()} onClick={() => add({ text: paste })}>Add</Button>
            {candidates.length > 0 && (
              <div className="mt-4 border-t border-line pt-4">
                <div className="mb-2 text-xs font-medium text-muted">From deals: dropped, long listed or reduced ({candidates.length})</div>
                <ul className="max-h-48 space-y-1 overflow-y-auto text-sm">
                  {candidates.map((d) => (
                    <li key={d.id}><label className="flex items-center gap-2"><input type="checkbox" className="accent-teal" checked={pick.includes(d.id)} onChange={() => setPick((p) => (p.includes(d.id) ? p.filter((x) => x !== d.id) : [...p, d.id]))} />{d.address}<span className="text-xs text-muted">{d.stage}</span></label></li>
                  ))}
                </ul>
                <Button size="sm" className="mt-2" disabled={!pick.length} onClick={() => add({ dealIds: pick })}>Add {pick.length || ''} from deals</Button>
              </div>
            )}
          </Card>
          <Card title="Letter" subtitle="Fields: {owner} {address} {postcode} {date} {sender_name} {sender_phone} {sender_email} {sender_address}. Your details are in Settings › Rules › Outreach.">
            <TextArea label="Letter" rows={14} value={letter ?? camp.letter} onChange={setLetter} />
            {letter != null && letter !== camp.letter && (
              <Button variant="primary" className="mt-2" onClick={() => run(async () => { const upd = await api.patch(`/api/outreach-campaigns/${id}`, { letter }); c.setData(upd); setLetter(null); setMsg('Letter saved.'); })}>Save letter</Button>
            )}
          </Card>
        </div>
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
    <div className="min-h-screen bg-paper print:bg-white">
      <div className="mx-auto max-w-[800px] space-y-3 p-6 no-print">
        <a href={`#/outreach/${id}`} className="text-sm text-muted hover:text-ink">← {x.campaign.name}</a>
        <h1 className="font-display text-2xl font-bold">{x.letters.length} letter{x.letters.length === 1 ? '' : 's'} to print</h1>
        {x.senderMissing.length > 0 && <Notice tone="warning">Add your name and phone number in Settings › Rules › Outreach so owners can reach you.</Notice>}
        <ErrorNotice error={error} />
        {done != null ? <Notice tone="success">{done} marked as posted. The next letters come due in Settings › Rules › Outreach days.</Notice> : (
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => window.print()}>Print</Button>
            <Button disabled={!x.letters.length} onClick={markSent}>I have posted these {x.letters.length}</Button>
          </div>
        )}
      </div>
      {x.letters.map((l) => (
        <article key={l.target.id} className="mx-auto mb-6 min-h-[1000px] max-w-[800px] whitespace-pre-wrap bg-white p-16 font-serif text-[15px] leading-relaxed shadow-sm ring-1 ring-line print:mb-0 print:min-h-0 print:shadow-none print:ring-0" style={{ breakAfter: 'page' }}>
          {l.text}
        </article>
      ))}
    </div>
  );
}
