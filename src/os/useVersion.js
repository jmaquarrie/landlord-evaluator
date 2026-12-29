// The version of the server this app is connected to, such as "0.2.34", or null.
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { api } from './api.js';
import { useSession } from './session.jsx';

const BUILD_VERSION = typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
  ? String(__APP_VERSION__).replace(/^v/, '')
  : null;
const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const VISIBILITY_THROTTLE_MS = 60 * 1000;

// Navigation, status bar and Today can mount together. Share only the public version check.
const checks = new Map();
function health(url) {
  const last = checks.get(url);
  if (last && Date.now() - last.time < VISIBILITY_THROTTLE_MS) return last.request;
  const request = api.get('/api/health').catch((err) => { checks.delete(url); throw err; });
  checks.set(url, { request, time: Date.now() });
  return request;
}

export function useAppUpdate() {
  const { status } = useSession();
  const { server } = useStore();
  const [serverVersion, setServerVersion] = useState(null);
  const baselineRef = useRef(BUILD_VERSION);
  const lastCheckRef = useRef(0);

  useEffect(() => {
    if (!server.url) {
      setServerVersion(null);
      return undefined;
    }
    let live = true;
    const check = (force = false) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      if (!force && now - lastCheckRef.current < VISIBILITY_THROTTLE_MS) return;
      lastCheckRef.current = now;
      health(server.url)
        .then((res) => {
          if (!live) return;
          const v = res?.version ? String(res.version).replace(/^v/, '') : null;
          if (v && !baselineRef.current) baselineRef.current = v;
          setServerVersion(v);
        })
        .catch(() => {
          if (live) setServerVersion((prev) => prev ?? null);
        });
    };

    check(true);
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') check(true);
    }, CHECK_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') check(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      live = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [server.url, status]);

  const updateAvailable = Boolean(
    baselineRef.current && serverVersion && serverVersion !== baselineRef.current,
  );
  return { version: serverVersion, serverVersion, updateAvailable };
}

export function useVersion() {
  return useAppUpdate().version;
}

