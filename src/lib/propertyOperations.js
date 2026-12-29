// Targets complement contractual records. Empty fields inherit, including an explicit zero limit.
export const operatingFields = [
  ['rent', 'Target monthly rent (£)'],
  ['due', 'Expected rent day', 1, 31],
  ['fee', 'Agent fee (%)', 0, 100],
  ['authority', 'Automatic repair ceiling (£)'],
  ['quotes', 'Ask for two quotes from (£)'],
  ['reserve', 'Repair reserve target (£)'],
  ['chase', 'Follow up after (days)', 1, 90],
  ['review', 'Review rent every (months)', 1, 120],
  ['yield', 'Target gross yield (%)', 0, 100],
];

export function operatingProfile(values, entity, property) {
  return {
    chase: 5,
    review: 12,
    ...values?.account,
    ...values?.['entity:' + entity],
    ...values?.['property:' + property],
  };
}

export function needsOwner(profile, amount) {
  return (
    (profile.authority != null && amount > profile.authority) || (profile.quotes != null && amount >= profile.quotes)
  );
}
