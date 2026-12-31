import {lazy,Suspense,useEffect,useState} from 'react';
import LinkedText from './LinkedText.jsx';
import { Button, Glyph, Modal, TextButton, TextBox, RefreshButton } from '../../components/ui.jsx';
import {historyType} from '../../lib/activityTypes.js';
import {useStore} from '../../state/store.jsx';
import {captureScope,enqueueOfflineItem} from '../../lib/offlineQueue.js';
import {api,useLoad} from '../api.js';
import {ErrorNotice,Loading} from '../components.jsx';
import {useSession} from '../session.jsx';
import {showToast} from '../toast.js';

const Transcript=lazy(()=>import('./CallsInbox.jsx').then(m=>({default:m.TranscriptModal})));
const labels={create:'Added',update:'Updated',archive:'Archived',restore:'Restored',note:'Note'};
const readable=value=>String(value).replaceAll('_',' ').replaceAll('.',' ');

function ActivityEntry({entry:e,openCall}) {
  const call=e.kind==='call';
  const recipe=e.kind.startsWith('recipe.');
  const title=call ? [e.direction==='inbound'?'Incoming call':'Outgoing call',readable(e.status),e.duration_sec ? e.duration_sec+'s' : '',e.provider].filter(Boolean).join(' · ')
    : recipe || e.kind==='run' ? [e.one_shot?'One-shot':'Recipe',e.name,e.version && 'v'+e.version,readable(e.status || e.kind.slice(7))].filter(Boolean).join(' · ')
    : labels[e.kind] || readable(e.kind);
  return <li className="space-y-1 border-l-2 border-brand/30 pl-3 text-sm">
    <div className="text-xs text-muted">{new Date(e.at).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'})}{e.actor && ' · '+e.actor}</div>
    <p className="font-semibold">{title}</p>
    {!!e.fields?.length && <p className="text-muted">{e.fields.map(readable).join(', ')}</p>}
    {(e.text || e.summary) && <p className="whitespace-pre-wrap"><LinkedText>{e.text || e.summary}</LinkedText></p>}
    {Array.isArray(e.action_items) && e.action_items.map((a,i)=><p key={i}>• {typeof a==='string'?a:JSON.stringify(a)}</p>)}
    <div className="flex gap-3 text-xs text-ink underline decoration-edge underline-offset-2">
      {call && e.status!=='queued' && <TextButton onClick={()=>openCall(e.id)}>Call details</TextButton>}
      {e.run_id && <a href={'#/recipes/runs/'+encodeURIComponent(e.run_id)}>Open run</a>}
      {recipe && e.kind!=='recipe.deleted' && <a href={'#/recipes/'+encodeURIComponent(e.recipe_id)}>Open recipe</a>}
    </div>
  </li>;
}

/** `short` shows that many and links to `all`, the full list, in place of loading more here. */
export function ActivityList({type,id,short,all}) {
  const scope=captureScope(useSession(),useStore().server);
  const [text,setText]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const [call,setCall]=useState(null);
  const [limit,setLimit]=useState(short || 20);
  const history=useLoad(()=>api.post('/api/agent/activity',{type,id,limit}),[type,id,limit].join('/'));
  useEffect(()=>{
    const onSynced=()=>history.reload();
    window.addEventListener('nectar:offline-synced',onSynced);
    return ()=>window.removeEventListener('nectar:offline-synced',onSynced);
  },[history.reload]);
  async function save() {
    const noteText=text;
    setBusy(true);setError(null);
    try {
      await api.post('/api/agent/activity/note',{type,id,text:noteText});
      setText('');await history.reload();
    } catch(e) {
      if (e?.status===0 || (typeof navigator!=='undefined' && navigator.onLine===false)) {
        if (!scope) return setError(e);
        try { await enqueueOfflineItem({scope,method:'POST',path:'/api/agent/activity/note',body:{type,id,text:noteText},label:'Activity note'}); }
        catch (error) { return setError(error); }
        setText('');
        showToast('Saved offline. Will sync when you reconnect.',{tone:'warning'});
      } else {
        setError(e);
      }
    } finally {setBusy(false);}
  }
  return <div className="space-y-3 break-words text-left">
    <ErrorNotice error={error || history.error}/>
    <TextBox aria-label="Activity note" placeholder="Add a note or call update…" className="w-full" rows={2} disabled={busy} maxLength={4000} value={text} onChange={e=>setText(e.target.value)}/>
    <div className="flex justify-between">
      <RefreshButton busy={history.loading} onClick={history.reload} />
      <Button variant="primary" onClick={save} disabled={busy || !text.trim()}>Add note</Button>
    </div>
    {history.loading ? <Loading/> : history.data?.length ? <ol className="space-y-4">
      {history.data.map((entry,i)=><ActivityEntry key={i} entry={entry} openCall={setCall}/>)}
    </ol> : !history.error && <p className="text-sm text-muted">No activity yet.</p>}
    {!!short && !!history.data?.length && <TextButton href={all}>Show more</TextButton>}
    {!short && history.data?.length===limit && limit<100 && <Button onClick={()=>setLimit(limit+20)}>Show more</Button>}
    {call && <Suspense fallback={<Loading/>}><Transcript callId={call} onClose={()=>setCall(null)} onChanged={history.reload}/></Suspense>}
  </div>;
}

export function InlineNote({ type, id, label = 'Log note' }) {
  const session = useSession();
  const [open, setOpen] = useState(false);
  if (!session.isAdmin || !id) return null;
  return <div className="space-y-2">
    <TextButton aria-expanded={open} onClick={() => setOpen(!open)}><Glyph name={open ? 'close' : 'add'} /> {label}</TextButton>
    {open && <ActivityList key={type + id} type={type} id={id} />}
  </div>;
}

export function ActivityButton({type,id,label='Activity'}) {
  const session=useSession();
  const [open,setOpen]=useState(false);
  if (!session.isAdmin || !id || !historyType(type)) return null;
  return <>
    <Button onClick={()=>setOpen(true)}>{label}</Button>
    {open && <Modal open onClose={()=>setOpen(false)} title={'Activity · '+readable(historyType(type))}>
      <ActivityList key={type+id} type={type} id={id}/>
    </Modal>}
  </>;
}
