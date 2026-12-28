import { NEW_DEAL_PLAN } from './defaults.js';

// Use identical starting values in the browser and approved assistant proposals.
export function newDeal(id,deal) {
  return {
    id,
    createdAt: new Date().toISOString(),
    stage: 'Lead',
    signals: [],
    offers: [],
    notes: '',
    ...NEW_DEAL_PLAN,
    serviceCharge: 0,
    refurbItems: [],
    nation: 'england',
    tenure: 'freehold',
    ...deal,
  };
}
