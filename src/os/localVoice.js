import { apiBase, getServerConfig } from '../state/sync.js';

async function post(path, body, signal) {
  const cfg = getServerConfig();
  const response = await fetch(apiBase(cfg.url) + '/api/maestro/' + path, {
    method: 'POST', signal, body,
    headers: {
      'content-type': path === 'speak' ? 'application/json' : 'application/octet-stream',
      ...(cfg.token ? { authorization: 'Bearer ' + cfg.token } : {}),
    },
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.error || 'Local speech unavailable. Use text or check your voice settings.');
  }
  return response;
}

// Reuse an audio context unlocked by the Talk gesture, including on iOS.
export function voiceContext(ref) {
  if (!ref.current || ref.current.state === 'closed') {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) throw new Error('Audio unavailable in this browser.');
    ref.current = new Context();
  }
  if (ref.current.state !== 'running') ref.current.resume().catch(() => {});
  return ref.current;
}

async function prepare(context, text, signal, voice) {
  signal.throwIfAborted();
  const response = await post('speak', JSON.stringify({ text, provider: 'local', voice }), signal);
  return context.decodeAudioData(await response.arrayBuffer());
}

export async function playLocal(context, text, signal, analyserRef, voice) {
  return playBuffer(context, await prepare(context, text, signal, voice), signal, analyserRef);
}

// Prepare one sentence ahead. Stop queuing work on interruption or a failed request.
export function speechQueue(context, signal, analyserRef, voice, onPlaying) {
  let previous = Promise.resolve();
  let tail = previous;
  let failure;
  return {
    add(text) {
      if (!text || signal.aborted || failure) return;
      const ready = previous.then(() => !failure && prepare(context, text, signal, voice))
        .catch(error => { failure = error; });
      previous = tail;
      tail = tail.then(async () => {
        const buffer = await ready;
        if (!buffer || signal.aborted || failure) return;
        onPlaying();
        await playBuffer(context, buffer, signal, analyserRef);
      }).catch(error => { failure = error; });
    },
    async finish() {
      await tail;
      if (failure) throw failure;
    },
  };
}

async function playBuffer(context, audio, signal, analyserRef) {
  signal.throwIfAborted();
  if (context.state !== 'running') throw new Error('Audio paused. Tap Talk to enable audio.');
  const source = context.createBufferSource();
  const analyser = context.createAnalyser();
  analyser.fftSize = 64;
  if (analyserRef) analyserRef.current = analyser;
  source.buffer = audio;
  source.connect(analyser).connect(context.destination);
  await new Promise(resolve => {
    const stop = () => source.stop();
    signal.addEventListener('abort',stop,{once:true});
    source.onended = () => {
      signal.removeEventListener('abort',stop);
      source.disconnect();
      analyser.disconnect();
      if (analyserRef?.current === analyser) analyserRef.current = null;
      resolve();
    };
    source.start();
  });
}

// A lightweight endpoint detector keeps silence off the network. Whisper runs Silero on the complete turn.
export function recorder() {
  let voiced = 0, quiet = 0;
  const frames = [];
  return frame => {
    frames.push(frame);
    let energy = 0;
    for (const value of frame) energy += value * value;
    if (energy / frame.length > 250 ** 2) { voiced++; quiet = 0; } else quiet++;
    if (frames.length >= 1406 || (voiced >= 4 && quiet >= 22) || (voiced < 4 && frames.length >= 375)) {
      if (voiced < 4) return null;
      return new Blob(frames, {type:'application/octet-stream'});
    }
    return undefined;
  };
}

const readyMics=new WeakSet();
export async function listenLocal(context, signal, analyserRef, onCaptured, onReady) {
  if (!navigator.mediaDevices?.getUserMedia || !context.audioWorklet || !window.AudioWorkletNode)
    throw new Error('Open NectarOS over HTTPS or localhost for microphone access.');
  // Prepare the worklet before opening the microphone. Don't indicate readiness during startup.
  if(!readyMics.has(context)){
    await context.audioWorklet.addModule('/maestro-mic.js');
    readyMics.add(context);
  }
  signal.throwIfAborted();
  const stream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true,noiseSuppression:true}});
  const release = () => stream.getTracks().forEach(t=>t.stop());
  let source, node, audio;
  const analyser = context.createAnalyser();
  try {
    signal.throwIfAborted();
    signal.addEventListener('abort',release,{once:true});
    signal.throwIfAborted();
    source = context.createMediaStreamSource(stream);
    node = new window.AudioWorkletNode(context,'maestro-mic');
    analyser.fftSize = 64;
    analyserRef.current = analyser;
    source.connect(analyser).connect(node).connect(context.destination);
    audio = await new Promise((resolve,reject)=>{
      const capture = recorder();
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
      node.onprocessorerror = ()=>reject(new Error('Microphone processing failed.'));
      stream.getAudioTracks()[0].onended = ()=>reject(new Error('Microphone disconnected.'));
      node.port.onmessage = event=>{
        const turn = capture(event.data);
        if (turn !== undefined) resolve(turn);
      };
      onReady?.();
    });
  } finally {
    release();
    signal.removeEventListener('abort',release);
    source?.disconnect();
    analyser.disconnect();
    node?.disconnect();
    node?.port.close();
    if (analyserRef.current===analyser) analyserRef.current=null;
  }
  if (!audio) return '';
  onCaptured();
  const response = await post('transcribe', audio, signal);
  return (await response.json()).text;
}
