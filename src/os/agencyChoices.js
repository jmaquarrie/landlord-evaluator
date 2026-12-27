import { agencyChoices } from '../lib/agencies.js';
import { api, useLoad } from './api.js';

/**
 * The letting agents to choose from, one for each company (F-600), as useLoad gives them.
 * @param {string[]} inUse contacts chosen already
 */
export function useAgencyChoices(inUse = []) {
  const load = useLoad(async () => {
    const [contacts, companies] = await Promise.all([
      api.get('/api/contacts', { limit: 5000, fields: 'summary' }),
      api.get('/api/companies', { limit: 1000, fields: 'summary' }),
    ]);
    return { contacts, companies };
  }, 'agency-choices');
  return { ...load, data: load.data && agencyChoices(load.data.contacts, load.data.companies, inUse) };
}
