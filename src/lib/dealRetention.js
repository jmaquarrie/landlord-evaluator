// Only explicit loss stages qualify. A generic closed stage may be a purchase.
export const lossStages = ['lost', 'closed lost', 'dropped'];
export function isLossStage(stage) {
  return lossStages.includes(stage?.trim().toLowerCase());
}

export function closedByDefault(stage) {
  return isLossStage(stage) || stage === 'Refinanced';
}

/** Being worked on: past Lead, and not in a stage marked closed in its column settings (`meta`, by stage). */
export function isOpenDeal(deal, meta = {}) {
  const stage = deal?.stage || 'Lead';
  return stage !== 'Lead' && !(meta?.[stage]?.closed ?? closedByDefault(stage));
}
