// Small helpers the Today screen shares with the bigger pages. They live here, not in the
// pages, so opening Today doesn't download the Projects, Property and Growth pages (and the
// chart and map libraries they pull in).
import { useStore } from '../state/store.jsx';
import { api, useLoad } from './api.js';
import { fixedTermsApply } from '../lib/rentalLaw.js';
import { dayMonth, daysUntil, dueTone, todayIso } from './format.js';

export function projectProgress(tasks) {
  const total = tasks.length;
  const done = tasks.filter((t) => t.done_at).length;
  const open = tasks.filter((t) => !t.done_at).sort((a, b) => (a.due_on || '9').localeCompare(b.due_on || '9'));
  const next = open.find(t=>!(t.depends_on||[]).some(id=>open.some(d=>d.id===id))) || open[0] || null;
  const late = open.filter((t) => t.due_on && daysUntil(t.due_on) < 0);
  const behind = late.length ? Math.max(...late.map((t) => -daysUntil(t.due_on))) : 0;
  return { total, done, next, late: late.length, behind, stage: next?.stage ?? (total ? 'Complete' : '—') };
}

// Tenancy summary. The letting agent runs the tenancy; this is your record of it, used to check
// rent on statements and to remind you before the fixed term ends.
export function tenancyFlags(t, alerts = {}, nation = null) {
  const flags = [];
  if (t.status === 'ended') return flags;
  const protectDays = alerts.depositProtectDays ?? 30;
  if (Number(t.deposit) > 0 && !t.deposit_protected_on) {
    flags.push({ tone: t.start_on && -daysUntil(t.start_on) > protectDays ? 'danger' : 'warning', text: 'Deposit protection not recorded' });
  }
  if (Number(t.deposit) > 0 && !t.prescribed_info_on) flags.push({ tone: 'warning', text: 'Prescribed information date not recorded' });
  if (t.fixed_term_end && t.status === 'current' && fixedTermsApply(nation, todayIso()) && daysUntil(t.fixed_term_end) <= (alerts.fixedTermEndingDays ?? 60)) {
    flags.push({ tone: dueTone(t.fixed_term_end, 30), text: `Fixed term ${daysUntil(t.fixed_term_end) < 0 ? 'ended' : 'ends'} ${dayMonth(t.fixed_term_end)}: renew, go periodic or review the rent` });
  }
  return flags;
}

export function useDealReport(path, query = {}) {
  const { server, syncNow } = useStore();
  const connected = Boolean(server.lastSync);
  return useLoad(async () => {
    if (connected) await syncNow(false);
    return api.get(path, query);
  }, JSON.stringify([path, query, connected]));
}
