import { speechCtor } from '../../lib/speech.js';
import { listenLocal, speechQueue, voiceContext } from '../localVoice.js';
import { briefAnswer, localVoices } from '../../lib/maestroVoices.js';
// Live voice modal for Property Maestro: microphone input, animated waveform, spoken replies, and text fallback.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Glyph, IconButton, Modal, Notice, Picker, Tag, TextButton, TextInput, Toggle, cx } from '../../components/ui.jsx';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { api } from '../api.js';
import { navigate } from '../../router.js';
import { pageContext } from '../pages/ChatPage.jsx';
import MaestroPresenceCanvas from './MaestroPresenceCanvas.jsx';

const BAR_COUNT = 9;
const REST_HEIGHTS = [20, 34, 52, 72, 92, 72, 52, 34, 20];

function cleanForSpeech(raw) {
  return String(raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|#)[^)\s]+\)/g, '$1')
    .replace(/[*_`~#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function pickUkVoice() {
  if (typeof window === 'undefined' || !window.speechSynthesis) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  return (
    voices.find((v) => /^en-GB$/i.test(v.lang) && /natural|neural|google|serena|martha|oliver|george|daniel/i.test(v.name)) ||
    voices.find((v) => /^en-GB/i.test(v.lang)) ||
    voices.find((v) => /^en-/i.test(v.lang)) ||
    null
  );
}

function formatWhen(iso) {
  if (!iso) return 'Not pulled yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Not pulled yet';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// Subtle SVG satin grain overlay (static, cached by browser, zero per-frame cost).
const FROST_GRAIN =
  'url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%27120%27 height=%27120%27%3E%3Cfilter id=%27n%27%3E%3CfeTurbulence type=%27fractalNoise%27 baseFrequency=%270.85%27 numOctaves=%272%27 stitchTiles=%27stitch%27/%3E%3C/filter%3E%3Crect width=%27100%25%27 height=%27100%25%27 filter=%27url(%23n)%27 opacity=%270.5%27/%3E%3C/svg%3E")';

function VoiceWaveform({ mode, levels }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={
        mode === 'listening'
          ? 'Listening'
          : mode === 'thinking'
            ? 'Thinking'
            : mode === 'speaking'
              ? 'Property Maestro speaking'
              : 'Ready'
      }
      className="relative flex h-48 w-full items-center justify-center overflow-hidden rounded-xl bg-neutral-950 sm:h-56"
      style={{ backgroundColor: '#050506' }}
    >
      {/* Layer 1: real-time GPU-rendered 3D monochrome bust behind the glass */}
      <MaestroPresenceCanvas mode={mode} />

      {/* Layer 2: floating frosted glass pane matching the approved studio render */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-3 inset-y-2.5 rounded-xl border border-white/15 sm:inset-x-4 sm:inset-y-3"
        style={{
          backdropFilter: 'blur(1.7px)',
          WebkitBackdropFilter: 'blur(1.7px)',
          background:
            'radial-gradient(ellipse 80% 75% at 50% 45%, rgba(255,255,255,0.025) 0%, rgba(24,24,28,0.16) 65%, rgba(6,6,8,0.42) 100%), linear-gradient(155deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.01) 36%, rgba(255,255,255,0.035) 100%)',
          boxShadow:
            'inset 0 1px 0 rgba(255,255,255,0.22), inset 0 -1px 0 rgba(255,255,255,0.06), 0 12px 36px rgba(0,0,0,0.45)',
        }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-3 inset-y-2.5 rounded-xl opacity-[0.045] sm:inset-x-4 sm:inset-y-3"
        style={{ backgroundImage: FROST_GRAIN, backgroundSize: '120px 120px' }}
      />

      {/* Layer 3: crisp unblurred beveled 3D-lit waveform bars floating in front of the glass */}
      <div className="relative z-10 flex h-20 items-center justify-center gap-2 sm:h-24 sm:gap-2.5">
        {Array.from({ length: BAR_COUNT }, (_, i) => {
          const pct = Math.max(14, Math.min(100, Math.round(levels[i] ?? REST_HEIGHTS[i])));
          return (
            <span
              key={i}
              aria-hidden="true"
              className={cx(
                'maestro-bar w-2 rounded-full transition-[height,opacity] duration-100 sm:w-2.5',
                mode === 'listening' || mode === 'speaking'
                  ? 'opacity-100'
                  : mode === 'thinking'
                    ? 'opacity-85'
                    : 'opacity-95',
              )}
              style={{
                height: `${pct}%`,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

export default function MaestroVoiceModal({ open, onClose }) {
  const [phase, setPhase] = useState('idle'); // idle | listening | thinking | speaking
  const [levels, setLevels] = useState(REST_HEIGHTS);
  const [brief, setBrief] = useState(null);
  const [loadingBrief, setLoadingBrief] = useState(false);
  const [savingVoice, setSavingVoice] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [interim, setInterim] = useState('');
  const [typed, setTyped] = useState('');
  const [turns, setTurns] = useState([]); // { id, role, text }
  const [convoId, setConvoId] = useState(null);
  const [autoListen, setAutoListen] = useState(false);

  const localContext = useRef(null);
  const restartTimer = useRef(null);
  const recRef = useRef(null);
  const abortRef = useRef(null);
  const rafRef = useRef(null);
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const audioElRef = useRef(null);
  const audioUrlRef = useRef(null);
  const speakQueueRef = useRef([]);
  const streamingRef=useRef(false);
  const speakingRef = useRef(false);
  const phaseRef = useRef('idle');
  const autoListenRef = useRef(false);
  const briefRef = useRef(null);
  const convoIdRef = useRef(null);
  const mountedRef = useRef(true);
  const endRef = useRef(null);

  phaseRef.current = phase;
  autoListenRef.current = autoListen;
  briefRef.current = brief;
  convoIdRef.current = convoId;

  const stopWaveform = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  }, []);

  const stopAudio = useCallback(() => {
    streamingRef.current=false;
    speakQueueRef.current = [];
    speakingRef.current = false;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    if (audioElRef.current) {
      try {
        audioElRef.current.onended=audioElRef.current.onerror=audioElRef.current.onplaying=null;
        audioElRef.current.pause();
        audioElRef.current.src = '';
      } catch { /* ignore */ }
      audioElRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }, []);

  const stopRecognition = useCallback(() => {
    if (recRef.current) {
      const rec=recRef.current;
      rec.onresult=rec.onend=rec.onerror=null;
      try { rec.abort ? rec.abort() : rec.stop(); } catch { /* ignore */ }
      recRef.current = null;
    }
  }, []);

  const stopAll = useCallback(() => {
    clearTimeout(restartTimer.current);
    abortRef.current?.abort();
    abortRef.current = null;
    stopRecognition();
    stopAudio();
    stopWaveform();
    if (mountedRef.current) {
      setPhase('idle');
      setLevels(REST_HEIGHTS);
      setInterim('');
    }
  }, [stopAudio, stopRecognition, stopWaveform]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopAll();
      localContext.current?.close().catch(()=>{});
      localContext.current=null;
    };
  }, [stopAll]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [turns, interim]);

  // Drive simple, responsive waveform animation matching the current state.
  useEffect(() => {
    if (!open) return undefined;
    if (phase === 'idle') {
      setLevels(REST_HEIGHTS);
      return undefined;
    }
    let alive = true;
    const freq = new Uint8Array(32);
    let lastFrame = 0;
    const startMs = performance.now();
    const tick = (now) => {
      if (!alive) return;
      if (now - lastFrame < 32) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      lastFrame = now;
      const t = (now - startMs) / 1000;
      const analyser = analyserRef.current;
      if (analyser && (phase === 'listening' || phase === 'speaking')) {
        analyser.getByteFrequencyData(freq);
        const next = Array.from({ length: BAR_COUNT }, (_, i) => {
          const idx = Math.min(freq.length - 1, Math.floor((i / BAR_COUNT) * 14) + 1);
          const raw = freq[idx] / 255;
          const shape = 1 - Math.abs(i - (BAR_COUNT - 1) / 2) / BAR_COUNT;
          return Math.round(16 + Math.min(1, raw * 1.45) * 82 * (0.6 + shape * 0.4));
        });
        setLevels(next);
      } else if (phase === 'thinking') {
        setLevels(Array.from({ length: BAR_COUNT }, (_, i) => Math.round(24 + 26 * (0.5 + 0.5 * Math.sin(t * 4.5 - i * 0.65)))));
      } else if (phase === 'speaking') {
        setLevels(
          Array.from({ length: BAR_COUNT }, (_, i) => {
            const center = 1 - Math.abs(i - (BAR_COUNT - 1) / 2) / 5;
            const wave = 0.45 + 0.55 * Math.abs(Math.sin(t * 7.2 + i * 0.9) * Math.cos(t * 2.8 - i * 0.4));
            return Math.round(18 + 74 * wave * Math.max(0.45, center));
          }),
        );
      } else {
        setLevels(Array.from({ length: BAR_COUNT }, (_, i) => Math.round(22 + 34 * (0.5 + 0.5 * Math.sin(t * 6.0 + i * 0.7)))));
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [open, phase]);

  useEffect(()=>{
    const hide=()=>{if(document.hidden) stopAll();};
    document.addEventListener('visibilitychange',hide);
    return ()=>document.removeEventListener('visibilitychange',hide);
  },[stopAll]);

  // Load latest Maestro brief and defaults when opened.
  useEffect(() => {
    if (!open) return;
    let live = true;
    setLoadingBrief(true);
    setError('');
    api.get('/api/maestro/brief')
      .then((res) => {
        if (!live) return;
        setBrief(res);
        setAutoListen(Boolean(res?.settings?.voiceAutoListen));
      })
      .catch((e) => {
        if (!live) return;
        setError(e?.message || 'Could not load Property Maestro brief.');
      })
      .finally(() => {
        if (live) setLoadingBrief(false);
      });
    return () => { live = false; };
  }, [open]);

  const changeVoice = async (value) => {
    clearTimeout(restartTimer.current);
    setSavingVoice(true);
    setError('');
    try {
      const patch = localVoices.includes(value) ? {voiceProvider:'local', localVoice:value} : {voiceProvider:value};
      const settings = await api.put('/api/maestro/settings', patch);
      setBrief(current => ({ ...current, settings }));
      window.dispatchEvent(new Event('nectar:maestro-settings'));
    } catch (err) { setError(err.message); }
    finally { setSavingVoice(false); }
  };

  const refreshBrief = async () => {
    setRefreshing(true);
    setError('');
    try {
      const res = await api.post('/api/maestro/refresh', {});
      setBrief((prev) => ({ ...(prev || {}), ...res }));
    } catch (e) {
      setError(e?.message || 'Could not refresh Property Maestro brief.');
    } finally {
      setRefreshing(false);
    }
  };

  const attachMicAnalyser = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current || phaseRef.current !== 'listening') {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      streamRef.current = stream;
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.7;
      src.connect(analyser);
      analyserRef.current = analyser;
    } catch {
      // Waveform falls back to smooth listening pulse when mic stream cannot be analysed.
    }
  };

  const startListeningRef = useRef(null);

  const speakWithBrowser = useCallback((text, onDone, reveal) => {
    const clean = cleanForSpeech(text);
    if (!clean || typeof window === 'undefined' || !window.speechSynthesis) {
      onDone?.();
      return;
    }
    const utt = new window.SpeechSynthesisUtterance(clean);
    utt.lang = 'en-GB';
    const voice = pickUkVoice();
    if (voice) utt.voice = voice;
    utt.rate = Number(briefRef.current?.settings?.voiceRate) || 1.0;
    utt.onstart = reveal;
    utt.onend = () => onDone?.();
    utt.onerror = () => onDone?.();
    window.speechSynthesis.speak(utt);
  }, []);

  const speakWithServerTts = useCallback(async (text, onDone, signal, reveal) => {
    const clean = cleanForSpeech(text);
    if (!clean) { onDone?.(); return; }
    try {
      const cfg = getServerConfig();
      const res = await fetch(`${apiBase(cfg.url)}/api/maestro/speak`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
        },
        signal, body: JSON.stringify({ text: clean, provider: 'openai_compatible' }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Voice server replied ${res.status}`);
      const blob = await res.blob();
      if (signal.aborted || !mountedRef.current || !speakingRef.current) return;
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioElRef.current = audio;

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        try {
          const ctx = new AudioCtx();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaElementSource(audio);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          analyser.smoothingTimeConstant = 0.72;
          src.connect(analyser);
          analyser.connect(ctx.destination);
          analyserRef.current = analyser;
        } catch {
          // Audio still plays cleanly with animated fallback bars.
        }
      }

      audio.onended = () => {
        if (signal.aborted) return;
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
        stopWaveform();
        onDone?.();
      };
      audio.onerror = () => {
        if (signal.aborted) return;
        stopAll();
        setError('Could not play the selected voice. Check the voice server or choose another voice.');
      };
      audio.onplaying = reveal;
      await audio.play();
    } catch (error) {
      if (signal.aborted) return;
      stopAll();
      setError(error.message || 'The selected voice is unavailable.');
    }
  }, [stopAll]);

  const finishSpeakingIfIdle = useCallback(() => {
    if (!mountedRef.current) return;
    speakingRef.current = false;
    stopWaveform();
    setPhase('idle');
    if (autoListenRef.current && startListeningRef.current) {
      clearTimeout(restartTimer.current);
      restartTimer.current=setTimeout(() => {
        if (!document.hidden && autoListenRef.current && mountedRef.current && phaseRef.current === 'idle') startListeningRef.current();
      }, 250);
    }
  }, [stopWaveform]);

  const pumpBrowserQueue = useCallback(() => {
    if (!speakingRef.current) return;
    const next = speakQueueRef.current.shift();
    if (!next) {
      if(streamingRef.current){speakingRef.current=false;setPhase('thinking');return;}
      finishSpeakingIfIdle();
      return;
    }
    speakWithBrowser(next.cleaned, () => pumpBrowserQueue(), next.reveal);
  }, [finishSpeakingIfIdle, speakWithBrowser]);

  const sendMessage = useCallback(async (message) => {
    const text = String(message || '').trim();
    if (!text) return;
    clearTimeout(restartTimer.current);
    abortRef.current?.abort();
    stopRecognition();
    stopAudio();
    stopWaveform();
    setError('');
    setInterim('');
    setTyped('');

    const userId = `u-${Date.now()}`;
    const assistantId = `a-${Date.now()}`;
    setTurns((prev) => [...prev, { id: userId, role: 'user', text }]);
    setPhase('thinking');

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const settings = briefRef.current?.settings;
    const useServerTts = settings?.voiceProvider === 'openai_compatible';
    const local = settings?.voiceProvider === 'local';
    let queue;
    const enqueueLocal = chunk => queue.add(cleanForSpeech(chunk));
    let fullText = '';
    let spokenOffset = 0;
    let started = false;
    function reveal() {
      if (ctrl.signal.aborted || !mountedRef.current) return;
      started = true;
      const reply = {id:assistantId, role:'assistant', text:fullText};
      setTurns(prev => prev.some(t=>t.id===assistantId)
        ? prev.map(t=>t.id===assistantId ? reply : t) : [...prev,reply]);
    }

    const queueBrowserChunk = (chunk) => {
      const cleaned = cleanForSpeech(chunk);
      if (!cleaned) return;
      speakQueueRef.current.push({cleaned,reveal});
      if (!speakingRef.current) {
        speakingRef.current = true;
        setPhase('speaking');
        pumpBrowserQueue();
      }
    };

    try {
      if (local) {
        queue = speechQueue(voiceContext(localContext), ctrl.signal, analyserRef, settings.localVoice, () => { reveal(); setPhase('speaking'); });
      }
      if (!useServerTts) {
        const answer = briefAnswer(text, briefRef.current?.snapshot);
        if (answer) {
          fullText = answer;
          if (!local) {
            queueBrowserChunk(answer);
            return;
          }
          for (const sentence of answer.split(/(?<=[.!?])\s+/)) enqueueLocal(sentence);
          await queue.finish();
          if (!ctrl.signal.aborted) finishSpeakingIfIdle();
          return;
        }
      }
      const cfg = getServerConfig();
      streamingRef.current=!local&&!useServerTts;
      const res = await fetch(`${apiBase(cfg.url)}/api/hermes/chat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
        },
        body: JSON.stringify({
          conversationId: convoIdRef.current,
          agent: 'maestro',
          message: text,
          voiceMode: true,
          context: pageContext({}),
        }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error || `Server replied ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let streamError = null;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const event = /^event: (\w+)/m.exec(block)?.[1];
          const raw = /^data: (.*)$/m.exec(block)?.[1];
          if (!event || !raw) continue;
          const data = JSON.parse(raw);
          if (event === 'start' && data.conversationId) {
            convoIdRef.current = data.conversationId;
            if (mountedRef.current) setConvoId(data.conversationId);
          } else if (event === 'delta' && data.text) {
            fullText += data.text;
            if (started) reveal();
            if (!useServerTts) {
              // A single stream event may contain several complete sentences.
              for (;;) {
                const match = /^([\s\S]*?[.!?])\s+/.exec(fullText.slice(spokenOffset));
                if (!match) break;
                spokenOffset += match[0].length;
                if (local) enqueueLocal(match[1]); else queueBrowserChunk(match[1]);
              }
            }
          } else if (event === 'done' && data.message?.content) {
            fullText = data.message.content;
            if (started) reveal();
          } else if (event === 'error') {
            streamError = new Error(data.error || 'Could not reach Property Maestro.');
          }
        }
      }
      if(ctrl.signal.aborted)return;
      streamingRef.current=false;
      if (streamError) throw streamError;

      if (!mountedRef.current) return;
      if (ctrl.signal.aborted) return;
      if (local) {
        for (const sentence of fullText.slice(spokenOffset).split(/(?<=[.!?])\s+/)) enqueueLocal(sentence);
        await queue.finish();
        if (!ctrl.signal.aborted) finishSpeakingIfIdle();
      } else if (useServerTts && fullText.trim()) {
        speakingRef.current = true;
        setPhase('speaking');
        await speakWithServerTts(fullText, finishSpeakingIfIdle, ctrl.signal, reveal);
      } else if (!useServerTts) {
        const tail = fullText.slice(spokenOffset).trim();
        if (tail) queueBrowserChunk(tail);
        if (!speakingRef.current) finishSpeakingIfIdle();
      } else {
        setPhase('idle');
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      ctrl.abort();
      stopAudio();
      if (err?.name !== 'AbortError' && mountedRef.current) {
        setError(err?.message || 'Could not reach Property Maestro.');
      }
      if (mountedRef.current) setPhase('idle');
    } finally {
      if (abortRef.current === ctrl) abortRef.current = null;
    }
  }, [finishSpeakingIfIdle, pumpBrowserQueue, speakWithServerTts, stopAudio, stopRecognition, stopWaveform]);

  const startListening = useCallback(async () => {
    clearTimeout(restartTimer.current);
    abortRef.current?.abort();
    stopAudio();
    stopWaveform();
    stopRecognition();
    setError('');
    if (briefRef.current?.settings?.voiceProvider==='local') {
      const ctrl = new AbortController();
      abortRef.current=ctrl;
      setPhase('preparing');
      try {
        const words = await listenLocal(voiceContext(localContext),ctrl.signal,analyserRef,()=>setPhase('transcribing'),()=>setPhase('listening'));
        if (ctrl.signal.aborted) return;
        if(!words&&autoListenRef.current){finishSpeakingIfIdle();return;}
        if (!words) throw new Error('No speech detected. Tap Talk to try again.');
        abortRef.current=null;
        sendMessage(words);
      } catch(e) {
        if (!ctrl.signal.aborted) {
          setError(e.message || 'Check microphone permissions.');
          setPhase('idle');
        }
      } finally {if(abortRef.current===ctrl) abortRef.current=null;}
      return;
    }
    const Ctor = speechCtor();
    if (!Ctor) {
      setError('Microphone dictation is not supported in this browser. Type your question below instead.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-GB';
      rec.continuous = false;
      rec.interimResults = true;
      let latestText = '';
      let finalSent = false;
      rec.onresult = (event) => {
        let built = '';
        for (let i = 0; i < event.results.length; i += 1) {
          built += `${event.results[i][0]?.transcript || ''} `;
        }
        latestText = built.trim();
        if (mountedRef.current) setInterim(latestText);
        if (event.results[event.results.length - 1]?.isFinal && latestText && !finalSent) {
          finalSent = true;
          sendMessage(latestText);
        }
      };
      rec.onerror = (event) => {
        if (!mountedRef.current) return;
        stopWaveform();
        rec.onend=rec.onresult=rec.onerror=null;
        recRef.current=null;
        setInterim('');
        if(event?.error==='no-speech'){finishSpeakingIfIdle();return;}
        if (event?.error !== 'aborted' && event?.error !== 'no-speech') {
          setError(
            event?.error === 'not-allowed'
              ? 'Microphone access was blocked. Allow microphone permission in your browser.'
              : `Listening stopped (${event?.error || 'error'}).`,
          );
        }
        setPhase('idle');
        setInterim('');
      };
      rec.onend = () => {
        recRef.current = null;
        if (!finalSent && latestText && mountedRef.current) {
          finalSent = true;
          sendMessage(latestText);
          return;
        }
        if (!finalSent && mountedRef.current) {
          finishSpeakingIfIdle();
          setInterim('');
        }
      };
      recRef.current = rec;
      setInterim('');
      setPhase('listening');
      rec.start();
      attachMicAnalyser();
    } catch (err) {
      setError(err?.message || 'Could not start microphone.');
      setPhase('idle');
    }
  }, [sendMessage, stopAudio, stopRecognition, stopWaveform,finishSpeakingIfIdle]);

  startListeningRef.current = startListening;

  const handleClose = () => {
    stopAll();
    onClose?.();
  };

  const resetChat = () => {
    stopAll();
    setTurns([]);
    setConvoId(null);
    convoIdRef.current = null;
    setError('');
  };

  const openInChat = () => {
    const id = convoIdRef.current;
    handleClose();
    navigate(id ? `/chat/${id}` : '/chat');
  };

  const local=brief?.settings?.voiceProvider==='local';
  const settings = brief?.settings;
  const voice = local ? settings.localVoice || localVoices[0] : settings?.voiceProvider || 'browser';
  const statusText = loadingBrief ? 'Loading briefing…' : ({
    preparing:'Starting microphone…', transcribing: 'Transcribing…', listening: 'Listening · pause to send',
    thinking: 'Thinking…', speaking: 'Speaking', idle: 'Ready',
  })[phase];

  return (
    <Modal night open={open} title="Property Maestro" onClose={handleClose} footer={null}>
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <Picker aria-label="Maestro voice" value={voice} disabled={!brief || savingVoice || phase !== 'idle'}
            onChange={e => changeVoice(e.target.value)}
            className="min-w-0 max-w-[58%]">
            <optgroup label="Local · Kokoro">
              {localVoices.map(id => <option key={id} value={id} disabled={brief?.localConfigured === false}>
                {id[3].toUpperCase() + id.slice(4)} · Local
              </option>)}
            </optgroup>
            <option value="browser">Browser voice</option>
            {settings?.ttsUrl && <option value="openai_compatible">{settings.ttsVoice} · Server</option>}
          </Picker>
          <Toggle checked={autoListen} onChange={setAutoListen} label="Hands-free" />
        </div>
        {brief?.localConfigured === false && (
          <p className="text-xs text-muted">Local voices need the speech service.
            {' '}<a className="underline" href="#/settings/ai" onClick={handleClose}>Voice setup</a>
          </p>
        )}
        {!loadingBrief && brief && !brief.backingAgent && (
          <Notice tone="warning">
            For live questions, <a href="#/settings/ai" onClick={handleClose} className="underline">assign an AI agent</a>.
          </Notice>
        )}
        <div className="relative">
          <VoiceWaveform mode={phase} levels={levels} />
          <div className="absolute inset-x-0 bottom-5 flex justify-center">
            <span role="status"><Tag>{savingVoice ? 'Saving voice…' : statusText}</Tag></span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          {phase === 'preparing' || phase === 'listening' || phase === 'transcribing' ? (
            <Button variant="danger" onClick={stopAll}>
              <Glyph name="stop" />Stop listening
            </Button>
          ) : phase === 'thinking' ? (
            <Button onClick={stopAll}>
              <Glyph name="stop" />Stop
            </Button>
          ) : phase === 'speaking' ? (
            <>
              <Button variant="primary" onClick={startListening}>
                <Glyph name="mic" />Interrupt &amp; talk
              </Button>
              <Button onClick={stopAll}>
                <Glyph name="stop" />Stop speaking
              </Button>
            </>
          ) : (
            <Button variant="primary" onClick={startListening} disabled={savingVoice || !brief || (!brief.backingAgent && !local)}>
              <Glyph name="mic" />Talk
            </Button>
          )}
        </div>

        {interim && (
          <div className="panel-inset px-3 py-2 text-sm text-ink">
            {interim}
          </div>
        )}

        {error && <Notice tone="warning">{error}</Notice>}

        {local && brief?.snapshot?.summary && phase === 'idle' && (
          <div className="text-center">
            <TextButton tone="muted"
              disabled={savingVoice} onClick={() => sendMessage('Read my briefing')}>Read briefing locally</TextButton>
          </div>
        )}
        {turns.length > 0 && (
          <div className="max-h-48 space-y-2 overflow-y-auto rounded-lg border border-line bg-surface p-2.5">
            {turns.map((t) => (
              <div key={t.id} className={cx('text-xs leading-relaxed', t.role === 'user' ? 'text-right' : 'text-left')}>
                <span className="font-semibold text-muted">{t.role === 'user' ? 'You' : 'Maestro'}: </span>
                <span className="text-ink">{t.text}</span>
              </div>
            ))}
            <div ref={endRef} />
          </div>
        )}

        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed.trim()) sendMessage(typed);
          }}
        >
          <div className="min-w-0 flex-1">
            <TextInput
              label="Or type a question"
              value={typed}
              onChange={setTyped}
              placeholder="How are my letting agents doing this week?"
            />
          </div>
          <Button type="submit" disabled={savingVoice || !brief || !typed.trim() || phase === 'thinking'}>Send</Button>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-xs text-muted">
          <div className="flex min-w-0 items-center gap-1">
            <IconButton icon="refresh" label="Pull latest updates" disabled={refreshing || loadingBrief} onClick={refreshBrief} />
            <span>{refreshing ? 'Refreshing…' : formatWhen(brief?.snapshot?.created_at)}</span>
          </div>
          <div className="flex items-center gap-4">
            <TextButton tone="muted" onClick={resetChat} disabled={!turns.length && !convoId}>New chat</TextButton>
            <TextButton onClick={openInChat}>Open in chat</TextButton>
          </div>
        </div>
      </div>
    </Modal>
  );
}
