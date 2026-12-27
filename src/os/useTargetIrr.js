// The 10-year IRR you want from a deal (Settings › Rules › BRR targets), as a fraction. 20% until you change it.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { api, serverConfigured } from './api.js';

export function useTargetIrr() {
  const { settings } = useStore();
  const [saved, setSaved] = useState(null);
  const server = serverConfigured();
  useEffect(() => {
    if (!server) return undefined;
    let live = true;
    api.get('/api/config/settings').then((all) => { if (live) setSaved(all?.brr_targets || null); }).catch(() => {});
    return () => { live = false; };
  }, [server]);
  const target = Number(saved?.targetIrr ?? settings.brrTargets?.targetIrr);
  return target > 0 ? target : 0.2;
}
