// A phone call from the browser over Telnyx (F-565), and recording both sides of it here in the page.
// The package is only fetched when a call starts.

/** Why this browser can't make a call, in words, or null. */
export function cannotCall(win = window) {
  if (!win.isSecureContext) return 'Calls in the browser only work on a secure address, one that starts with https. Open NectarOS there, or call from your phone.';
  if (!win.navigator?.mediaDevices?.getUserMedia || !win.RTCPeerConnection) return 'This browser can’t make calls. Try Chrome, Edge or Safari, or call from your phone.';
  return null;
}

/** How a finished call went, from what the phone network said and whether anyone picked up. */
export function outcomeOf({ answered, cause = '', sipCode = 0 }) {
  if (answered) return 'completed';
  if (/BUSY/i.test(cause) || sipCode === 486) return 'busy';
  if (/NO_ANSWER|NO_USER_RESPONSE|CANCEL|NORMAL_CLEARING|TIMEOUT/i.test(cause) || [408, 480, 487].includes(sipCode)) return 'no_answer';
  return 'failed';
}

const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'];

/** Mixes the two voices into one small file. `stop()` gives the file. */
export function recordBoth(streams) {
  const mimeType = TYPES.find((t) => window.MediaRecorder?.isTypeSupported?.(t));
  if (!mimeType) throw new Error('This browser can’t record calls.');
  const audio = new window.AudioContext();
  const mix = audio.createMediaStreamDestination();
  for (const s of streams) if (s?.getAudioTracks().length) audio.createMediaStreamSource(s).connect(mix);
  const recorder = new window.MediaRecorder(mix.stream, { mimeType, audioBitsPerSecond: 32000 });
  const parts = [];
  recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  recorder.start(1000);
  return {
    stop: () => new Promise((resolve) => {
      const done = () => { audio.close().catch(() => {}); resolve(parts.length ? new Blob(parts, { type: mimeType.split(';')[0] }) : null); };
      if (recorder.state === 'inactive') { done(); return; }
      recorder.onstop = done;
      recorder.stop();
    }),
  };
}

/**
 * Rings `to`. `onState` hears 'connecting', 'ringing', 'active', then 'ended' once with { status, durationSec, recording }.
 * @returns {{ hangUp: () => void, mute: (on: boolean) => void, key: (digit: string) => void }}
 */
export function placeBrowserCall({ token, from, to, record, audioElement, onState, onProblem }) {
  let client = null;
  let call = null;
  let recorder = null;
  let activeAt = null;
  let ended = false;
  let stopped = false; // hung up before the line was ready

  const end = async (why = {}) => {
    if (ended) return;
    ended = true;
    const durationSec = activeAt ? Math.round((Date.now() - activeAt) / 1000) : 0;
    const recording = recorder ? await recorder.stop().catch(() => null) : null;
    try { client?.disconnect(); } catch { /* already gone */ }
    onState('ended', { status: outcomeOf({ answered: Boolean(activeAt), ...why }), durationSec, recording });
  };

  onState('connecting');
  import('@telnyx/webrtc').then(({ TelnyxRTC }) => {
    if (stopped) { end({ cause: 'CANCEL' }); return; }
    client = new TelnyxRTC({ login_token: token });
    client.on('telnyx.ready', () => {
      if (call || stopped) return; // it says ready again after a dropped connection
      call = client.newCall({ destinationNumber: to, callerNumber: from, audio: true, video: false, remoteElement: audioElement });
    });
    client.on('telnyx.error', (e) => {
      const said = e?.error?.message || e?.message || 'The call could not be connected.';
      if (!activeAt) { onProblem(said); end({ cause: 'ERROR' }); }
    });
    client.on('telnyx.notification', (n) => {
      if (n.type === 'userMediaError') { onProblem('NectarOS can’t hear you. Allow the microphone for this site in your browser, then call again.'); end({ cause: 'ERROR' }); return; }
      if (n.type !== 'callUpdate' || !n.call) return;
      const { state } = n.call;
      if (['ringing', 'early', 'trying'].includes(state) && !activeAt) onState('ringing');
      if (state === 'active' && !activeAt) {
        activeAt = Date.now();
        onState('active', { at: activeAt });
        if (record) {
          try { recorder = recordBoth([n.call.localStream, n.call.remoteStream]); } catch (e) { onProblem(`${e.message} The call goes on without a recording.`); }
        }
      }
      if (['hangup', 'destroy', 'purge'].includes(state)) end({ cause: n.call.cause || '', sipCode: n.call.sipCode || 0 });
    });
    return client.connect();
  }).catch((e) => { onProblem(e.message || 'The call could not be connected.'); end({ cause: 'ERROR' }); });

  return {
    hangUp: () => {
      stopped = true;
      if (call) call.hangup();
      setTimeout(() => end({ cause: 'CANCEL' }), call ? 1500 : 0); // in case the line never answers
    },
    mute: (on) => { if (on) call?.muteAudio(); else call?.unmuteAudio(); },
    key: (digit) => call?.dtmf(digit),
  };
}
