// What the "Enrol in a one-shot" window lists (F-561).

/**
 * Your own recipes first, then the Marketplace. With a record, only recipes made for that kind, or for any.
 * @param {{ mine?: object[], market?: object[], search?: string, where?: 'all'|'mine'|'market', type?: string }} p
 */
export function chooserRows({ mine, market, search = '', where = 'all', type } = {}) {
  const fits = (kind) => !type || !kind || kind === type;
  const own = (mine || [])
    .filter((r) => r.enabled && !r.is_one_shot && !r.is_example && !r.agent_key_id && fits(r.attached_record_type))
    .map((r) => ({ from: 'mine', key: r.id, name: r.name, about: r.ai_summary?.text || r.description || 'No description yet.', trigger: r.trigger, steps: r.steps || [], inputs: r.inputs || [], words: '' }));
  const examples = (market || [])
    .filter((r) => fits(r.target))
    .map((r) => ({ from: 'market', key: r.key, name: r.name, about: r.description, setup: r.setup, trigger: r.trigger, steps: r.steps || [], inputs: r.inputs || [], words: [r.group, ...(r.tags || [])].join(' ') }));
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return [...(where === 'market' ? [] : own), ...(where === 'mine' ? [] : examples)].filter((r) => {
    const text = [r.name, r.about, r.words, ...r.steps.map((s) => s.name || s.label || '')].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export const newAddress = (target, from) => `/recipes/new?once=${encodeURIComponent(target?.type || 'new')}${target?.id ? `&target=${encodeURIComponent(target.id)}` : ''}${from ? `&from=${encodeURIComponent(from)}` : ''}`;
