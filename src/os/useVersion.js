// The version of the server this app is connected to, such as "0.2.34", or null.
import { useEffect, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { api } from './api.js';
import { useSession } from './session.jsx';

export function useVersion() {
  const { status } = useSession();
  const { server } = useStore();
  const [version, setVersion] = useState(null);
  useEffect(() => {
    if (!server.url) {
      setVersion(null);
      return undefined;
    }
    let live = true;
    api.get('/api/health')
      .then((res) => { if (live) setVersion(res?.version ? String(res.version).replace(/^v/, '') : null); })
      .catch(() => { if (live) setVersion(null); });
    return () => { live = false; };
  }, [server.url, status]);
  return version;
}
