// A report as one sentence: "Show the total asking price of deals by stage, for all time, as a bar chart."
// These turn a report's settings into the words you pick from, and what you pick back into settings.
const NUMERIC = ['number', 'currency', 'percent'];

/** A label inside a sentence: "Asking price" is "asking price", but "EPC rating" stays as it is. */
export const midSentence = (label) => (/^[A-Z][a-z]/.test(label || '') ? label[0].toLowerCase() + label.slice(1) : label || '');

export const CHART_WORDS = {
  bar: 'a bar chart', hbar: 'a sideways bar chart', stacked_bar: 'a stacked bar chart', line: 'a line chart', area: 'an area chart',
  donut: 'a donut', kpi: 'plain figures', table: 'a list', pivot: 'a table of figures',
};

const HOW = { count: 'number of', sum: 'total', avg: 'average', min: 'lowest', max: 'highest', count_distinct: 'number of different' };
const words = (agg, field) => (agg === 'count' && (!field || field.key === 'id') ? 'number' : `${HOW[agg] || agg} ${midSentence(field?.label)}`);

export const readMeasure = (config) => `${config.metrics?.[0]?.agg || 'count'}:${config.metrics?.[0]?.field || 'id'}`;

/** What can be measured: how many, then each number added up or averaged. One set elsewhere, such as a highest, is listed too. */
export function measureOptions(fields, config) {
  const numbers = fields.filter((f) => NUMERIC.includes(f.type));
  const all = [
    { value: 'count:id', label: 'number' },
    ...['sum', 'avg'].flatMap((agg) => numbers.map((f) => ({ value: `${agg}:${f.key}`, label: words(agg, f), group: agg === 'sum' ? 'Added up' : 'Average' }))),
  ];
  const now = readMeasure(config);
  if (all.some((o) => o.value === now)) return all;
  const { agg, field } = config.metrics[0];
  return [{ value: now, label: words(agg, fields.find((f) => f.key === field)) }, ...all];
}

/** The settings with the first figure changed. Any others stay. */
export function setMeasure(config, value) {
  const [agg, field] = [value.slice(0, value.indexOf(':')), value.slice(value.indexOf(':') + 1)];
  return { ...config, metrics: [{ field, agg, label: '' }, ...(config.metrics || []).slice(1)] };
}

/** The settings with another way of showing it, sorted by something that shape has. */
export function setChart(config, chartType, defaultDate) {
  const patch = { chartType };
  if (chartType === 'table' && config.sortBy?.startsWith('metric_')) patch.sortBy = defaultDate || 'id';
  if (chartType !== 'table' && config.chartType === 'table') patch.sortBy = 'metric_0';
  return { ...config, ...patch };
}

/** A name for a report nobody has named: "Deals by stage", "Total balance of loans by lender". */
export function suggestName(config, object) {
  const fields = object?.fields || [];
  const things = object?.label || 'Records';
  if (config.chartType === 'table') return things;
  const { agg = 'count', field = 'id' } = config.metrics?.[0] || {};
  const what = agg === 'count' && field === 'id' ? things : `${words(agg, fields.find((f) => f.key === field))} of ${midSentence(things)}`;
  const by = config.chartType === 'kpi' ? null : fields.find((f) => f.key === config.groupBy);
  const group = by && (by.type === 'date' && config.dateBucket && config.dateBucket !== 'none' ? config.dateBucket : midSentence(by.label));
  const name = group ? `${what} by ${group}` : what;
  return (name[0].toUpperCase() + name.slice(1)).slice(0, 120);
}
