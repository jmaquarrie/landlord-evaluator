// Who is signed in, which entities they can see, and which entity is selected in the switcher.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useStore } from '../state/store.jsx';
import { apiBase } from '../state/sync.js';
import { api, request, useLoad } from './api.js';
import { turnOff } from './push.js';
import { getPasskeyAssertion } from '../lib/webauthn.js';
import { AREA_IDS, canOpenPage } from '../lib/areas.js';

const SessionContext = createContext(null);
const ENTITY_KEY = 'property-os:entity';
const ACCOUNTS_KEY = 'nectaros:accounts';
const WHO_KEY = 'nectaros:who';
const PREFS_PREFIX = 'nectaros:prefs:';
export const HOUSEHOLD = 'household';

function prefsKey(userId) {
  return `${PREFS_PREFIX}${userId || 'local'}`;
}

function readCachedPrefs(userId) {
  try {
    const raw = JSON.parse(localStorage.getItem(prefsKey(userId)) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function writeCachedPrefs(userId, prefs) {
  try {
    localStorage.setItem(prefsKey(userId), JSON.stringify(prefs || {}));
  } catch {
    // Storage blocked: continue without cache.
  }
}

// Who was signed in last, so the menus don't flash pages they haven't got while the server is asked.
function lastWho() {
  try {
    const who = JSON.parse(localStorage.getItem(WHO_KEY));
    return who?.role && Array.isArray(who.areas) ? who : null;
  } catch {
    return null;
  }
}

function readSavedAccounts() {
  try {
    const raw = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]');
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

function writeSavedAccounts(list) {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list));
  } catch {
    // Storage blocked: continue without persistence.
  }
}

function upsertSavedAccount(url, user) {
  if (!user?.email) return readSavedAccounts();
  const normalizedUrl = (url || '').trim();
  const email = String(user.email).trim().toLowerCase();
  const next = [
    {
      url: normalizedUrl,
      email,
      name: user.name || email,
      role: user.role || 'member',
      lastUsed: new Date().toISOString(),
    },
    ...readSavedAccounts().filter((a) => !(a.url === normalizedUrl && a.email === email)),
  ].slice(0, 12);
  writeSavedAccounts(next);
  return next;
}

// status: no-server | loading | setup | signin | ready | error
export function SessionProvider({ children }) {
  const { server, setServerSettings } = useStore();
  const [state, setState] = useState({ status: 'loading', me: null, entities: [], error: null });
  const [entityId, setEntityIdState] = useState(() => localStorage.getItem(ENTITY_KEY) || HOUSEHOLD);
  const [savedAccounts, setSavedAccounts] = useState(() => readSavedAccounts());

  const [propertyId, selectProperty] = useState(null);
  const portfolio = useLoad(() => state.status === 'ready'
    ? api.get('/api/properties', { sort: 'name', limit: 5000, fields: 'summary' })
    : Promise.resolve([]), JSON.stringify([state.status, state.me?.user?.id, server.url]));
  // Everyone who can sign in, for the owner of a record (RecordOwner.jsx).
  const people = useLoad(() => state.status === 'ready' && state.me?.user
    ? api.get('/api/record-owners')
    : Promise.resolve([]), JSON.stringify(['accounts', state.status, state.me?.user?.id, server.url]));
  useEffect(() => {
    window.addEventListener('nectar:accounts', people.reload);
    return () => window.removeEventListener('nectar:accounts', people.reload);
  }, [people.reload]);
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
      const maybeSignedIn = Boolean(cfg.token || lastWho());
      const [status, meResult, preEntities] = await Promise.all([
        request('GET', '/api/auth/status', undefined, { cfg }),
        request('GET', '/api/auth/me', undefined, { cfg }).catch((e) => (e.status === 401 ? null : Promise.reject(e))),
        maybeSignedIn
          ? request('GET', '/api/entities', undefined, { cfg, query: { sort: 'name' } }).catch((e) => (e.status === 401 ? null : Promise.reject(e)))
          : Promise.resolve(null),
      ]);
      const me = meResult;
      if (!me) {
        setState({ status: status.usersExist ? 'signin' : 'setup', me: null, entities: [], error: null, magicLinks: !!status.magicLinks });
        return;
      }
      if (me.user) setSavedAccounts(upsertSavedAccount(server.url, me.user));
      const serverPrefs = me.preferences && typeof me.preferences === 'object' && !Array.isArray(me.preferences)
        ? me.preferences
        : (me.user?.preferences || {});
      writeCachedPrefs(me.user?.id, serverPrefs);
      try { localStorage.setItem(WHO_KEY, JSON.stringify({ role: me.isOwner ? 'owner' : me.user?.role || 'member', areas: me.areas || [] })); } catch { /* storage blocked */ }
      const entities = preEntities ?? await request('GET', '/api/entities', undefined, { cfg, query: { sort: 'name' } });
      setState({ status: 'ready', me: { ...me, preferences: serverPrefs, usersExist: status.usersExist }, entities, error: null });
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
    async (email, password, code) => {
      const res = await request('POST', '/api/auth/login', { email, password, code }, { cfg: { url: server.url } });
      if (res.user) setSavedAccounts(upsertSavedAccount(server.url, res.user));
      setServerSettings({ url: server.url, token: res.token });
    },
    [server.url, setServerSettings],
  );

  const signInWithPasskey = useCallback(
    async (email = '') => {
      const options = await request('POST', '/api/auth/passkeys/login/options', { email: email.trim() || undefined }, { cfg: { url: server.url } });
      const credential = await getPasskeyAssertion(options);
      const res = await request('POST', '/api/auth/passkeys/login/verify', { credential }, { cfg: { url: server.url } });
      if (res.user) setSavedAccounts(upsertSavedAccount(server.url, res.user));
      setServerSettings({ url: server.url, token: res.token });
    },
    [server.url, setServerSettings],
  );

  const switchAccount = useCallback(
    async (email, password, code) => {
      const res = await request(
        'POST',
        '/api/auth/switch',
        { email, password, code },
        { cfg: { url: server.url, token: server.token } },
      );
      if (res.user) setSavedAccounts(upsertSavedAccount(server.url, res.user));
      // The last person's alerts must not keep arriving here.
      if (res.user?.id !== state.me?.user?.id) await turnOff().catch(() => {});
      selectProperty(null);
      setServerSettings({ url: server.url, token: res.token });
      return res;
    },
    [server.url, server.token, setServerSettings, state.me?.user?.id],
  );

  const removeSavedAccount = useCallback(
    (email) => {
      const normalizedUrl = (server.url || '').trim();
      const target = String(email || '').trim().toLowerCase();
      const next = readSavedAccounts().filter((a) => !(a.url === normalizedUrl && a.email === target));
      writeSavedAccounts(next);
      setSavedAccounts(next);
    },
    [server.url],
  );

  const setup = useCallback(
    async (name, email, password) => {
      const res = await request('POST', '/api/auth/setup', { name, email, password }, { cfg: { url: server.url, token: server.token } });
      try { if (res.user?.id) sessionStorage.setItem('nectar:welcome', res.user.id); } catch { /* optional */ }
      if (res.user) setSavedAccounts(upsertSavedAccount(server.url, res.user));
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
    async (token, code) => {
      const url = server.url || 'same-origin';
      const res = await request('POST', '/api/auth/link/redeem', { token, code }, { cfg: { url } });
      if (res.user) setSavedAccounts(upsertSavedAccount(url, res.user));
      setServerSettings({ url, token: res.token });
    },
    [server.url, setServerSettings],
  );

  const signOut = useCallback(async () => {
    // Alerts are this person's, so they stop on this device with them.
    await turnOff().catch(() => {});
    try {
      await api.post('/api/auth/logout');
    } catch {
      // Signing out locally is enough.
    }
    selectProperty(null);
    setServerSettings({ url: server.url, token: '' });
  }, [server.url, setServerSettings]);

  const updatePreferences = useCallback(async (patch) => {
    const res = await api.patch('/api/auth/preferences', patch);
    const nextPrefs = res?.preferences && typeof res.preferences === 'object' && !Array.isArray(res.preferences) ? res.preferences : {};
    setState((s) => {
      if (!s.me) return s;
      const uid = res?.user?.id || s.me.user?.id;
      writeCachedPrefs(uid, nextPrefs);
      return {
        ...s,
        me: {
          ...s.me,
          preferences: nextPrefs,
          user: s.me.user ? { ...s.me.user, ...(res?.user || {}), preferences: nextPrefs } : s.me.user,
        },
      };
    });
    return nextPrefs;
  }, []);

  const value = useMemo(() => {
    const visible = state.entities.filter((e) => !e.archived_at);
    const properties = (portfolio.data || []).filter((p) => visible.some((e) => e.id === p.entity_id));
    const property = properties.find((p) => p.id === propertyId) || null;
    const selected = visible.find((e) => e.id === (property?.entity_id || entityId)) || null;
    const serverKey = (server.url || '').trim();
    const accountsForServer = savedAccounts.filter((a) => a.url === serverKey);
    const userId = state.me?.user?.id;
    const preferences = state.me?.preferences || (state.status === 'ready' ? readCachedPrefs(userId) : {});
    const role = state.me?.isOwner ? 'owner' : state.me?.user?.role || 'member';
    const areas = state.me?.areas || [];
    const who = state.me ? { role, areas } : ['loading', 'error'].includes(state.status) ? lastWho() : null;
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
      accounts: people.data || [],
      role,
      // Works on every owner's records: an owner, or a manager inside the areas they have.
      isOwner: !!state.me && (state.me.isOwner || role === 'manager'),
      // The owner themselves. Settings, History, people and anything that reads across every area.
      isAdmin: !!state.me?.isOwner,
      // Does a manager have this area (src/lib/areas.js)? Everyone else always does: owners see it all, members by owner.
      can: (area) => role !== 'manager' || areas.includes(area),
      canOpen: (page) => !who || canOpenPage(who, page),
      canWrite: (id) => !!state.me && (state.me.isOwner || role === 'manager' || state.me.write.includes(id)),
      preferences,
      updatePreferences,
      savedAccounts: accountsForServer,
      removeSavedAccount,
      signIn,
      signInWithPasskey,
      switchAccount,
      signOut,
      setup,
      requestLink,
      redeemLink,
    };
  }, [state, load, portfolio.data, people.data, propertyId, entityId, server.url, savedAccounts, removeSavedAccount, setEntityId, updatePreferences, signIn, signInWithPasskey, switchAccount, signOut, setup, requestLink, redeemLink]);

  // What this person can't open, for the rule in index.css that turns a link to it into plain text.
  const without = !state.me || value.isAdmin ? '' : ['settings', ...AREA_IDS.filter((a) => !value.can(a))].join(' ');
  useEffect(() => {
    document.documentElement.dataset.without = without;
  }, [without]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}

/** Shows its children to an owner only, never to a manager: links to Settings, and the like. */
export const OwnerOnly = ({ children }) => (useSession().isAdmin ? children : null);

/** Query filter for the selected entity ({} for household). */
export function entityFilter(session) {
  return session.entityId === HOUSEHOLD ? {} : { entity_id: session.entityId };
}
