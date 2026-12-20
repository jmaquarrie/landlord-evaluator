// Only explicit loss stages qualify. A generic closed stage may be a purchase.
export const lossStages = ['lost', 'closed lost', 'dropped'];
export function isLossStage(stage) {
  return lossStages.includes(stage?.trim().toLowerCase());
}

export function closedByDefault(stage) {
  return isLossStage(stage) || stage === 'Refinanced';
}
