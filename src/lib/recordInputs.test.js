import { expect, it } from 'vitest';
import { inputsFromRecord, useRecordTags } from './recordInputs.js';

const deal = { address: '12 Sample Street', postcode: 'AA1 1AA', url: 'https://homes.test/1', agent: 'Sample Agents', agentName: 'Sam Sample', agentEmail: 'sam@agents.test', agentPhone: '07700900001', askingPrice: 90000, beds: 2, email: 'sam@agents.test' };
const ask = (key, label, type) => inputsFromRecord([{ key, label, type }], deal)[key];

it('answers a question from the record, however it is worded', () => {
  expect(ask('agent_email_address')).toBe('sam@agents.test');
  expect(ask('x1', "Estate agent's e-mail address")).toBe('sam@agents.test');
  expect(ask('listingUrl', 'Listing URL', 'url')).toBe('https://homes.test/1');
  expect(ask('listing_link')).toBe('https://homes.test/1');
  expect(ask('propertyAddress')).toBe('12 Sample Street');
  expect(ask('agentPhoneNumber')).toBe('07700900001');
  expect(ask('bedrooms', 'Number of bedrooms', 'number')).toBe(2);
  expect(ask('asking_price')).toBe(90000);
});
it('leaves a question it does not fully understand', () => {
  for (const key of ['tenant_email', 'offer_price', 'max_price', 'your_name', 'builder_phone', 'landlordAddress', 'reason']) expect(ask(key)).toBeUndefined();
  expect(inputsFromRecord([{ key: 'listing_url' }], { url: 'not a link' })).toEqual({});
  expect(inputsFromRecord([{ key: 'viewing', type: 'date' }], deal)).toEqual({});
  expect(inputsFromRecord([{ key: 'email' }], null)).toEqual({});
});
it('swaps repeated questions in a draft for the record’s own tags', () => {
  const out = useRecordTags({ inputs: [{ key: 'agent_email' }, { key: 'days' }], steps: [{ id: 'a', config: { to: '{{inputs.agent_email}}', body: 'In {{inputs.days}} days' } }] }, 'deal', ['agentEmail', 'listingUrl']);
  expect(out.inputs).toEqual([{ key: 'days' }]);
  expect(out.steps[0].config).toEqual({ to: '{{deal.agentEmail}}', body: 'In {{inputs.days}} days' });
});
