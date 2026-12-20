// Use identical starting values in the browser and approved assistant proposals.
export function newDeal(id,deal) {
  return {
    id,
    createdAt: new Date().toISOString(),
    stage: 'Lead',
    signals: [],
    offers: [],
    notes: '',
    monthsToRefi: 6,
    serviceCharge: 0,
    refurbItems: [],
    nation: 'england',
    tenure: 'freehold',
    ...deal,
  };
}
