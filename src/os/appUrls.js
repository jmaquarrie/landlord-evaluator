// The addresses to show wherever a page gives one to copy: Settings > Domain when it is set, else the
// address this page was opened at. `machine` is for programs on the home network (Hermes, n8n).
import { apiBase, getServerConfig } from '../state/sync.js';
import { api, useLoad } from './api.js';

const opened = () => (apiBase(getServerConfig().url) || window.location.origin).replace(/\/$/, '');

export function useAppUrls() {
  const { data } = useLoad(() => api.get('/api/domain').catch(() => null), 'app-domain');
  return { app: data?.using || opened(), machine: data?.machine || opened(), set: Boolean(data?.address) };
}
