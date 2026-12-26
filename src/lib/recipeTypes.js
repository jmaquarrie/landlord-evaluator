// The current name for a step type an older recipe may still use.
const CANONICAL_STEP_MAP = {
  email: 'email.send',
  sms: 'sms.send',
  call: 'call.place',
  'call.outbound': 'call.place',
  'wait.delay': 'wait.duration',
  wait: 'wait.duration',
  'calendar.hold': 'calendar.add',
  'calendar.tentative': 'calendar.add',
  'calendar.book': 'calendar.add',
  'calendar.confirm': 'calendar.add',
  'property.log': 'log',
  'ai.extract': 'ai.decide',
};

export function canonicalType(type) {
  return CANONICAL_STEP_MAP[type] || type;
}
