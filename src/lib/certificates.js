/** Checks that wait while a property is empty, unless the rule says otherwise. An EPC is needed to advertise, so it isn't here. */
export const LET_ONLY = ['gas_safety', 'eicr', 'alarms', 'deposit'];

export const letOnly = (rule) => rule?.letOnly ?? LET_ONLY.includes(rule?.key);
