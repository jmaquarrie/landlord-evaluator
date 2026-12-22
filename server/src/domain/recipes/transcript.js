export function parseTranscriptMessages(call) {
  const artifact = call?.artifact || {};
  const rawMessages = artifact.messages || call?.messages || [];
  if (Array.isArray(rawMessages) && rawMessages.length) {
    const turns = rawMessages
      .filter((m) => m && m.role !== 'system')
      .map((m) => ({
        speaker: ['user','caller','customer'].includes(m.role) ? 'caller' : ['assistant','bot'].includes(m.role) ? 'assistant' : 'other',
        text: String(m.message || m.content || m.text || '').trim(),
        atSec: Math.max(0, Math.round(Number(m.secondsFromStart ?? m.time ?? 0) || 0)),
      }))
      .filter((t) => t.text);
    if (turns.length) return turns;
  }
  const plain = call?.transcript || artifact.transcript;
  if (typeof plain === 'string' && plain.trim()) {
    return [{ speaker: 'transcript', text: plain.trim(), atSec: 0 }];
  }
  return [];
}
