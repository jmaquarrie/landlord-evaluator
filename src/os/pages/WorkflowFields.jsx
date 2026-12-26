import { Select, TextInput, Toggle } from '../../components/ui.jsx';
import { SOURCES, OPERATIONS } from '../../lib/workflowSteps.js';
import { ENROL_RECORD_TYPES } from '../../lib/recipeEnrolment.js';
import { api, useLoad } from '../api.js';
const choices = (values) => Object.entries(values).map(([value, label]) => ({ value, label }));
function Records({ cfg, set }) {
  const load = useLoad(() => api.get('/api/data-automation'), 'recipe-lists');
  return (
    <>
      <Select
        label="Record type"
        value={cfg.recordType || ''}
        onChange={(v) => {
          set('recordType', v);
          set('listId', '');
        }}
        options={[
          { value: '', label: 'Choose records' },
          ...ENROL_RECORD_TYPES.map((t) => ({ value: t.key, label: t.label })),
        ]}
      />
      <Select
        label="Smart list"
        value={cfg.listId || ''}
        onChange={(v) => set('listId', v)}
        options={[
          { value: '', label: 'All records (up to 100)' },
          ...(load.data?.rules || [])
            .filter((r) => r.kind === 'list' && r.record_type === cfg.recordType)
            .map((r) => ({ value: r.id, label: r.name })),
        ]}
      />
    </>
  );
}
const methods = {
  calculate: ['+', '-', '*', '/', '%'],
  aggregate: ['sum', 'count', 'min', 'max', 'average'],
  transform: ['trim', 'upper', 'lower'],
};
export default function WorkflowFields({ type, cfg, set }) {
  const field = (key, label, placeholder) => (
    <TextInput key={key} label={label} value={cfg[key]} placeholder={placeholder} onChange={(v) => set(key, v)} />
  );
  const sources = cfg.sources || [],
    op = cfg.operation;
  if (type === 'data.read')
    return (
      <>
        <p className="text-sm">
          Choose up to five sources to read together. Results are stored under this step’s output.value.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {Object.entries(SOURCES).map(([key, label]) => (
            <Toggle
              key={key}
              label={label}
              checked={sources.includes(key)}
              onChange={(v) => set('sources', v ? [...sources, key].slice(0, 5) : sources.filter((s) => s !== key))}
            />
          ))}
        </div>
        {sources.includes('records') && <Records cfg={cfg} set={set} />}
        {sources.includes('locations') && (
          <Toggle
            checked={cfg.allowPostcodes === true}
            label="Allow live lookups of viewing postcodes at postcodes.io"
            onChange={(v) => set('allowPostcodes', v)}
          />
        )}
        {sources.includes('stress') && (
          <>
            {field('rateRisePoints', 'Rate rise in percentage points')}
            {field('voidMonthsPerProperty', 'Empty months per home')}
            {field('rentDropPercent', 'Rent drop (%)')}
            {field('bigRepairGbp', 'Unexpected repair (£)')}
            <Toggle label="Include fixed rates" checked={cfg.stressFixed === true} onChange={(v) => set('stressFixed', v)} />
          </>
        )}
      </>
    );
  return (
    <>
      <Select
        label="Operation"
        value={op}
        options={choices(OPERATIONS)}
        onChange={(v) => {
          set('operation', v);
          set('method', methods[v]?.[0] || '');
        }}
      />
      {field('value', 'Value or previous step tag', '{{steps.evidence.output.value}}')}
      {methods[op] && (
        <Select
          label="Method"
          value={cfg.method}
          onChange={(v) => set('method', v)}
          options={methods[op].map((value) => ({ value, label: value }))}
        />
      )}
      {['calculate', 'compare', 'merge', 'classify'].includes(op) &&
        field('other', op === 'classify' ? 'Keywords, separated by commas' : 'Second value')}
      {['aggregate', 'duplicates'].includes(op) && field('field', 'Field in each row')}
      {op === 'compare' && (
        <Toggle label="Require numbers" checked={cfg.numericOnly === true} onChange={(v) => set('numericOnly', v)} />
      )}
      {op === 'document' && field('title', 'Report title')}
    </>
  );
}
