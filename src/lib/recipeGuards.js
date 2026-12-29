// What protects a recipe run, in plain words, and the score shown beside it.

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DEFAULT_HOURS = { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] };
const typeOf = (step) => ({ email: 'email.send', sms: 'sms.send', call: 'call.place', 'call.outbound': 'call.place' }[step?.type] || step?.type);

export function hoursText(hours) {
  const h = hours || DEFAULT_HOURS;
  const days = [...new Set((h.days || DEFAULT_HOURS.days).map((d) => (Number(d) === 0 ? 7 : Number(d))))].sort((a, b) => a - b);
  const run = days.length > 2 && days.every((d, i) => d === days[0] + i);
  const text = days.length === 7 ? 'every day' : run ? `${DAYS[days[0] - 1]}–${DAYS[days.at(-1) - 1]}` : days.map((d) => DAYS[d - 1]).join(', ');
  return `${h.start}–${h.end}, ${text}`;
}

/** When this recipe may call: the hours in Settings, narrowed by its own if it has them. */
export function callHoursText(settings, limits) {
  const own = limits?.callHours ? hoursText([limits.callHours].flat()[0]) : null;
  const general = settings?.callAnyTime ? null : hoursText(settings?.callHours);
  if (own && general) return `${own}, and within ${general}`;
  return own || general || 'Any time';
}

/** What the server found, or this page's own check of the steps where the server found nothing. */
export function mergeChecks(server, local) {
  const list = (kind) => {
    const found = (server?.[kind] || []).map((e) => (typeof e === 'string' ? { message: e } : e));
    return found.length ? found : local?.[kind] || [];
  };
  const errors = list('errors');
  return { valid: server?.valid ?? errors.length === 0, errors, warnings: list('warnings'), unguardedCommitStepId: server?.unguardedCommitStepId || local?.unguardedCommitStepId };
}

export function safetyScore(validation) {
  return Math.max(50, 100 - (validation?.errors?.length || 0) * 20 - (validation?.warnings?.length || 0) * 10);
}

/** The guards that apply to this recipe: [{ label, value, detail, icon, look? }]. Only what its steps can do is listed. `look` is worth a second look. */
export function recipeGuards(recipe, { settings = {}, limits = recipe?.limits } = {}) {
  const steps = recipe?.steps || [];
  const has = (type) => steps.some((s) => typeOf(s) === type);
  const auto = steps.some((s) => typeOf(s) === 'email.send' && s.config?.channel === 'auto');
  const calls = has('call.place') || auto;
  const sends = calls || has('email.send') || has('sms.send');
  const approvals = steps.filter((s) => s.type === 'approval.ask').length;
  const cap = [limits?.maxCallsPerRun ?? 5, settings.defaultMaxCallsPerRun].filter((n) => Number(n) > 0);
  const minutes = [limits?.maxCallMinutes ?? 8, settings.defaultMaxCallMinutes].filter((n) => Number(n) > 0);
  const spend = Number(limits?.maxSpendGBP || 0);
  const hours = callHoursText(settings, limits);
  const days = limits?.expiresAfterDays ?? 14;
  return [
    { label: 'Your approval', icon: 'check', look: sends && Boolean(recipe?.send_override), value: recipe?.send_override && sends ? 'Sends without asking' : approvals ? `Asked ${approvals === 1 ? 'once' : `${approvals} times`}` : sends ? 'Before each message' : 'Not needed', detail: approvals ? `Stops at ${approvals} step${approvals === 1 ? '' : 's'} until you say yes.` : (sends ? 'No question step. Settings › Message approval says which messages wait for you.' : 'Nothing in it needs your answer.') },
    { label: 'Time to stop it', icon: 'clock', value: '20 seconds', detail: 'Each action waits 20 seconds first, with buttons to pause, skip or cancel.' },
    sends && { label: 'Who it can contact', icon: 'people', value: 'People you picked', detail: 'Only the attached record, people you picked, or contacts it finds in NectarOS.' },
    calls && { label: 'Call hours', icon: 'calendar', look: hours === 'Any time', value: hours.split(', and within')[0], detail: `${hours}${hours === 'Any time' ? '. The hours are off in Settings.' : ', UK time. Later calls wait for the hours to open.'}` },
    calls && { label: 'Call limits', icon: 'phone', value: `${Math.min(...cap)} × ${Math.min(...minutes)} min`, detail: `Up to ${Math.min(...cap)} call${Math.min(...cap) === 1 ? '' : 's'}, ${Math.min(...minutes)} minutes each. Do-not-call contacts are skipped.` },
    calls && { label: 'What the caller says', icon: 'ai', value: 'Says it is an AI', detail: 'It says it is an AI and may be recording. It never takes or gives card or bank details.' },
    { label: 'Money', icon: 'money', value: spend > 0 ? `Up to £${spend}` : 'None', detail: `${spend > 0 ? `Up to £${spend}.` : 'No spending.'} ${limits?.mayCommit ? 'It may agree a booking once you approve.' : 'It cannot agree a price or booking.'}` },
    { label: 'Stops by itself', icon: 'shield', value: `After ${days} day${days === 1 ? '' : 's'}`, detail: `After ${days} day${days === 1 ? '' : 's'}, or at once if you pause all automations.` },
  ].filter(Boolean);
}

/** The steps added below the ones a finished one shot has already run, or none. */
export function stepsToContinue(steps, ranSteps) {
  const had = new Set((ranSteps || []).map((s) => s.id));
  const last = (steps || []).reduce((at, s, i) => (had.has(s.id) ? i : at), -1);
  return (steps || []).slice(last + 1);
}
