import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Button,Glyph,IconButton,InMenu} from '../../components/ui.jsx';

// The one dropdown menu (docs/ui/STYLE-GUIDE.md). `icon` shows a ⋯ or + button instead of the label;
// `trigger` replaces the button for a tab. Keep child dialogs mounted when a choice opens one.
export default function ObjectActions({children,label='Actions',disabled,icon,className,trigger:drawTrigger,buttonProps,keepOpen=false,wide=false}){
  const [position,setPosition]=useState(null);
  const trigger=useRef(null);
  const panel=useRef(null);
  useEffect(()=>{
    if(!position) return;
    const width=window.innerWidth;
    const at=trigger.current?.getBoundingClientRect();
    function close(e){
      // Something else scrolled, or the button had only just been brought into view.
      const now=trigger.current?.getBoundingClientRect();
      if(e.type==='scroll' && at && now && Math.abs(now.top-at.top)<3 && Math.abs(now.left-at.left)<3) return;
      // A phone keyboard opening changes only the height.
      if(e.type==='resize' && window.innerWidth===width) return;
      if(e.type==='keydown' && e.key!=='Escape') return;
      if(panel.current?.contains(e.target) && e.type!=='keydown') return;
      if(e.type==='pointerdown' && trigger.current?.contains(e.target)) return;
      setPosition(null);
      // Only the menu closes, not the window it is in.
      if(e.key==='Escape') e.preventDefault();
      if(e.key==='Escape') trigger.current?.querySelector('button')?.focus();
    }
    document.addEventListener('pointerdown',close);
    document.addEventListener('keydown',close,true);
    window.addEventListener('resize',close);
    window.addEventListener('scroll',close,true);
    panel.current?.querySelector('button:not(:disabled),a')?.focus({preventScroll:true});
    return ()=>{
      document.removeEventListener('pointerdown',close);
      document.removeEventListener('keydown',close,true);
      window.removeEventListener('resize',close);
      window.removeEventListener('scroll',close,true);
    };
  },[position]);
  function toggle(){
    if(position) return setPosition(null);
    const rect=trigger.current.getBoundingClientRect();
    const above=rect.top>window.innerHeight/2;
    const panelWidth=wide?440:274;
    setPosition({
      left:Math.max(10,Math.min(rect.left,window.innerWidth-panelWidth)),
      ...(above?{bottom:window.innerHeight-rect.top+5}:{top:rect.bottom+5}),
      maxHeight:Math.max(100,(above?rect.top:window.innerHeight-rect.bottom)-16),
    });
  }
  const widthClass=wide?'w-[420px]':'w-[248px]';
  return <span ref={trigger} className="inline-flex">
    {drawTrigger ? drawTrigger({open:!!position,toggle})
      : icon ? <IconButton icon={icon} label={label} disabled={disabled} className={className} aria-expanded={!!position} aria-haspopup="true" onClick={e=>{e.stopPropagation();toggle();}}/>
      : <Button disabled={disabled} className={className} aria-expanded={!!position} aria-haspopup="true" onClick={toggle} {...buttonProps}>{label}<Glyph name="down" className="text-muted"/></Button>}
    {createPortal(<div ref={panel} style={position||{display:'none'}} role="group" aria-label={label==='Actions'?'Record actions':label}
      className={position ? `panel-pop anim-pop action-menu fixed z-[115] flex ${widthClass} max-w-[calc(100vw-20px)] flex-col gap-0.5 overflow-auto p-1.5 text-sm` : `panel-pop action-menu fixed z-[115] flex ${widthClass} max-w-[calc(100vw-20px)] flex-col gap-0.5 overflow-auto p-1.5 text-sm`}
      onClick={e=>{e.stopPropagation();if((!keepOpen || e.target.closest('[data-close-menu]')) && e.target.closest('button,a')) setPosition(null);}}
      onKeyDown={e=>{
        if(!['ArrowDown','ArrowUp'].includes(e.key) || e.target.matches('input,textarea,select')) return;
        const rows=[...panel.current.querySelectorAll('button:not(:disabled),a')];
        rows[(rows.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length]?.focus();
        e.preventDefault();
      }}><InMenu.Provider value={true}>{children}</InMenu.Provider></div>,document.body)}
  </span>;
}
