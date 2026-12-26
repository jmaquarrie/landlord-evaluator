// What the "Enrol in a one-shot" window lists (F-561).

/**
 * Your own recipes first, then the Marketplace. With a record, only recipes made for that kind, or for any.
 * @param {{ mine?: object[], market?: object[], search?: string, where?: 'all'|'mine'|'market', type?: string }} p
 */
export function chooserRows({ mine, market, search = '', where = 'all', type } = {}) {
  const fits = (kind) => !type || !kind || kind === type;
  const own = (mine || [])
    .filter((r) => r.enabled && !r.is_one_shot && !r.is_example && !r.agent_key_id && fits(r.attached_record_type))
    .map((r) => ({ from: 'mine', key: r.id, name: r.name, about: r.ai_summary?.text || r.description || 'No description yet.', trigger: r.trigger, steps: r.steps || [], words: '' }));
  const examples = (market || [])
    .filter((r) => fits(r.target))
    .map((r) => ({ from: 'market', key: r.key, name: r.name, about: r.description, setup: r.setup, trigger: r.trigger, steps: r.steps || [], words: [r.group, ...(r.tags || [])].join(' ') }));
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return [...(where === 'market' ? [] : own), ...(where === 'mine' ? [] : examples)].filter((r) => {
    const text = [r.name, r.about, r.words, ...r.steps.map((s) => s.name || s.label || '')].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** {{tags}} in plain words, with the record's own name where it is known. */
export function plainTags(text, target) {
  return String(text || '').replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, path) => {
    const parts = path.split('.');
    if (target?.name && /^(record|contact|property|inputs)\.(name|address|title)$/.test(path)) return target.name;
    if (parts[0] === 'steps') return 'the earlier result';
    return `the ${parts.at(-1).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').toLowerCase()}`;
  });
}
