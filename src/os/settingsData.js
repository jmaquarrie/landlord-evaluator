import { api, useLoad } from './api.js';
import { useSession } from './session.jsx';
import { getServerConfig } from '../state/sync.js';

// Reuse the app's request coalescing and live updates. Keep snapshots in memory
// only, with explicit user and host boundaries even for cookie-based sign-in.
export function useSettingsRead(resource, loader) {
  const session = useSession();
  const key = JSON.stringify(['settings', getServerConfig().url, session.me?.user?.id, session.role, resource]);
  return useLoad(loader, key, { remember: Boolean(session.isAdmin && session.me?.user?.id) });
}

export function useSharedSettings() {
  return useSettingsRead('config', () => api.get('/api/config/settings'));
}

export function saveSetting(key, previous, value) {
  return api.put('/api/config/settings/' + encodeURIComponent(key), { value, previous: previous ?? null });
}
