// The report builder's one sentence. Each blank is a menu; everything else about a report is under All settings.
import { Picker, TextButton, IconButton, Input } from '../../components/ui.jsx';
import { CHART_WORDS, measureOptions, midSentence, readMeasure, setChart, setMeasure } from '../../lib/reportSentence.js';

const NO_VALUE = ['is_empty', 'is_not_empty', 'is_true', 'is_false', 'has_passed'];
const NUMERIC = ['number', 'currency', 'percent'];

/** Options in their groups, as `Select` has them. */
function Options({ options }) {
  const groups = [...new Set(options.map((o) => o.group || ''))];
  return groups.map((g) => {
    const items = options.filter((o) => (o.group || '') === g).map((o) => <option key={o.value} value={o.value}>{o.label}</option>);
    return g ? <optgroup key={g} label={g}>{items}</optgroup> : items;
  });
}

const Blank = ({ label, value, options, onChange }) => (
  <Picker aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="max-w-full font-medium [field-sizing:content] sm:max-w-[18rem]"><Options options={options} /></Picker>
);

const optionsFor = (fields) => fields.filter((f) => f.key !== 'id').map((f) => ({ value: f.key, label: midSentence(f.label), group: f.group }));

export default function ReportSentence({ schema, object, objects, config, onObject, onConfig, onAddFilter, onFilter, onRemoveFilter }) {
  const fields = object?.fields || [];
  const byKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  const set = (patch) => onConfig({ ...config, ...patch });
  const type = config.chartType;
  const grouped = type !== 'table' && type !== 'kpi';
  const fieldOptions = optionsFor(fields);
  const more = grouped || type === 'kpi' ? (config.metrics || []).length - 1 : 0;
  const buckets = (key, value) => byKey[value]?.type === 'date' && (
    <Blank label={key === 'dateBucket' ? 'Group dates by' : 'Split dates by'} value={config[key] || 'month'} onChange={(v) => set({ [key]: v })}
      options={(schema.dateBuckets || []).map((b) => ({ value: b.id, label: b.id === 'none' ? 'as they are' : `each ${b.label.toLowerCase()}` }))} />
  );
  return (
    <section aria-label="What this report shows" className="panel space-y-2 p-3 sm:p-4">
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">
        <span>Show</span>
        {type !== 'table' && <><span>the</span>
          <Blank label="Measure" value={readMeasure(config)} options={measureOptions(fields, config)} onChange={(v) => onConfig(setMeasure(config, v))} />
          {more > 0 && <span className="text-muted">and {more} more {more === 1 ? 'figure' : 'figures'}</span>}
          <span>of</span></>}
        <Blank label="Records" value={object?.id} options={objects.map((o) => ({ value: o.id, label: midSentence(o.label), group: o.group }))} onChange={onObject} />
        {grouped && <><span>by</span>
          <Blank label="Group by" value={config.groupBy || ''} options={[{ value: '', label: 'nothing, one total' }, ...fieldOptions]}
            onChange={(v) => set({ groupBy: v || null, ...(byKey[v]?.type === 'date' && { dateBucket: 'month', sortBy: 'dimension', sortDir: 'asc' }) })} />
          {buckets('dateBucket', config.groupBy)}</>}
        {grouped && type !== 'donut' && config.groupBy && <><span>split by</span>
          <Blank label="Split by" value={config.breakDownBy || ''} options={[{ value: '', label: 'nothing' }, ...fieldOptions.filter((f) => f.value !== config.groupBy)]} onChange={(v) => set({ breakDownBy: v || null })} />
          {buckets('breakDownBucket', config.breakDownBy)}</>}
        <span>for</span>
        <DatesBlank schema={schema} dates={config.dateRange} onChange={(dateRange) => set({ dateRange })} />
        <span>as</span>
        <Blank label="Shown as" value={type} options={Object.entries(CHART_WORDS).map(([value, label]) => ({ value, label }))} onChange={(v) => onConfig(setChart(config, v, object?.defaultDate))} />
      </div>
      <Rules schema={schema} object={object} filters={config.filters} onAdd={() => onAddFilter()} onChange={onFilter} onRemove={onRemoveFilter} />
    </section>
  );
}

/** Which dates it covers, and the two days when they are your own. */
export function DatesBlank({ schema, dates = {}, onChange }) {
  return (
    <>
      <Blank label="Dates" value={dates.preset || 'all_time'} options={(schema.datePresets || []).map((p) => ({ value: p.id, label: p.id === 'custom' ? 'dates I choose' : midSentence(p.label) }))}
        onChange={(preset) => onChange({ ...dates, preset })} />
      {dates.preset === 'custom' && <>
        <Input type="date" aria-label="From" value={dates.from || ''} onChange={(e) => onChange({ ...dates, from: e.target.value })} />
        <span>to</span>
        <Input type="date" aria-label="To" value={dates.to || ''} onChange={(e) => onChange({ ...dates, to: e.target.value })} /></>}
    </>
  );
}

/** Every "only where" line, and the link that adds one. */
export function Rules({ schema, object, filters = [], onAdd, onChange, onRemove }) {
  const fields = object?.fields || [];
  const byKey = Object.fromEntries(fields.map((f) => [f.key, f]));
  return (
    <>
      {filters.map((filter, i) => (
        <Rule key={i} n={i + 1} filter={filter} field={byKey[filter.field]} operators={schema.operators || {}} fieldOptions={optionsFor(fields)} onChange={(patch) => onChange(i, patch)} onRemove={() => onRemove(i)} />
      ))}
      <TextButton onClick={onAdd}>{filters.length ? 'And only where…' : 'Only where…'}</TextButton>
    </>
  );
}

/** One "only where" rule, which every record must match. */
function Rule({ n, filter, field, operators, fieldOptions, onChange, onRemove }) {
  const type = field?.type || 'text';
  const kind = type === 'date' ? 'date' : NUMERIC.includes(type) ? 'number' : 'text';
  const box = (key, label) => <Input type={kind} aria-label={`Filter ${n} ${label}`} placeholder={filter.op === 'in' ? 'One, two, three' : undefined} value={filter[key] ?? ''} onChange={(e) => onChange({ [key]: e.target.value })} className="min-w-0 sm:w-44" />;
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm">
      <span>{n > 1 ? 'and' : 'only where'}</span>
      <Blank label={`Filter ${n} field`} value={filter.field} options={fieldOptions} onChange={(v) => onChange({ field: v })} />
      <Blank label={`Filter ${n} rule`} value={filter.op} options={(operators[type] || operators.text || []).map((o) => ({ value: o.id, label: o.label }))} onChange={(v) => onChange({ op: v })} />
      {!NO_VALUE.includes(filter.op) && (field?.options?.length && filter.op !== 'in'
        ? <Blank label={`Filter ${n} value`} value={filter.value ?? ''} options={[{ value: '', label: 'choose…' }, ...field.options]} onChange={(v) => onChange({ value: v })} />
        : filter.op === 'between' ? <>{box('value', 'from')}<span>and</span>{box('valueTo', 'to')}</> : box('value', 'value'))}
      <IconButton icon="close" label={`Remove filter ${n}`} onClick={onRemove} />
    </div>
  );
}
