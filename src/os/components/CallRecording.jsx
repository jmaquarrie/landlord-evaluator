import { useEffect, useRef, useState } from 'react';
import { Button, Glyph, Heading, Notice } from '../../components/ui.jsx';
import { hasRecording } from '../../lib/callRecording.js';
import { recordingBlob } from '../api.js';
import { formatLondonDateTime } from './CallsInbox.jsx';

/** A call's recording: give it `key={call.id}`. The sound is fetched on Play, through the server: Vapi only gives it to your key. */
export default function CallRecording({ call }) {
  const [state, setState] = useState({ url: null, busy: false, error: null });
  const open = useRef(null);
  useEffect(() => {
    open.current = null;
    return () => { if (open.current) URL.revokeObjectURL(open.current); open.current = false; };
  }, []);
  if (!hasRecording(call)) return null;

  const play = async () => {
    setState({ url: null, busy: true, error: null });
    try {
      const url = URL.createObjectURL(await recordingBlob(call.id));
      if (open.current === false) return URL.revokeObjectURL(url); // the call was closed meanwhile
      open.current = url;
      setState({ url, busy: false, error: null });
    } catch (error) {
      if (open.current !== false) setState({ url: null, busy: false, error: error.message });
    }
  };

  return (
    <div className="panel-inset space-y-1.5 p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Heading size="label">Recording</Heading>
        {call.recording_expires_at && <span className="text-2xs text-muted">Kept until {formatLondonDateTime(call.recording_expires_at, { hour: undefined, minute: undefined })}</span>}
      </div>
      {state.url
        ? <audio controls autoPlay src={state.url} className="w-full" onError={() => setState({ url: null, busy: false, error: 'This recording could not be played.' })} />
        : <Button size="sm" disabled={state.busy} onClick={play}><Glyph name="play" />{state.busy ? 'Loading recording…' : 'Play recording'}</Button>}
      {state.error && <Notice tone="warning">{state.error}</Notice>}
    </div>
  );
}
