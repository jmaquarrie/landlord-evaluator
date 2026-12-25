import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Notice, TextArea } from '../../components/ui.jsx';
import { api } from '../api.js';

function speechCtor() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export default function VoiceNoteButton({
  contextType = 'note',
  contextLabel = '',
  label = 'Voice note',
  size = 'sm',
  onResult,
}) {
  const [open, setOpen] = useState(false);
  const [listening, setListening] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [structured, setStructured] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const recRef = useRef(null);

  const stop = () => {
    try { recRef.current?.stop(); } catch { /* ignore */ }
    recRef.current = null;
    setListening(false);
  };

  useEffect(() => () => stop(), []);

  const start = () => {
    setError('');
    const Ctor = speechCtor();
    if (!Ctor) {
      setError('Live dictation is not supported in this browser. Type or paste your note below and press Structure with AI.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-GB';
      rec.continuous = true;
      rec.interimResults = true;
      let finalChunk = transcript ? `${transcript.trim()} ` : '';
      rec.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0]?.transcript || '';
          if (event.results[i].isFinal) finalChunk += `${piece} `;
          else interim += piece;
        }
        setTranscript(`${finalChunk}${interim}`.trim());
      };
      rec.onerror = (event) => {
        setError(event?.error === 'not-allowed' ? 'Microphone access was blocked. Allow microphone permission in your browser.' : `Dictation stopped (${event?.error || 'error'}).`);
        setListening(false);
      };
      rec.onend = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch (e) {
      setError(e?.message || 'Could not start microphone.');
      setListening(false);
    }
  };

  const organise = async () => {
    stop();
    if (!transcript.trim()) { setError('Dictate or type a note first.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/api/voice/structure', {
        transcript: transcript.trim(),
        contextType,
        contextLabel,
      });
      setStructured(res);
    } catch (e) {
      setError(e?.message || 'Could not structure the note.');
    } finally {
      setBusy(false);
    }
  };

  const apply = () => {
    stop();
    const payload = structured || { summary: transcript.slice(0, 240), notes: transcript.trim(), repairs: [], tasks: [] };
    onResult?.(payload);
    setOpen(false);
    setTranscript('');
    setStructured(null);
  };

  return (
    <>
      <Button size={size} onClick={() => { setOpen(true); setError(''); setStructured(null); }}>
        {label}
      </Button>
      <Modal
        open={open}
        title={`Voice note${contextLabel ? ` · ${contextLabel}` : ''}`}
        onClose={() => { stop(); setOpen(false); }}
        footer={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button onClick={() => { stop(); setOpen(false); }}>Cancel</Button>
            <Button disabled={busy || !transcript.trim()} onClick={organise}>
              {busy ? 'Organising…' : 'Structure with AI'}
            </Button>
            <Button variant="primary" disabled={!transcript.trim()} onClick={apply}>
              Insert note
            </Button>
          </div>
        )}
      >
        <div className="space-y-3">
          {error && <Notice tone="warning">{error}</Notice>}
          <div className="flex items-center gap-2">
            <Button variant={listening ? 'danger' : 'primary'} size="sm" onClick={listening ? stop : start}>
              {listening ? 'Stop dictation' : 'Start dictation'}
            </Button>
            <span className="text-xs text-muted">
              {listening ? 'Listening (en-GB)… speak clearly.' : 'Tap Start dictation or type directly below.'}
            </span>
          </div>
          <TextArea
            label="Transcript"
            rows={5}
            value={transcript}
            onChange={setTranscript}
            placeholder="Walk around the property and talk through condition, repairs needed, and next steps…"
          />
          {structured && (
            <div className="space-y-2 rounded-lg border border-line bg-paper p-3 text-xs">
              <div className="font-semibold text-ink">Structured summary</div>
              <p className="text-ink">{structured.summary}</p>
              {structured.repairs?.length > 0 && (
                <div>
                  <div className="font-semibold text-ink">Repairs spotted</div>
                  <ul className="list-disc pl-4 text-muted">
                    {structured.repairs.map((r, i) => <li key={i}>{r}</li>)}
                  </ul>
                </div>
              )}
              {structured.tasks?.length > 0 && (
                <div>
                  <div className="font-semibold text-ink">Follow-up tasks</div>
                  <ul className="list-disc pl-4 text-muted">
                    {structured.tasks.map((t, i) => <li key={i}>{t}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}
