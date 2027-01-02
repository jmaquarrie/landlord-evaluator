import ViewingDatePrompt from '../os/components/ViewingDatePrompt.jsx';
import {newDeal} from '../lib/newDeal.js';
// App state: deals, assumptions, buy box and settings. Saved in this browser's
// localStorage, and also synced to the server when one is set (see sync.js).
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { api as callServer, getServerConfig, setServerConfig, syncable } from './sync.js';
import { dealStages,DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, DEFAULT_SETTINGS, mergeAssumptions } from '../lib/defaults.js';
import { applyChanges, changesSince, same } from './changes.js';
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

function fromServer(state = {}) {
  return {
    deals: state.deals || [],
    assumptions: mergeAssumptions(DEFAULT_ASSUMPTIONS, state.assumptions),
    buyBox: { ...DEFAULT_BUY_BOX, ...state.buyBox },
    settings: { ...DEFAULT_SETTINGS, ...state.settings },
    areaRents: state.areaRents || {},
  };
}

function reducer(state, action) {
  switch (action.type) {
    case 'addDeal':
      return { ...state, deals: [action.deal, ...state.deals] };
    case 'updateDeal':
      return {
        ...state,
        deals: state.deals.map((d) =>
          d.id === action.id
            ? {
                ...d,
                ...action.patch,
                ...(d.awaitingViewing && action.patch.stage && dealStages(state.settings).indexOf(action.patch.stage)>dealStages(state.settings).indexOf(d.stage)?{awaitingViewing:false}:{}),
                ...(action.patch.stage === 'Dropped' && d.stage !== 'Dropped'
                  ? { rejectedAtPrice: d.askingPrice }
                  : {}),
                ...(action.patch.stage && action.patch.stage !== d.stage
                  ? {
                      decisions: [
                        ...(d.decisions || []),
                        { at: action.at, from: d.stage, to: action.patch.stage, reason: action.patch.dropReason ?? d.decisionReason },
                      ],
                    }
                  : {}),
              }
            : d,
        ),
      };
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
    case 'remote':
      return action.state;
    case 'replaceAll':
      return { ...initialState(), ...action.state };
    default:
      return state;
  }
}

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, undefined, () =>
    getServerConfig().url ? fromServer() : initialState(),
  );
  const [server, setServer] = useState(() => ({ ...getServerConfig(), status: 'off', error: null, lastSync: null }));

  // Save to this browser at most every 300 ms while typing, and always on leaving.
  const latest = useRef(state);
  latest.current = state;
  // Keep the browser-only workspace separate. Server data must never be
  // visible after signing out or opening a different account on this device.
  useEffect(() => {
    if (server.url) return;
    const save = () => {
      if (getServerConfig().url) return;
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
  }, [state, server.url]);

  // ----- Server sync (optional) -----
  const connection = useRef(null);
  const install = useCallback((next) => {
    latest.current = next;
    dispatch({ type: 'remote', state: next });
  }, []);

  const connect = useCallback(
    async (cfg) => {
      const link = { cfg, saved: null, queue: Promise.resolve() };
      connection.current = link;
      if (!cfg.url) {
        install(initialState());
        setServer({ ...cfg, status: 'off', error: null, lastSync: null });
        return;
      }
      install(fromServer());
      setServer({ ...cfg, status: 'loading', error: null, lastSync: null });
      try {
        let remote = await callServer(cfg, 'GET', '/api/state');
        if (link !== connection.current) return;
        if (!remote.deals?.length && !remote.assumptions) {
          await callServer(cfg, 'POST', '/api/import', syncable(initialState()));
          remote = await callServer(cfg, 'GET', '/api/state');
        }
        if (link !== connection.current) return;
        link.saved = fromServer(remote);
        install(link.saved);
        setServer((s) => ({ ...s, status: 'synced', lastSync: new Date().toISOString() }));
      } catch (e) {
        if (link !== connection.current) return;
        if (e.status === 401 || e.status === 403) setServer((s) => ({ ...s, status: 'off', error: null }));
        else setServer((s) => ({ ...s, status: 'error', error: e.message }));
      }
    },
    [install],
  );

  useEffect(() => {
    connect(getServerConfig());
    return () => {
      connection.current = null;
    };
  }, [connect]);

  // Serialise saves, including explicit flushes before a purchase. Refreshing
  // with no edits is a read, so it cannot undo a change on another device.
  const syncNow = useCallback(
    (refresh = true) => {
      const link = connection.current;
      if (!link?.saved) return Promise.reject(new Error('Wait for deals to finish syncing, then try again.'));
      const save = async () => {
        if (link !== connection.current) throw new Error('The account changed. Reopen this record.');
        const sent = latest.current;
        const changes = changesSince(link.saved, sent);
        const dirty = changes.deals.length || Object.keys(changes.values).length;
        if (!dirty && !refresh) return link.saved;
        setServer((s) => ({ ...s, status: 'saving' }));
        try {
          const response = dirty
            ? await callServer(link.cfg, 'PATCH', '/api/state', changes)
            : await callServer(link.cfg, 'GET', '/api/state');
          if (link !== connection.current) throw new Error('The account changed. Reopen this record.');
          const remote = fromServer(response);
          const current = latest.current;
          const pending = changesSince(sent, current);
          const merged = applyChanges(remote, pending, (field) => {
            throw new Error('Another edit changed ' + field + '. Copy your changes before reloading.');
          });
          link.saved = remote;
          if (!same(current, merged)) install(merged);
          setServer((s) => ({ ...s, status: 'synced', error: null, lastSync: new Date().toISOString() }));
          return remote;
        } catch (e) {
          if (link === connection.current) setServer((s) => ({ ...s, status: 'error', error: e.message }));
          throw e;
        }
      };
      const result = link.queue.then(save);
      link.queue = result.catch(() => {});
      return result;
    },
    [install],
  );

  useEffect(() => {
    if (!connection.current?.saved || !server.url) return;
    const timer = setTimeout(() => syncNow(false).catch(() => {}), 800);
    return () => clearTimeout(timer);
  }, [state, server.url, syncNow]);

  useEffect(() => {
    const onFocus = () => {
      if (connection.current?.saved) syncNow(document.visibilityState === 'visible').catch(() => {});
    };
    const onLeave = (event) => {
      const saved = connection.current?.saved;
      if (saved && !same(saved, latest.current)) {
        event.preventDefault();
        event.returnValue = true;
      }
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [syncNow]);

  const setServerSettings = useCallback(
    (cfg) => {
      setServerConfig(cfg);
      connect(getServerConfig());
    },
    [connect],
  );

  const addDeal = useCallback((deal) => {
    const full = newDeal(uid(), deal);
    dispatch({ type: 'addDeal', deal: full });
    return full.id;
  }, []);

  const [visits,setVisits]=useState([]);
  const nextVisit=useCallback(()=>setVisits(ids=>ids.slice(1)),[]);
  const visit=state.deals.find(d=>d.id===visits[0]);
  useEffect(()=>{if(visits.length&&(!visit||!/^view(ing|ed)( booked)?$/i.test(visit.stage)))nextVisit()},[visits,visit,nextVisit]);
  const api = useMemo(
    () => ({
      ...state,
      addDeal,
      updateDeal: (id, patch) => {
        if(/^view(ing|ed)( booked)?$/i.test(patch.stage)&&state.deals.some(d=>d.id===id&&d.stage!==patch.stage&&!d.viewing?.on))
          setVisits(ids=>ids.includes(id)?ids:[...ids,id]);
        dispatch({ type:'updateDeal',id,patch,at:new Date().toISOString() });
      },
      mergeDeals: (deals) => dispatch({ type: 'mergeDeals', deals }),
      deleteDeal: (id) => dispatch({ type: 'deleteDeal', id }),
      setAssumptions: (patch) => dispatch({ type: 'setAssumptions', patch }),
      resetAssumptions: () => dispatch({ type: 'resetAssumptions' }),
      setBuyBox: (patch) => dispatch({ type: 'setBuyBox', patch }),
      setSettings: (patch) => dispatch({ type: 'setSettings', patch }),
      setAreaRent: (sector, rent) => dispatch({ type: 'setAreaRent', sector, rent }),
      replaceAll: (next) => dispatch({ type: 'replaceAll', state: next }),
      server,
      syncNow,
      setServerSettings,
    }),
    [state, addDeal, server, syncNow, setServerSettings],
  );

  return <StoreContext.Provider value={api}>{children}
    {visit&&<ViewingDatePrompt key={visit.id} deal={visit} close={nextVisit} save={on=>api.updateDeal(visit.id,{viewing:{...visit.viewing,on}})}/>}
  </StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
