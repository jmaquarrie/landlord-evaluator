import { describe, expect, it } from 'vitest';
import { OBJECT_STEP_PRESETS, objectLabelFor, objectStepPresetsFor } from './recipeObjectSteps.js';
import { buildTemplateVariableGroups, normalizeObjectKey, objectPropertyDefs } from './recipeTags.js';

const SUPPORTED_TYPES = new Set(['record.update', 'record.create', 'record.associate', 'task.add', 'log', 'file.save', 'calendar.add', 'webhook.send']);

describe('object-specific recipe steps', () => {
  it('maps every preset to a real supported backend step type', () => {
    for (const [obj, presets] of Object.entries(OBJECT_STEP_PRESETS)) {
      expect(presets.length).toBeGreaterThan(0);
      for (const preset of presets) {
        expect(SUPPORTED_TYPES.has(preset.type), `${obj}:${preset.label} uses ${preset.type}`).toBe(true);
        expect(preset.label).toBeTruthy();
        expect(preset.description).toBeTruthy();
      }
    }
  });

  it('normalises plural object names when looking up presets and labels', () => {
    expect(objectStepPresetsFor('projects').some((p) => p.type === 'task.add')).toBe(true);
    expect(objectStepPresetsFor('deals').some((p) => p.label.toLowerCase().includes('stage'))).toBe(true);
    expect(objectLabelFor('properties')).toBe('Property');
    expect(objectStepPresetsFor('unknown_thing')).toEqual([]);
  });
});

describe('filterable template variable groups', () => {
  const customFields = [
    { record_type: 'contact', key: 'preferred_area', label: 'Preferred area', archived: false },
    { record_type: 'properties', key: 'epc_target', label: 'EPC target', archived: false },
    { record_type: 'contact', key: 'old_field', label: 'Old field', archived: true },
  ];

  it('orders attached and linked objects first for one-shots and includes custom properties', () => {
    const groups = buildTemplateVariableGroups({
      recordType: 'project',
      customFields,
      isOneShot: true,
      attachedRecord: { id: 'p1', custom: { contractor_ref: 'REF-9' } },
      earlierSteps: [{ id: 'email_1', name: 'Send intro' }],
    });
    expect(groups.map((g) => g.id).slice(0, 5)).toEqual(['common', 'steps', 'project', 'property', 'deal']);
    const projectTokens = groups.find((g) => g.id === 'project').items.map((i) => i.token);
    expect(projectTokens).toContain('{{project.custom.contractor_ref}}');
    const contactTokens = groups.find((g) => g.id === 'contact').items.map((i) => i.token);
    expect(contactTokens).toContain('{{contact.custom.preferred_area}}');
    expect(contactTokens).not.toContain('{{contact.custom.old_field}}');
    const propTokens = groups.find((g) => g.id === 'property').items.map((i) => i.token);
    expect(propTokens).toContain('{{property.custom.epc_target}}');
  });

  it('exposes all object types and deduplicated property defs for recipes', () => {
    expect(normalizeObjectKey('properties')).toBe('property');
    const dealKeys = objectPropertyDefs('deal').map((d) => d.key);
    expect(new Set(dealKeys).size).toBe(dealKeys.length);
    expect(dealKeys).toEqual(expect.arrayContaining(['address', 'stage', 'agentEmail', 'postcode']));
    const groups = buildTemplateVariableGroups({ customFields });
    const ids = groups.map((g) => g.id);
    expect(ids).toEqual(expect.arrayContaining(['common', 'contact', 'company', 'property', 'deal', 'project', 'task', 'tenancy', 'viewing', 'compliance', 'email', 'call']));
  });
});
