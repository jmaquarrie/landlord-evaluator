import { filterSummary } from './research.js';
/** A run's log as plain text, to paste into a message or a bug report. */
export function logText(run) {
  const setup = Object.entries(run.setup || {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`);
  const sites = (run.report?.sites || []).flatMap((s) => [
    `${s.site}: ${s.error || ((s.checked ?? 0) + ' read, ' + (s.filtered ?? 0) + ' filtered out, ' + (s.added ?? 0) + ' new')}`,
    ...(s.timeoutMinutes ? ['  Limit ' + s.timeoutMinutes + ' min'] : []),
    ...(filterSummary(s) ? ['  Filters: ' + filterSummary(s)] : []),
    ...(s.diagnostic ? [`  ${JSON.stringify(s.diagnostic)}`] : []),
    ...(s.reply ? [`  answer: ${s.reply}`] : []),
  ]);
  const lines = (run.log || []).flatMap((l) => [
    `${l.at} ${l.level}${l.site ? ` ${l.site}` : ''} ${l.text}${l.times > 1 ? ` (${l.times} times)` : ''}`,
    ...(l.more || []).map((m) => `    ${m}`),
  ]);
  return [`${run.search}: ${run.status}`, `run ${run.id}, ${run.trigger}, version ${run.version}`, `started ${run.started_at}, finished ${run.finished_at || 'not finished'}`,
    ...(run.report?.error ? [`error: ${run.report.error}`] : []), ...setup, '', ...sites, '', ...lines].join('\n').trim();
}
