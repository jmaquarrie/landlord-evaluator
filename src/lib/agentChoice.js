// Function-specific fallbacks shared by the AI router and settings preview.
export function assignedAgent(defaults, role) {
  const pick = (key) => (typeof defaults[key] === 'string' && defaults[key].trim() ? defaults[key].trim() : null);
  if (role) {
    const direct = pick(role);
    if (direct) return direct;
    const parent = {
      recipe_email: 'recipes_builder',
      recipe_review: 'recipes',
      call_next: 'calls',
      email: 'email_drafts',
      listing_contact: 'research',
      invoice: 'finance',
      weekly: 'finance',
      strategy: 'finance',
      record_summary: 'chat',
    }[role];
    if (parent && pick(parent)) return pick(parent);
    if (['recipe_email', 'recipes_builder', 'call_next'].includes(role) && pick('recipes')) return pick('recipes');
    if (role === 'email' && pick('email_sync')) return pick('email_sync');
    if (role === 'calls' && pick('recipes')) return pick('recipes');
    if (role === 'email_drafts' && pick('email_sync')) return pick('email_sync');
    if (role === 'deals' && pick('research')) return pick('research');
    if (role === 'research' && pick('deals')) return pick('deals');
  }
  return null;
}

export function agentChoice(settings, role) {
  const defaults = settings.agent_defaults || {};
  return (
    assignedAgent(defaults, role) ||
    (['email_sync', 'email_drafts'].includes(role) && settings.email?.agent) ||
    assignedAgent(defaults, 'chat') ||
    settings.hermes_chat?.agent ||
    null
  );
}

// Match explicit owner instructions only, never attached or retrieved evidence.
export function maestroRole(text) {
  const rules = [
    ['recipes_builder', /\b(build|create|design|edit|update|set up)\b.{0,45}\b(recipe|automation|sequence)s?\b/i],
    ['email_drafts', /\b(draft|compose|write)\b.{0,35}\b(email|reply|letter)s?\b/i],
    ['finance', /\b(profit and loss|p&l|net yield|cash flow|return on equity|investment performance)\b/i],
    ['research', /\b(research|find|search for)\b.{0,45}\b(listings?|properties|deals?|opportunities)\b/i],
  ];
  const matches = rules.filter(([, pattern]) => pattern.test(text));
  return matches.length === 1 ? matches[0][0] : null;
}
