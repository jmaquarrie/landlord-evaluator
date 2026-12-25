// The headings in Settings > Recipes & calls > How agents handle calls (F-437), in the order an agent reads them.
// `guidance` is the owner's own words for every call (F-525), in a box of its own above the rest.
export const CALL_ROUTINE = [
  { key: 'guidance', label: 'Guidance', max: 4000, placeholder: 'Be warm and brief, like a local landlord. Start by asking if now is a good time. Never sound like you are reading a list.' },
  { key: 'introduction', label: 'Introductions', placeholder: 'After the opening line, check you are speaking to the right person and say in one sentence what the call is about.' },
  { key: 'conversation', label: 'During the call', placeholder: 'Ask one question at a time. Let them finish. If an answer is vague, ask once more.' },
  { key: 'busy', label: 'If they are busy or the wrong person', placeholder: 'Ask for a better time to call, or who else to speak to, then end politely.' },
  { key: 'ending', label: 'Ending and hanging up', placeholder: 'Repeat what was agreed, thank them, say goodbye and hang up. If they hang up first, do not call again.' },
  { key: 'other', label: 'Anything else', placeholder: 'Say prices in pounds. Never give out a home address.' },
];
