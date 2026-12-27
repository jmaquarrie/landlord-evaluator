import { describe, expect, it } from 'vitest';
import { measureOptions, midSentence, readMeasure, setChart, setMeasure, suggestName } from './reportSentence.js';

const deals = { label: 'Deals', fields: [
  { key: 'id', label: 'Deal ID', type: 'text' }, { key: 'stage', label: 'Stage', type: 'select' },
  { key: 'asking_price', label: 'Asking price', type: 'currency' }, { key: 'epc', label: 'EPC', type: 'select' }, { key: 'created_at', label: 'Created date', type: 'date' },
] };
const config = { chartType: 'bar', groupBy: 'stage', dateBucket: 'month', metrics: [{ field: 'id', agg: 'count', label: 'Count of Deals' }, { field: 'asking_price', agg: 'max' }], sortBy: 'metric_0' };

describe('a report as a sentence', () => {
  it('offers how many, then each number added up or averaged', () => {
    expect(measureOptions(deals.fields, config).map((o) => o.label)).toEqual(['number', 'total asking price', 'average asking price']);
  });
  it('lists a measure that was set in the full settings', () => {
    const max = { ...config, metrics: [{ field: 'asking_price', agg: 'max' }] };
    expect(measureOptions(deals.fields, max)[0]).toEqual({ value: readMeasure(max), label: 'highest asking price' });
  });
  it('changes the first figure and leaves the rest', () => {
    const next = setMeasure(config, 'sum:asking_price');
    expect(next.metrics).toEqual([{ field: 'asking_price', agg: 'sum', label: '' }, { field: 'asking_price', agg: 'max' }]);
    expect(readMeasure(next)).toBe('sum:asking_price');
    expect(setMeasure(config, 'sum:property.value').metrics[0].field).toBe('property.value');
  });
  it('sorts a list by a field and a chart by its figure', () => {
    const list = setChart(config, 'table', 'created_at');
    expect(list).toMatchObject({ chartType: 'table', sortBy: 'created_at' });
    expect(setChart(list, 'line', 'created_at').sortBy).toBe('metric_0');
    expect(setChart({ ...config, sortBy: 'dimension' }, 'line').sortBy).toBe('dimension');
  });
  it('names a report after what it shows', () => {
    expect(suggestName(config, deals)).toBe('Deals by stage');
    expect(suggestName(setMeasure({ ...config, groupBy: 'epc' }, 'sum:asking_price'), deals)).toBe('Total asking price of deals by EPC');
    expect(suggestName({ ...config, groupBy: 'created_at' }, deals)).toBe('Deals by month');
    expect(suggestName({ ...config, chartType: 'table' }, deals)).toBe('Deals');
    expect(suggestName({ ...config, chartType: 'kpi' }, deals)).toBe('Deals');
  });
  it('keeps capitals that are not just the start of a sentence', () => {
    expect(['Asking price', 'EPC', ''].map(midSentence)).toEqual(['asking price', 'EPC', '']);
  });
});
