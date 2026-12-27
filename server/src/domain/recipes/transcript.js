// Vapi call transcripts: who said what, and whether the person on the line asked not to be called.
const CALLER_ROLES = ['user', 'caller', 'customer'];
const ASSISTANT_ROLES = ['assistant', 'bot', 'ai'];

const speakerOf = (role) => {
  const r = String(role || '').toLowerCase();
  return CALLER_ROLES.includes(r) ? 'caller' : ASSISTANT_ROLES.includes(r) ? 'assistant' : 'other';
};

/** Vapi's plain transcript is "AI: ..." and "User: ..." lines. Text before any label has no known speaker. */
function labelledTurns(plain) {
  const turns = [];
  for (const line of plain.split(/\r?\n/)) {
    const m = /^\s*(AI|Assistant|Bot|User|Caller|Customer)\s*:\s*(.*)$/i.exec(line);
    if (m) turns.push({ speaker: speakerOf(m[1]), text: m[2].trim(), atSec: 0 });
    else if (turns.length) turns[turns.length - 1].text = `${turns[turns.length - 1].text} ${line.trim()}`.trim();
    else if (line.trim()) return null;
  }
  const spoken = turns.filter((t) => t.text);
  return spoken.length ? spoken : null;
}

export function parseTranscriptMessages(call) {
  const artifact = call?.artifact || {};
  const rawMessages = artifact.messages || call?.messages || [];
  if (Array.isArray(rawMessages) && rawMessages.length) {
    const turns = rawMessages
      .filter((m) => m && m.role !== 'system')
      .map((m) => ({
        speaker: speakerOf(m.role),
        text: String(m.message || m.content || m.text || '').trim(),
        atSec: Math.max(0, Math.round(Number(m.secondsFromStart ?? m.time ?? 0) || 0)),
      }))
      .filter((t) => t.text);
    if (turns.length) return turns;
  }
  const plain = call?.transcript || artifact.transcript;
  if (typeof plain === 'string' && plain.trim()) {
    return labelledTurns(plain) || [{ speaker: 'transcript', text: plain.trim(), atSec: 0 }];
  }
  return [];
}

// Plain requests to stop. Transcripts may use curly apostrophes or none.
const OPT_OUT = /\b(do not (call|ring|phone|contact)|don'?t (call|ring|phone|contact) (me|us|this number|here)|stop (calling|ringing|phoning|contacting)|(remove|take) (me|us|my number|this number) (from|off)|(?<!you )never (call|ring|phone))\b/i;
// Looser wording, only trusted when the call analysis also says the caller opted out.
const OPT_OUT_HINT = /\b(stop|don'?t|do not|remove|take|delete|no more|never)\b.{0,40}\b(call|calls|calling|ring|ringing|phone|contact|list|number|system)\b/i;

const plainQuotes = (text) => String(text || '').replace(/[\u2018\u2019]/g, "'");

/**
 * Did the person on the line opt out? Only their own words count: the assistant explaining how to
 * opt out must not. `certain` blocks future calls; `possible` asks the owner to check.
 * @returns {'certain'|'possible'|null}
 */
export function optOutIn(transcript, extracted = null) {
  const turns = Array.isArray(transcript) ? transcript : [];
  const caller = turns.filter((t) => speakerOf(t.speaker) === 'caller').map((t) => plainQuotes(t.text));
  if (caller.some((text) => OPT_OUT.test(text))) return 'certain';
  if (extracted?.doNotCall && caller.some((text) => OPT_OUT_HINT.test(text))) return 'certain';
  const unknown = turns.filter((t) => !['caller', 'assistant'].includes(speakerOf(t.speaker)));
  if (extracted?.doNotCall || unknown.some((t) => OPT_OUT.test(plainQuotes(t.text)))) return 'possible';
  return null;
}

/** The caller's number. A call passed on over SIP may only carry it as sip:+44...@host. */
export const vapiCaller = (customer) => customer?.number || /^sips?:(\+\d{8,15})@/i.exec(customer?.sipUri || '')?.[1] || null;
