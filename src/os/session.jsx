// Who is signed in, which entities they can see, and which entity is selected in the switcher.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { apiBase } from '../state/sync.js';
import { api, request, useLoad } from './api.js';

const SessionContext = createContext(null);
const ENTITY_KEY = 'property-os:entity';
export const HOUSEHOLD = 'household';

// status: no-server | loading | setup | signin | ready | error
export function SessionProvider({ children }) {
  const { server, setServerSettings } = useStore();
  const [state, setState] = useState({ status: 'loading', me: null, entities: [], error: null });
  const [entityId, setEntityIdState] = useState(() => localStorage.getItem(ENTITY_KEY) || HOUSEHOLD);

  const [propertyId, selectProperty] = useState(null);
  const portfolio = useLoad(() => state.status === 'ready'
    ? api.get('/api/properties', { sort: 'name', limit: 5000 })
    : Promise.resolve([]), JSON.stringify([state.status, state.me?.user?.id, server.url]));
  useEffect(() => {
    window.addEventListener('nectar:properties', portfolio.reload);
    return () => window.removeEventListener('nectar:properties', portfolio.reload);
  }, [portfolio.reload]);
  const load = useCallback(async () => {
    if (apiBase(server.url) === null) {
      setState({ status: 'no-server', me: null, entities: [], error: null });
      return;
    }
    setState((s) => ({ ...s, status: 'loading', error: null }));
    try {
      const cfg = { url: server.url, token: server.token };
      const status = await request('GET', '/api/auth/status', undefined, { cfg });
      let me = null;
      try {
        me = await request('GET', '/api/auth/me', undefined, { cfg });
      } catch (e) {
        if (e.status !== 401) throw e;
      }
      if (!me) {
        setState({ status: status.usersExist ? 'signin' : 'setup', me: null, entities: [], error: null, magicLinks: !!status.magicLinks });
        return;
      }
      const entities = await request('GET', '/api/entities', undefined, { cfg, query: { sort: 'name' } });
      setState({ status: 'ready', me: { ...me, usersExist: status.usersExist }, entities, error: null });
    } catch (error) {
      setState({ status: 'error', me: null, entities: [], error });
    }
  }, [server.url, server.token]);

  useEffect(() => {
    load();
  }, [load]);

  const setEntityId = useCallback((id) => {
    selectProperty(null);
    setEntityIdState(id);
    localStorage.setItem(ENTITY_KEY, id);
  }, []);

  const signIn = useCallback(
    async (email, password) => {
      const res = await request('POST', '/api/auth/login', { email, password }, { cfg: { url: server.url } });
      setServerSettings({ url: server.url, token: res.token });
    },
    [server.url, setServerSettings],
  );

  const setup = useCallback(
    async (name, email, password) => {
      const res = await request('POST', '/api/auth/setup', { name, email, password }, { cfg: { url: server.url, token: server.token } });
      setServerSettings({ url: server.url, token: res.token });
    },
    [server.url, server.token, setServerSettings],
  );

  // Sign-in links: ask for one by email, or use one that arrived (#/sign-in-link?token=…).
  const requestLink = useCallback(
    (email) => request('POST', '/api/auth/link', { email }, { cfg: { url: server.url } }),
    [server.url],
  );
  const redeemLink = useCallback(
    async (token) => {
      const url = server.url || 'same-origin';
      const res = await request('POST', '/api/auth/link/redeem', { token }, { cfg: { url } });
      setServerSettings({ url, token: res.token });
    },
    [server.url, setServerSettings],
  );

  const signOut = useCallback(async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Signing out locally is enough.
    }
    selectProperty(null);
    setServerSettings({ url: server.url, token: '' });
  }, [server.url, setServerSettings]);

  const value = useMemo(() => {
    const visible = state.entities.filter((e) => !e.archived_at);
    const properties = (portfolio.data || []).filter((p) => visible.some((e) => e.id === p.entity_id));
    const property = properties.find((p) => p.id === propertyId) || null;
    const selected = visible.find((e) => e.id === (property?.entity_id || entityId)) || null;
    return {
      ...state,
      reload: load,
      entityId: selected ? selected.id : HOUSEHOLD,
      entity: selected,
      property, properties,
      setPropertyId: selectProperty,
      setEntityId,
      entities: visible,
      allEntities: state.entities,
      entityById: Object.fromEntries(state.entities.map((e) => [e.id, e])),
      isOwner: !!state.me?.isOwner,
      canWrite: (id) => !!state.me && (state.me.isOwner || state.me.write.includes(id)),
      signIn,
      signOut,
      setup,
      requestLink,
      redeemLink,
    };
  }, [state, load, portfolio.data, propertyId, entityId, setEntityId, signIn, signOut, setup, requestLink, redeemLink]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

/** Query filter for the selected entity ({} for household). */
export function entityFilter(session) {
  return session.entityId === HOUSEHOLD ? {} : { entity_id: session.entityId };
}
