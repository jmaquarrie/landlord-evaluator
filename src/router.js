import { useEffect, useState } from 'react';

// Tiny hash router: #/deal/abc/cashflow → ['deal', 'abc', 'cashflow'].
function parse() {
  return window.location.hash.replace(/^#\/?/, '').split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
}

export function useRoute() {
  const [parts, setParts] = useState(parse);
  useEffect(() => {
    const positions=new Map();
    let page=window.location.hash;
    let observer,timeout;
    const stop=()=>{observer?.disconnect();clearTimeout(timeout);};
    const onChange = () => {
      stop();
      positions.set(page,window.scrollY);
      page=window.location.hash;
      setParts(parse());
      const y=positions.get(page)||0;
      window.scrollTo(0,0);
      if(y&&!hashQuery().task&&!hashQuery().approval){
        observer=new ResizeObserver(()=>{
          if(document.documentElement.scrollHeight>=y+window.innerHeight){
            window.scrollTo(0,y);
            stop();
          }
        });
        observer.observe(document.body);
        timeout=setTimeout(stop,3000);
      }
    };
    window.addEventListener('hashchange', onChange);
    return () => {stop();window.removeEventListener('hashchange', onChange);};
  }, []);
  return parts;
}

export function navigate(path) {
  window.location.hash = path.startsWith('#') ? path : `#${path}`;
}

/** Query values after the hash path: #/settings/freeagent?connected=x -> { connected: 'x' } */
export function hashQuery() {
  const q = window.location.hash.split('?')[1] || '';
  return Object.fromEntries(new URLSearchParams(q));
}
