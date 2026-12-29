import {useState,useEffect} from 'react';
import {createPortal} from 'react-dom';
import {api} from '../api.js';
import {Button,IconButton} from '../../components/ui.jsx';
import {stepMeta} from './recipe/stepCatalogue.jsx';

// An action waits 20 seconds before it runs, so a quiet screen still checks often enough to leave
// time to pause one that started elsewhere. One started here shows at once (`nectar:actions`).
const ACTIVE_MS=2000, QUIET_MS=5000;

export default function Countdowns(){
  const [items,setItems]=useState([]);
  const [hiddenIds,setHiddenIds]=useState(()=>new Set());
  const [now,setNow]=useState(Date.now);
  const [error,setError]=useState('');
  useEffect(()=>{
    let closed=false,timer,busy=false,wait=QUIET_MS;
    async function poll(){
      clearTimeout(timer);
      if(document.hidden || busy || closed) return;
      busy=true;
      try{
        const response=await api.get('/api/runs/countdowns');
        wait=response.rows.length ? ACTIVE_MS : QUIET_MS;
        if(!closed) setItems(response.rows.map(row=>({...row,end:Date.now()+Date.parse(row.countdown_until)-response.now})));
      }catch{ if(!closed) setItems([]); }
      busy=false;
      if(!closed && !document.hidden) timer=setTimeout(poll,wait);
    }
    document.addEventListener("visibilitychange",poll);
    window.addEventListener('nectar:actions',poll);
    poll();
    return ()=>{closed=true;clearTimeout(timer);document.removeEventListener("visibilitychange",poll);window.removeEventListener('nectar:actions',poll);};
  },[]);
  useEffect(()=>{
    if(!items.length) return;
    const clock=setInterval(()=>setNow(Date.now()),250);
    return ()=>clearInterval(clock);
  },[items.length]);
  async function control(id,action,stepRunId){
    try{
      await api.post('/api/runs/'+id+'/'+action,stepRunId ? {stepRunId} : {});
      setItems(list=>list.filter(x=>stepRunId ? x.id!==stepRunId : x.run_id!==id));
      setError('');
    }catch(e){setError(e.message);}
  }
  const visible=items.filter(x=>!hiddenIds.has(x.id));
  if(!visible.length) return null;
  // On the page itself, above everything: under the header on a phone, clear of the bottom bar and Ask (F-394).
  return createPortal(<aside aria-label="Upcoming recipe actions" className="countdowns fixed inset-x-3 top-[calc(3.5rem+env(safe-area-inset-top))] z-[105] max-h-[55dvh] space-y-2 overflow-auto sm:left-auto sm:w-80 lg:bottom-20 lg:top-auto no-print">
    {visible.map(item=>{
      const left=Math.max(0,item.end-now);
      return <section key={item.id} className="panel-pop p-3 text-sm">
        <div className="flex items-start gap-2">
        <details className="min-w-0 flex-1">
          <summary>{stepMeta(item.step_type).label} · {left ? Math.ceil(left/1000)+'s' : 'Starting'}</summary>
          <a className="block text-ink underline decoration-edge underline-offset-2" href={'#/recipes/runs/'+item.run_id}>{item.name}</a>
          <p className="break-words">{[item.recipient,item.subject].filter(Boolean).join(' · ')}</p>
        </details>
        <IconButton icon="play" label="Run now" disabled={!left} onClick={()=>control(item.run_id,'run-now',item.id)}/>
        </div>
        <progress className="my-2 block h-1 w-full accent-brand" max="20000" value={left}/>
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button onClick={()=>setHiddenIds(prev=>new Set([...prev,item.id]))}>Hide</Button>
          <Button onClick={()=>control(item.run_id,'pause')}>Pause</Button>
          {item.step_type!=='approval.ask' && <Button onClick={()=>control(item.run_id,'skip-step',item.id)}>Skip</Button>}
          <Button variant="danger" onClick={()=>control(item.run_id,'cancel')}>Stop</Button>
        </div>
      </section>;
    })}
  </aside>, document.body);
}
