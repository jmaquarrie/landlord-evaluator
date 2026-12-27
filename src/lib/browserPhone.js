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

const NO_MICROPHONE = 'NectarOS can’t hear you. Allow the microphone for this site in your browser, then call again.';

/** Watches one call to its end. `onState` hears 'ringing', 'active', then 'ended' once with { status, durationSec, recording }. */
function follow({ record, onState, onProblem, close = () => {} }) {
  let recorder = null;
  let activeAt = null;
  let ended = false;
  const end = async (why = {}) => {
    if (ended) return;
    ended = true;
    const durationSec = activeAt ? Math.round((Date.now() - activeAt) / 1000) : 0;
    const recording = recorder ? await recorder.stop().catch(() => null) : null;
    close();
    onState('ended', { status: outcomeOf({ answered: Boolean(activeAt), ...why }), durationSec, recording });
  };
  return {
    end,
    fail: (said) => { if (!activeAt && !ended) { onProblem(said); end({ cause: 'ERROR' }); } },
    noMicrophone: () => { onProblem(NO_MICROPHONE); end({ cause: 'ERROR' }); },
    update: (call) => {
      const { state } = call;
      if (['ringing', 'early', 'trying'].includes(state) && !activeAt) onState('ringing');
      if (state === 'active' && !activeAt) {
        activeAt = Date.now();
        onState('active', { at: activeAt });
        if (record) {
          try { recorder = recordBoth([call.localStream, call.remoteStream]); } catch (e) { onProblem(`${e.message} The call goes on without a recording.`); }
        }
      }
      if (GONE.includes(state)) end({ cause: call.cause || '', sipCode: call.sipCode || 0 });
    },
  };
}
const GONE = ['hangup', 'destroy', 'purge'];
const controls = (callNow) => ({
  mute: (on) => { if (on) callNow()?.muteAudio(); else callNow()?.unmuteAudio(); },
  key: (digit) => callNow()?.dtmf(digit),
});
const saidBy = (e) => e?.error?.message || e?.message || 'The call could not be connected.';

/**
 * Rings `to`. `onState` hears 'connecting' first, then what `follow` says.
 * @returns {{ hangUp: () => void, mute: (on: boolean) => void, key: (digit: string) => void }}
 */
export function placeBrowserCall({ token, from, to, record, audioElement, onState, onProblem }) {
  let client = null;
  let call = null;
  let stopped = false; // hung up before the line was ready
  const line = follow({ record, onState, onProblem, close: () => { try { client?.disconnect(); } catch { /* already gone */ } } });

  onState('connecting');
  import('@telnyx/webrtc').then(({ TelnyxRTC }) => {
    if (stopped) { line.end({ cause: 'CANCEL' }); return; }
    client = new TelnyxRTC({ login_token: token });
    client.on('telnyx.ready', () => {
      if (call || stopped) return; // it says ready again after a dropped connection
      call = client.newCall({ destinationNumber: to, callerNumber: from, audio: true, video: false, remoteElement: audioElement });
    });
    client.on('telnyx.error', (e) => line.fail(saidBy(e)));
    client.on('telnyx.notification', (n) => {
      if (n.type === 'userMediaError') line.noMicrophone();
      else if (n.type === 'callUpdate' && n.call) line.update(n.call);
    });
    return client.connect();
  }).catch((e) => line.fail(e.message || 'The call could not be connected.'));

  return {
    ...controls(() => call),
    hangUp: () => {
      stopped = true;
      if (call) call.hangup();
      setTimeout(() => line.end({ cause: 'CANCEL' }), call ? 1500 : 0); // in case the line never answers
    },
  };
}

/**
 * Stays signed in so calls can ring here. `onRing` gets one caller at a time:
 *   { number, onGone, answer({ record, audioElement, onState, onProblem }) -> the same controls as above, decline() }
 * Set `onGone` to hear that it stopped ringing. `busy()` true sends a caller straight on.
 * @returns {{ ready: () => boolean, close: () => void }}
 */
export function openPhoneLine({ token, busy, onRing, onReady, sdk = () => import('@telnyx/webrtc') }) {
  let client = null;
  let closed = false;
  let signedIn = false;
  const callers = new Map();

  const ring = (call) => {
    let line = null; // set once answered
    const caller = {
      number: call.options?.remoteCallerNumber || '',
      onGone: () => {},
      decline: () => { callers.delete(call.id); call.hangup(); },
      answer: ({ record, audioElement, onState, onProblem }) => {
        line = follow({ record, onState, onProblem });
        onState('connecting');
        client.remoteElement = audioElement;
        Promise.resolve(call.answer()).catch((e) => line.fail(saidBy(e)));
        return {
          ...controls(() => call),
          hangUp: () => { call.hangup(); setTimeout(() => line.end({ cause: 'CANCEL' }), 1500); },
        };
      },
    };
    callers.set(call.id, {
      update: () => {
        if (line) line.update(call);
        else if (GONE.includes(call.state)) caller.onGone();
        if (GONE.includes(call.state)) callers.delete(call.id);
      },
      noMicrophone: () => line?.noMicrophone(),
      fail: (said) => line?.fail(said),
    });
    onRing(caller);
  };

  sdk().then(({ TelnyxRTC }) => {
    if (closed) return undefined;
    client = new TelnyxRTC({ login_token: token });
    client.on('telnyx.ready', () => { signedIn = true; onReady?.(); });
    client.on('telnyx.socket.close', () => { signedIn = false; });
    client.on('telnyx.error', (e) => callers.forEach((c) => c.fail(saidBy(e))));
    client.on('telnyx.notification', (n) => {
      if (n.type === 'userMediaError') { callers.forEach((c) => c.noMicrophone()); return; }
      if (n.type !== 'callUpdate' || !n.call) return;
      const known = callers.get(n.call.id);
      if (known) known.update();
      else if (n.call.state === 'ringing' && n.call.direction === 'inbound') { if (busy()) n.call.hangup(); else ring(n.call); }
    });
    return client.connect();
  }).catch(() => { signedIn = false; });

  return {
    ready: () => signedIn && client?.connected !== false,
    close: () => { closed = true; signedIn = false; try { client?.disconnect(); } catch { /* already gone */ } },
  };
}

/** A UK ringing sound, made here so there is no file to fetch. Gives back a way to stop it. */
export function ringTone() {
  let audio;
  try { audio = new window.AudioContext(); } catch { return () => {}; }
  const gain = audio.createGain();
  gain.gain.value = 0;
  gain.connect(audio.destination);
  for (const hz of [400, 450]) { const o = audio.createOscillator(); o.frequency.value = hz; o.connect(gain); o.start(); }
  const twice = () => { for (const at of [0, 0.6]) { gain.gain.setValueAtTime(0.08, audio.currentTime + at); gain.gain.setValueAtTime(0, audio.currentTime + at + 0.4); } };
  audio.resume?.().catch(() => {});
  twice();
  const timer = setInterval(twice, 3000);
  return () => { clearInterval(timer); audio.close().catch(() => {}); };
}
