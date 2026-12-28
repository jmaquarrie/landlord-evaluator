// What the AI writes about figures is only used when every figure in it is one it was given.
const numbers = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => n.replace(/,/g, ''));

/** The AI's words if they are `most` characters or fewer and every figure in them is one it was given, or else null. */
export function checkedWords(words, facts, most) {
  const text = typeof words === 'string' ? words.replace(/\s+/g, ' ').trim() : '';
  const given = new Set(numbers(JSON.stringify(facts)));
  return text && text.length <= most && numbers(text).every((n) => given.has(n)) ? text : null;
}
