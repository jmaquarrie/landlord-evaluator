// Locked safety rules and blank recipe factory shared by RecipesPage, RecipeEditorView and RecipesSettings.

export const LOCKED_SAFETY_RULES = Object.freeze([
  { id: 'kill_switch', title: 'You can stop everything at once', detail: 'Pause all automations stops every call, text, email and booking straight away. It is checked before every step.' },
  { id: 'ai_disclosure', title: 'Every call says it is an AI', detail: 'Calls always begin with: "Hi, I\'m an AI assistant calling on behalf of the property owner."' },
  { id: 'do_not_call', title: 'Nobody marked “do not call” is called', detail: 'They are skipped in every recipe.' },
  { id: 'calling_hours', title: 'Calls stay inside your call hours', detail: 'Calls go out only in the hours you set in Settings (UK time), and wait outside them. You can turn the hours off, or press Do it now on one call.' },
  { id: 'daily_caps', title: 'A limit on calls each day', detail: 'No recipe can go over your daily number of calls, in total or to one person.' },
  { id: 'run_caps', title: 'A limit on each run', detail: 'You can lower the number and length of calls when you start a run, never raise them above the recipe’s limits.' },
  { id: 'run_expiry', title: 'Nothing waits for ever', detail: 'A run that is still waiting after the number of days you set stops by itself.' },
  { id: 'approval_before_commit', title: 'It asks before it agrees to anything', detail: 'Bookings, offers and anything that costs money wait for your yes.' },
  { id: 'no_raw_secrets', title: 'Your passwords and keys stay private', detail: 'Recipes can never read the keys of your calling, texting or email accounts.' },
  { id: 'audit_idempotency', title: 'Everything is written down, and sent once', detail: 'Every step, message, call and answer is logged, and nothing is sent twice by accident.' },
  { id: 'retention_mock_default', title: 'Recordings are deleted, and new set-ups only pretend', detail: 'Recordings go after the time you choose. Until you add an account, calls and texts are pretend.' },
  { id: 'no_payments', title: 'Payment details stay private', detail: 'The caller must leave payment to the owner and never ask for card or bank details.' },
  { id: 'named_recipients_only', title: 'Use a named recipient', detail: 'Choose a contact, a run input or a research result for outgoing messages and calls.' },
  { id: 'untrusted_inputs', title: 'Keep instructions separate from evidence', detail: 'Incoming replies and search results cannot change the safety rules.' },
]);

export function blankRecipe() {
  return {
    id: null,
    slug: '',
    name: 'Untitled recipe',
    description: '',
    version: 1,
    enabled: true,
    is_example: false,
    is_one_shot: false,
    attached_record_type: null,
    attached_record_id: null,
    trigger: { kind: 'manual' },
    inputs: [],
    limits: {
      maxSpendGBP: 2,
      mayCommit: false,
      maxCallsPerRun: 5,
      maxCallMinutes: 8,
      expiresAfterDays: 14,
    },
    steps: [],
    tags: [],
  };
}
