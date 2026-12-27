/** Whether a call may have a recording to play. A call you made in the browser has one when you chose to record it. Simulated and hand-logged calls never do. */
export function hasRecording(call, now = Date.now()) {
  if (String(call?.recording_url || '').startsWith('stored:')) return !(call.recording_expires_at && Date.parse(call.recording_expires_at) <= now);
  if (call?.provider !== 'vapi' || call.status === 'queued') return false;
  if (call.recording_expires_at && Date.parse(call.recording_expires_at) <= now) return false;
  return Boolean(call.recording_url) || Number(call.duration_sec) > 0;
}
