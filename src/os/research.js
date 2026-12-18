import { useEffect } from 'react';
import { api, useLoad } from './api.js';

export const whenResearch = (time) =>
  time
    ? new Date(time).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';
export const siteName = (site) => {
  try {
    return new URL(site).hostname.replace(/^www\./, '');
  } catch {
    return site;
  }
};
export const intervalUnits = [
  ['week', 10080],
  ['day', 1440],
  ['hour', 60],
  ['minute', 1],
];
export const intervalParts = (minutes) => {
  const [unit, multiplier] = intervalUnits.find(([, factor]) => minutes % factor === 0);
  return { unit, count: minutes / multiplier };
};
export const intervalText = (minutes) => {
  const { count, unit } = intervalParts(minutes);
  return 'Every ' + (count === 1 ? unit : count + ' ' + unit + 's');
};

export function useResearch(active = true) {
  const state = useLoad(() => (active ? api.get('/api/research') : Promise.resolve(null)), active);
  const running = state.data?.jobs.some((j) => j.running_id);
  const scheduled = state.data?.jobs.some((j) => j.enabled);
  useEffect(() => {
    if (!active || (!running && !scheduled)) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') state.reload();
    };
    const timer = setInterval(refresh, running ? 3500 : 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [active, state.reload, running, scheduled]);
  return state;
}

export function useResearchSummary(active) {
  const summary = useLoad(() => (active ? api.get('/api/research', { summary: true }) : Promise.resolve(null)), active);
  const { running, scheduled } = summary.data || {};
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') summary.reload();
    };
    const timer = running || scheduled ? setInterval(refresh, running ? 3500 : 60000) : null;
    window.addEventListener('nectar:inbox', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('nectar:inbox', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [active, running, scheduled, summary.reload]);
  return summary;
}
