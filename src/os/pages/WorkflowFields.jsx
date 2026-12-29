import { Button, Notice, Select, Toggle } from '../../components/ui.jsx';
import { SOURCES, OPERATIONS } from '../../lib/workflowSteps.js';
import { ENROL_RECORD_TYPES } from '../../lib/recipeEnrolment.js';
import { api, useLoad } from '../api.js';
import DetailField from '../components/DetailField.jsx';
const choices = (values) => Object.entries(values).map(([value, label]) => ({ value, label }));
function Records({ cfg, set }) {
  const load = useLoad(() => api.get('/api/data-automation'), 'recipe-lists');
  return (
    <>
      {load.error && (
        <Notice tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>Could not load saved lists: {load.error.message || 'server error'}.</span>
            <Button onClick={load.reload}>Try again</Button>
          </div>
        </Notice>
      )}
      <Select
        label="Which records?"
        value={cfg.recordType || ''}
        onChange={(v) => {
          set('recordType', v);
          set('listId', '');
        }}
        options={[
          { value: '', label: 'Choose one' },
          ...ENROL_RECORD_TYPES.map((t) => ({ value: t.key, label: t.label })),
        ]}
      />
      <Select
        label="From which list?"
        value={cfg.listId || ''}
        onChange={(v) => set('listId', v)}
        options={[
          { value: '', label: 'All of them (up to 100)' },
          ...(load.data?.rules || [])
            .filter((r) => r.kind === 'list' && r.record_type === cfg.recordType)
            .map((r) => ({ value: r.id, label: r.name })),
        ]}
      />
    </>
  );
}
const METHOD_WORDS = { '+': 'Add', '-': 'Take away', '*': 'Multiply', '/': 'Divide', '%': 'What is left over after dividing', sum: 'Total', count: 'How many', min: 'Smallest', max: 'Biggest', average: 'Average', trim: 'Remove extra spaces', upper: 'All capitals', lower: 'All small letters' };
const methods = {
  calculate: ['+', '-', '*', '/', '%'],
  aggregate: ['sum', 'count', 'min', 'max', 'average'],
  transform: ['trim', 'upper', 'lower'],
};
export default function WorkflowFields({ type, cfg, set }) {
  const field = (key, label, placeholder) => (
    <DetailField key={key} label={label} value={cfg[key]} placeholder={placeholder} onChange={(v) => set(key, v)} />
  );
  const sources = cfg.sources || [],
    op = cfg.operation;
  if (type === 'data.read')
    return (
      <>
        <p className="text-sm">
          Pick up to five. A later step, such as Ask AI, can then use what was found.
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
            label="Look up postcodes at postcodes.io"
            onChange={(v) => set('allowPostcodes', v)}
          />
        )}
        {sources.includes('stress') && (
          <>
            {field('rateRisePoints', 'Interest rates go up by (%)')}
            {field('voidMonthsPerProperty', 'Months each home is empty')}
            {field('rentDropPercent', 'Rent goes down by (%)')}
            {field('bigRepairGbp', 'A surprise repair costs (£)')}
            <Toggle label="Raise fixed rates too" checked={cfg.stressFixed === true} onChange={(v) => set('stressFixed', v)} />
          </>
        )}
      </>
    );
  return (
    <>
      <Select
        label="What should it do?"
        value={op}
        options={choices(OPERATIONS)}
        onChange={(v) => {
          set('operation', v);
          set('method', methods[v]?.[0] || '');
        }}
      />
      {field('value', 'What should it use?', 'Type something, or add a detail from an earlier step')}
      {methods[op] && (
        <Select
          label="How?"
          value={cfg.method}
          onChange={(v) => set('method', v)}
          options={methods[op].map((value) => ({ value, label: METHOD_WORDS[value] }))}
        />
      )}
      {['calculate', 'compare', 'merge', 'classify'].includes(op) &&
        field('other', op === 'classify' ? 'Keywords, with commas between them' : 'And the second one')}
      {['aggregate', 'duplicates'].includes(op) && field('field', 'Which part of each item?')}
      {op === 'compare' && (
        <Toggle label="Only compare numbers" checked={cfg.numericOnly === true} onChange={(v) => set('numericOnly', v)} />
      )}
      {op === 'document' && field('title', 'Title of the report')}
    </>
  );
}
