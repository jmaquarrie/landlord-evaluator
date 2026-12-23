// Call recordings. Vapi keeps them behind its API key, so a browser can't play the address it gives:
// NectarOS fetches the sound with the saved key and passes it on. https://docs.vapi.ai/security-and-privacy/retrieve-call-artifacts
import { Readable } from 'node:stream';
import { badRequest, notFound } from '../errors.js';
import { setting } from '../settings.js';

/** The recording's address on a Vapi call or report, in its newer and older shapes. Shows that one exists. */
export function recordingOf(...sources) {
  for (const s of sources) {
    const a = s?.artifact || {};
    const r = a.recording || s?.recording || {};
    const url = s?.recordingUrl || a.recordingUrl || r.mono?.combinedUrl || r.stereoUrl || s?.stereoRecordingUrl || a.stereoRecordingUrl;
    if (url) return url;
  }
  return null;
}

/** When a call's recording stops being available here, even if Vapi still holds it. */
export function recordingEnds(call, retentionDays) {
  if (call.recording_expires_at) return new Date(call.recording_expires_at);
  return new Date(new Date(call.started_at).getTime() + retentionDays * 86400000);
}

const typeOf = (res, url) => {
  const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (/^audio\/[\w.+-]+$/.test(type)) return type;
  return /\.mp3$/i.test(new URL(url).pathname) ? 'audio/mpeg' : 'audio/wav';
};

/** Opens a call's recording at Vapi. Returns { type, size, stream }. */
export async function openRecording(db, call, { apiKey, fetchImpl = fetch, now = new Date() } = {}) {
  if (call.provider !== 'vapi' || !call.provider_call_id) throw notFound('This call has no recording.');
  const limits = (await setting(db, 'recipe_limits')) || {};
  if (recordingEnds(call, Number(limits.recordingRetentionDays ?? 90) || 90) <= now) {
    throw notFound('This recording is past the time you chose to keep recordings.');
  }
  if (!apiKey) throw badRequest('Add your Vapi API key in Settings › Recipes & calls to play recordings.');

  const signal = AbortSignal.timeout(120000);
  const base = `https://api.vapi.ai/call/${encodeURIComponent(call.provider_call_id)}`;
  let refused = 404;
  for (const kind of ['mono-recording', 'stereo-recording']) {
    let url = `${base}/${kind}`;
    let res;
    try {
      res = await fetchImpl(url, { headers: { authorization: `Bearer ${apiKey}` }, redirect: 'manual', signal });
      // Vapi answers with a short-lived signed address elsewhere. The key must not go there.
      for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop += 1) {
        const next = new URL(res.headers.get('location') || '', url);
        if (next.protocol !== 'https:') throw new Error('not https');
        url = next.href;
        res = await fetchImpl(url, { redirect: 'manual', signal });
      }
    } catch {
      throw badRequest('Could not reach Vapi for this recording. Try again.');
    }
    if (res.ok && res.body) {
      return { type: typeOf(res, url), size: Number(res.headers.get('content-length')) || null, stream: Readable.fromWeb(res.body) };
    }
    refused = res.status;
    await res.body?.cancel?.().catch(() => {});
    if (refused !== 404) break;
  }
  if (refused === 401) throw badRequest('Vapi refused your API key. Check it in Settings › Recipes & calls. It must be the private key.');
  if (refused === 404) throw notFound('Vapi has no recording for this call. It may still be processing, or recording may be off for the assistant.');
  throw badRequest(`Vapi could not give the recording (${refused}). Try again.`);
}
