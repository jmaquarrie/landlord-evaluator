// The headings in Settings > Recipes & calls > How agents handle calls (F-437), in the order an agent reads them.
export const CALL_ROUTINE = [
  { key: 'introduction', label: 'Introductions', placeholder: 'After the opening line, check you are speaking to the right person and say in one sentence what the call is about.' },
  { key: 'conversation', label: 'During the call', placeholder: 'Ask one question at a time. Let them finish. If an answer is vague, ask once more.' },
  { key: 'busy', label: 'If they are busy or the wrong person', placeholder: 'Ask for a better time to call, or who else to speak to, then end politely.' },
  { key: 'ending', label: 'Ending and hanging up', placeholder: 'Repeat what was agreed, thank them, say goodbye and hang up. If they hang up first, do not call again.' },
  { key: 'other', label: 'Anything else', placeholder: 'Say prices in pounds. Never give out a home address.' },
];
