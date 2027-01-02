// Ringing someone yourself (F-565): thin host that lazy-loads the call window and incoming-calls listener.
import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useSession } from '../session.jsx';

const DirectCallWindow = lazy(() => import('./DirectCallWindow.jsx'));
const IncomingCalls = lazy(() => import('./IncomingCalls.jsx'));

let open = null;
let callsOn = 0;
/** Whether someone is on a call here, so another caller isn't put through on top of it. */
export const onACall = () => callsOn > 0;
/** `who`: { contactId?, name?, phone?, propertyId?, dealId?, source?: { type: 'email'|'call', id }, onEnded? }.
 *  A call being answered (IncomingCalls.jsx) comes with `answer` and `record` too. Leave it out to choose. */
export const startCall = (who = {}) => open?.(who);

/** Sits once at the top of the app. */
export const newSms = (contactId='',phone='')=>window.dispatchEvent(new CustomEvent('nectar:new-sms',{detail:{contactId,phone}}));
const NewSms=lazy(()=>import('./NewSms.jsx'));
export function DirectCallHost() {
  const session = useSession();
  const [sms,setSms]=useState(null);
  useEffect(()=>{
    const start=e=>setSms(e.detail);
    window.addEventListener('nectar:new-sms',start);
    return ()=>window.removeEventListener('nectar:new-sms',start);
  },[]);
  const [who, setWho] = useState(null);
  const [answered, setAnswered] = useState(null);
  const onLiveChange = useCallback((delta) => { callsOn += delta; }, []);
  useEffect(() => {
    open = (next) => setWho((now) => now || { ...next, key: Date.now() });
    return () => { open = null; };
  }, []);
  const listenIncoming = session.status === 'ready' && session.canOpen('calls');
  return (
    <Suspense fallback={null}>
      {sms && session.isOwner && session.can('calls') && <NewSms {...sms} close={()=>setSms(null)}/>}
      {who && <DirectCallWindow key={who.key} who={who} onClose={() => setWho(null)} onLiveChange={onLiveChange} />}
      {answered && <DirectCallWindow key={answered.key} who={answered} onClose={() => setAnswered(null)} onLiveChange={onLiveChange} />}
      {listenIncoming && <IncomingCalls busy={onACall} onAnswer={(next) => setAnswered({ ...next, key: Date.now() })} />}
    </Suspense>
  );
}
