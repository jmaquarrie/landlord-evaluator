/** A setting's or list's key as words: 'cost_categories' is 'Cost categories'. */
export const plainKey = (key) => { const t = key.replace(/_/g, ' '); return t[0].toUpperCase() + t.slice(1); };
