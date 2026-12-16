// App state: deals, assumptions, buy box and settings. Saved in this browser's
// localStorage, and also synced to the server when one is set (see sync.js).
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api as callServer, getServerConfig, setServerConfig, syncable } from './sync.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, DEFAULT_SETTINGS, mergeAssumptions } from '../lib/defaults.js';
import { SAMPLE_DEALS } from '../lib/sampleDeals.js';
import { uid } from '../lib/format.js';

const KEY = 'brr-deal-finder:v1';

function initialState() {
  const fresh = {
    deals: SAMPLE_DEALS.map((d) => ({ ...d, createdAt: new Date().toISOString() })),
    assumptions: DEFAULT_ASSUMPTIONS,
    buyBox: DEFAULT_BUY_BOX,
    settings: DEFAULT_SETTINGS,
    areaRents: {},
  };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh;
    const saved = JSON.parse(raw);
    return {
      ...fresh,
      ...saved,
      // Merge so new default fields appear after an upgrade.
      assumptions: mergeAssumptions(DEFAULT_ASSUMPTIONS, saved.assumptions),
      buyBox: { ...DEFAULT_BUY_BOX, ...saved.buyBox },
      settings: { ...DEFAULT_SETTINGS, ...saved.settings },
    };
  } catch {
    return fresh;
  }
}

function reducer(state, action) {
  switch (action.type) {
    case 'addDeal':
      return { ...state, deals: [action.deal, ...state.deals] };
    case 'updateDeal':
      return { ...state, deals: state.deals.map((d) => (d.id === action.id ? { ...d, ...action.patch,
        ...(action.patch.stage==='Dropped'&&d.stage!=='Dropped'?{rejectedAtPrice:d.askingPrice}:{}),
        ...(action.patch.stage && action.patch.stage!==d.stage ? {decisions:[...(d.decisions||[]),{at:action.at,from:d.stage,to:action.patch.stage,reason:d.decisionReason}]}:{})
      } : d)) };
    case 'deleteDeal':
      return { ...state, deals: state.deals.filter((d) => d.id !== action.id) };
    case 'setAssumptions':
      return { ...state, assumptions: mergeAssumptions(state.assumptions, action.patch) };
    case 'resetAssumptions':
      return { ...state, assumptions: DEFAULT_ASSUMPTIONS };
    case 'setBuyBox':
      return { ...state, buyBox: { ...state.buyBox, ...action.patch } };
    case 'setSettings':
      return { ...state, settings: { ...state.settings, ...action.patch } };
    case 'setAreaRent':
      return { ...state, areaRents: { ...state.areaRents, [action.sector]: action.rent } };
    case 'mergeDeals': {
      const have = new Set(state.deals.map((d) => d.id));
      const add = action.deals.filter((d) => d?.id && !have.has(d.id));
      return add.length ? { ...state, deals: [...add, ...state.deals] } : state;
    }
    case 'replaceAll':
      return { ...initialState(), ...action.state };
    default:
      return state;
  }
}

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);

  // Save to this browser at most every 300 ms while typing, and always on leaving.
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(latest.current));
      } catch {
        // Storage blocked: the app still works for this visit.
      }
    };
    const t = setTimeout(save, 300);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pagehide', save);
    };
  }, [state]);

  // ----- Server sync (optional) -----
  // status: off | loading | synced | saving | error
  const [server, setServer] = useState(() => ({ ...getServerConfig(), status: 'off', error: null, lastSync: null }));
  const ready = useRef(false); // true once the first pull from the server is done
  const skipPush = useRef(false); // don't push back what we just pulled
  const pulledAt = useRef(null); // server time of the last read: deals the server made after it are kept
  const stateRef = useRef(state);
  stateRef.current = state;

  const connect = useCallback(async (cfg) => {
    ready.current = false;
    if (!cfg.url) {
      setServer((s) => ({ ...s, ...cfg, status: 'off', error: null }));
      return;
    }
    setServer((s) => ({ ...s, ...cfg, status: 'loading', error: null }));
    try {
      const { serverTime, ...remote } = await callServer(cfg, 'GET', '/api/state');
      pulledAt.current = serverTime || null;
      const remoteEmpty = !remote.deals?.length && !remote.assumptions;
      if (remoteEmpty) {
        // First connection: upload what this browser has.
        await callServer(cfg, 'POST', '/api/import', syncable(stateRef.current));
      } else {
        skipPush.current = true;
        dispatch({ type: 'replaceAll', state: remote });
      }
      ready.current = true;
      setServer((s) => ({ ...s, status: 'synced', lastSync: new Date().toISOString() }));
    } catch (e) {
      // 401: not signed in yet; 403: a member account (Deal Finder data is the owner's). Stay browser-only.
      if (e.status === 401 || e.status === 403) setServer((s) => ({ ...s, status: 'off', error: null }));
      else setServer((s) => ({ ...s, status: 'error', error: e.message }));
    }
  }, []);

  useEffect(() => {
    connect(getServerConfig());
  }, [connect]);

  const push = useCallback(async (cfg) => {
    setServer((s) => ({ ...s, status: 'saving' }));
    try {
      const q = pulledAt.current ? `?pulledAt=${encodeURIComponent(pulledAt.current)}` : '';
      const res = await callServer(cfg, 'PUT', `/api/state${q}`, syncable(stateRef.current));
      if (res?.serverTime) pulledAt.current = res.serverTime;
      // Deals made on the server since the last read (listing intake, another device): add them here.
      if (res?.newDeals?.length) dispatch({ type: 'mergeDeals', deals: res.newDeals });
      setServer((s) => ({ ...s, status: 'synced', error: null, lastSync: new Date().toISOString() }));
    } catch (e) {
      setServer((s) => ({ ...s, status: 'error', error: e.message }));
    }
  }, []);

  useEffect(() => {
    if (!ready.current || !server.url) return undefined;
    if (skipPush.current) {
      skipPush.current = false;
      return undefined;
    }
    const timer = setTimeout(() => push(server), 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  // Coming back to the tab: save and pick up anything new from the server.
  useEffect(() => {
    const onFocus = () => {
      if (ready.current && server.url && document.visibilityState === 'visible') push(server);
    };
    document.addEventListener('visibilitychange', onFocus);
    return () => document.removeEventListener('visibilitychange', onFocus);
  }, [server, push]);

  const setServerSettings = useCallback(
    (cfg) => {
      setServerConfig(cfg);
      connect(getServerConfig());
    },
    [connect],
  );

  const addDeal = useCallback((deal) => {
    const full = {
      id: uid(),
      createdAt: new Date().toISOString(),
      stage: 'Lead',
      signals: [],
      offers: [],
      notes: '',
      monthsToRefi: 6,
      serviceCharge: 0,
      refurbItems: [],
      nation: 'england',
      tenure: 'freehold',
      ...deal,
    };
    dispatch({ type: 'addDeal', deal: full });
    return full.id;
  }, []);

  const api = useMemo(
    () => ({
      ...state,
      addDeal,
      updateDeal: (id, patch) => dispatch({ type: 'updateDeal', id, patch, at:new Date().toISOString() }),
      mergeDeals: (deals) => dispatch({ type: 'mergeDeals', deals }),
      deleteDeal: (id) => dispatch({ type: 'deleteDeal', id }),
      setAssumptions: (patch) => dispatch({ type: 'setAssumptions', patch }),
      resetAssumptions: () => dispatch({ type: 'resetAssumptions' }),
      setBuyBox: (patch) => dispatch({ type: 'setBuyBox', patch }),
      setSettings: (patch) => dispatch({ type: 'setSettings', patch }),
      setAreaRent: (sector, rent) => dispatch({ type: 'setAreaRent', sector, rent }),
      replaceAll: (next) => dispatch({ type: 'replaceAll', state: next }),
      server,
      setServerSettings,
    }),
    [state, addDeal, server, setServerSettings],
  );

  return <StoreContext.Provider value={api}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
