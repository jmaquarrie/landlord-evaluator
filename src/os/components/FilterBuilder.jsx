// Attio-style operator filter rule builder rendered inside ListBar's Filter popover.
import { Glyph, IconButton, Input, Picker, Segmented, TextButton } from '../../components/ui.jsx';
import { OPERATORS_BY_TYPE, UNARY_OPERATORS } from '../../lib/filterEngine.js';

export const EMPTY_RULE_FILTER = { logic: 'and', rules: [] };

export default function FilterBuilder({ fields = [], value, onChange, bordered = true }) {
  const logic = value?.logic === 'or' ? 'or' : 'and';
  const rules = Array.isArray(value?.rules) ? value.rules : [];
  if (!fields.length) return null;

  const fieldByKey = new Map(fields.map((f) => [f.key, f]));
  const emit = (next) => onChange?.({ logic: next.logic ?? logic, rules: next.rules ?? rules });

  const addRule = () => {
    const first = fields[0];
    const ops = OPERATORS_BY_TYPE[first.type || 'text'] || OPERATORS_BY_TYPE.text;
    emit({ rules: [...rules, { field: first.key, op: ops[0].value, value: '' }] });
  };

  const updateRule = (idx, patch) => {
    const next = rules.map((r, i) => {
      if (i !== idx) return r;
      const merged = { ...r, ...patch };
      if (patch.field && patch.field !== r.field) {
        const nextField = fieldByKey.get(patch.field);
        const nextOps = OPERATORS_BY_TYPE[nextField?.type || 'text'] || OPERATORS_BY_TYPE.text;
        merged.op = nextOps[0].value;
        merged.value = nextField?.type === 'boolean' ? 'true' : '';
      }
      if (UNARY_OPERATORS.has(merged.op)) merged.value = '';
      return merged;
    });
    emit({ rules: next });
  };

  const removeRule = (idx) => {
    emit({ rules: rules.filter((_, i) => i !== idx) });
  };

  return (
    <div className={bordered ? 'space-y-2 border-t border-line pt-2.5' : 'space-y-2'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted">Rules</span>
        {rules.length > 1 && (
          <Segmented
            label="Match rules"
            value={logic}
            onChange={(next) => emit({ logic: next })}
            options={[{ value: 'and', label: 'All' }, { value: 'or', label: 'Any' }]}
          />
        )}
      </div>

      {rules.map((rule, idx) => {
        const field = fieldByKey.get(rule.field) || fields[0];
        const type = field?.type || 'text';
        const ops = OPERATORS_BY_TYPE[type] || OPERATORS_BY_TYPE.text;
        const unary = UNARY_OPERATORS.has(rule.op);

        return (
          <div key={`${idx}-${rule.field}`} className="flex flex-wrap items-center gap-1.5 sm:flex-nowrap">
            <Picker
              aria-label={`Filter rule ${idx + 1} field`}
              value={rule.field}
              onChange={(e) => updateRule(idx, { field: e.target.value })}
              className="min-w-[110px] flex-1"
            >
              {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </Picker>
            <Picker
              aria-label={`Filter rule ${idx + 1} operator`}
              value={rule.op}
              onChange={(e) => updateRule(idx, { op: e.target.value })}
              className="min-w-[110px] flex-1"
            >
              {ops.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Picker>
            {!unary && (
              type === 'select' ? (
                <Picker
                  aria-label={`Filter rule ${idx + 1} value`}
                  value={rule.value ?? ''}
                  onChange={(e) => updateRule(idx, { value: e.target.value })}
                  className="min-w-[110px] flex-1"
                >
                  <option value="">Choose…</option>
                  {(field.options || []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Picker>
              ) : type === 'boolean' ? (
                <Picker
                  aria-label={`Filter rule ${idx + 1} value`}
                  value={String(rule.value || 'true')}
                  onChange={(e) => updateRule(idx, { value: e.target.value })}
                  className="min-w-[110px] flex-1"
                >
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </Picker>
              ) : (
                <Input
                  aria-label={`Filter rule ${idx + 1} value`}
                  type={type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'}
                  value={rule.value ?? ''}
                  placeholder="Value"
                  onChange={(e) => updateRule(idx, { value: e.target.value })}
                  className="min-w-[110px] flex-1"
                />
              )
            )}
            <IconButton icon="close" label={`Remove filter rule ${idx + 1}`} onClick={() => removeRule(idx)} className="shrink-0" />
          </div>
        );
      })}

      <TextButton onClick={addRule} className="inline-flex items-center gap-1">
        <Glyph name="add" className="!h-3.5 !w-3.5" />
        Add filter rule
      </TextButton>
    </div>
  );
}
