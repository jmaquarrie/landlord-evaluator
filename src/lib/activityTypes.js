// Stable singular recipe identifiers and their API resource names.
export const activityTypes = {
  contact:'contacts', company:'companies', property:'properties', deal:'deals',
  project:'projects', task:'tasks', entity:'entities', person:'people',
  viewing:'viewings', loan:'loans', insurance:'insurance', compliance:'compliance',
  tenancy:'tenancies', valuation:'valuations', goal:'goals', ledger:'ledger',
  'project-budget':'project-budget', 'rent-comparable':'rent-comparables',
  'contact-activity':'contact-activities', feedback:'feedback', email:'emails', call:'calls',
};
export function activityType(value) {
  return Object.keys(activityTypes).find(key=>key===value || activityTypes[key]===value);
}
export function historyType(value) {
  return activityType(value) || Object.keys(historyTypes).find(key=>key===value || historyTypes[key]===value);
}

// These records have histories but aren't selectable as outbound recipe targets.
export const historyTypes = {
  sms:'vapi_sms',whatsapp:'whatsapp_messages',recipe:'recipes',recipe_run:'runs',candidate:'candidates',statement:'statements',
  attachment:'attachments',approval:'approvals',
};
