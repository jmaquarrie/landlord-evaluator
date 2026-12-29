import { HttpError, badRequest } from '../domain/errors.js';

// The operator sets this address. Never route microphone audio via a user-configured TTS URL.
async function request(path, body, { env = process.env, fetchImpl = fetch } = {}) {
  const base = env.MAESTRO_LOCAL_URL;
  if (!base) throw new HttpError(503, 'Start the local speech service and set MAESTRO_LOCAL_URL on the NectarOS server.');
  const speech = path === 'speak';
  try {
    const response = await fetchImpl(base.replace(/\/+$/, '') + '/' + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
      headers: { 'content-type': speech ? 'application/json' : 'application/octet-stream' },
      body,
    });
    if (!response.ok) throw new Error();
    if (!speech) {
      const { text } = await response.json();
      if (typeof text !== 'string') throw new Error();
      return { text: text.trim().slice(0, 4000) };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.toString('ascii',0,4)!=='RIFF' || buffer.toString('ascii',8,12)!=='WAVE') throw new Error();
    return { buffer, contentType:'audio/wav' };
  } catch {
    throw new HttpError(502, 'Local speech is unavailable. Check the speech container or use text.');
  }
}

export function localSpeech(text, settings, options) {
  return request('speak', JSON.stringify({text, voice:settings.localVoice, speed:settings.voiceRate}),options);
}

export function localTranscript(samples, options) {
  if (!Buffer.isBuffer(samples) || !samples.length || samples.length % 2 || samples.length > 1440000)
    throw badRequest('Use up to 45 seconds of mono 16 kHz PCM audio.');
  return request('transcribe',samples,options);
}
