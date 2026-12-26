const NUMERIC = ['number', 'currency', 'percent'];

/** Put a field on the Y-axis: added up if it is a number, counted if not. Press it again to go back to counting records (F-572). */
export function withMeasure(config, field) {
  const first = config.metrics?.[0];
  const already = first?.field === field.key && !(field.key === 'id');
  const metric = already ? { field: 'id', agg: 'count', label: '' } : { field: field.key, agg: NUMERIC.includes(field.type) ? 'sum' : 'count', label: '' };
  return { ...config, metrics: [metric, ...(config.metrics || []).slice(1).filter((m) => m.field !== field.key)] };
}
