import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Button} from '../../components/ui.jsx';

// Keep child dialogs mounted when a menu choice opens one.
export default function ObjectActions({children,label='Actions'}){
  const [position,setPosition]=useState(null);
  const trigger=useRef(null);
  const panel=useRef(null);
  useEffect(()=>{
    if(!position) return;
    function close(e){
      if(e.type==='keydown' && e.key!=='Escape') return;
      if(panel.current?.contains(e.target) && e.type!=='keydown') return;
      if(e.type==='pointerdown' && trigger.current?.contains(e.target)) return;
      setPosition(null);
      if(e.key==='Escape') trigger.current?.querySelector('button')?.focus();
    }
    document.addEventListener('pointerdown',close);
    document.addEventListener('keydown',close);
    window.addEventListener('resize',close);
    window.addEventListener('scroll',close,true);
    panel.current?.querySelector('button:not(:disabled),a')?.focus({preventScroll:true});
    return ()=>{
      document.removeEventListener('pointerdown',close);
      document.removeEventListener('keydown',close);
      window.removeEventListener('resize',close);
      window.removeEventListener('scroll',close,true);
    };
  },[position]);
  function toggle(){
    if(position) return setPosition(null);
    const rect=trigger.current.getBoundingClientRect();
    const above=rect.top>window.innerHeight/2;
    setPosition({
      left:Math.max(10,Math.min(rect.left,window.innerWidth-274)),
      ...(above?{bottom:window.innerHeight-rect.top+5}:{top:rect.bottom+5}),
      maxHeight:Math.max(100,(above?rect.top:window.innerHeight-rect.bottom)-16),
    });
  }
  return <span ref={trigger} className="inline-flex">
    <Button size="sm" aria-expanded={!!position} onClick={toggle}>{label} ▾</Button>
    {createPortal(<div ref={panel} style={position||{display:'none'}} role="group" aria-label="Record actions"
      className="fixed z-[115] flex w-[264px] max-w-[calc(100vw-20px)] flex-col gap-1 overflow-auto rounded-xl border border-line bg-white p-2 text-sm shadow-float [&>button]:h-auto [&>button]:justify-start [&>button]:py-2 [&>button]:whitespace-normal [&>button]:text-left"
      onClick={e=>{if(e.target.closest('button,a')) setPosition(null);}}>{children}</div>,document.body)}
  </span>;
}
