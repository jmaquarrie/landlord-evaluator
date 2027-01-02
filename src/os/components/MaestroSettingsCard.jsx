// Settings > AI and Hermes: Property Maestro periodic brief & voice response settings.
import { localVoices } from '../../lib/maestroVoices.js';
import { playLocal, voiceContext } from '../localVoice.js';
import { useEffect, useRef, useState } from 'react';
import { Button, Card, Notice, RefreshButton, Select, TextInput, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const INTERVAL_OPTIONS = [
  { value: '0', label: 'Off (manual only)' },
  { value: '1', label: 'Every hour' },
  { value: '4', label: 'Every 4 hours' },
  { value: '12', label: 'Every 12 hours' },
  { value: '24', label: 'Daily' },
];

const RATE_OPTIONS = [
  { value: '0.9', label: '0.9× (slightly slower)' },
  { value: '1', label: '1.0× (normal)' },
  { value: '1.1', label: '1.1× (slightly faster)' },
  { value: '1.2', label: '1.2× (brisk)' },
];

function formatWhen(iso) {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function MaestroSettingsCard() {
  const data = useLoad(() => api.get('/api/maestro/brief'), 'maestro-settings');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [ttsUrlDraft, setTtsUrlDraft] = useState(null);
  const [ttsModelDraft, setTtsModelDraft] = useState(null);
  const [ttsVoiceDraft, setTtsVoiceDraft] = useState(null);
  useEffect(() => {
    const reload = () => data.reload();
    window.addEventListener('nectar:maestro-settings', reload);
    return () => window.removeEventListener('nectar:maestro-settings', reload);
  }, [data.reload]);
  const preview = useRef(null);
  const context = useRef(null);
  const [playing,setPlaying] = useState(false);
  useEffect(()=>()=>{preview.current?.abort();context.current?.close().catch(()=>{});},[]);
  const sample = async () => {
    if (playing) {preview.current?.abort();return;}
    const ctrl = new AbortController();
    preview.current=ctrl;
    setPlaying(true);
    setError(null);
    try {
      await playLocal(voiceContext(context),'Good morning. Your letting agent has confirmed the repair for next Tuesday.',ctrl.signal);
    } catch(e) {if(!ctrl.signal.aborted)setError(e);}
    finally {preview.current=null;setPlaying(false);}
  };
  const [nickname,rename]=useState(null);
  const [ttsKey, setTtsKey] = useState('');

  if (data.loading && !data.data) return <Loading />;
  if (data.error && !data.data) return <ErrorNotice error={data.error} onRetry={data.reload} />;

  const settings = data.data?.settings || {};
  const snapshot = data.data?.snapshot || null;
  const backingName = data.data?.backingName || null;
  const facts = snapshot?.facts || {};

  const save = async (patch, note = 'Property Maestro settings saved.') => {
    setError(null);
    setMsg('');
    setSaving(true);
    try {
      const updated = await api.put('/api/maestro/settings', patch);
      data.setData((prev) => ({ ...(prev || {}), settings: updated }));
      setMsg(note);
      if (patch.assistantName) rename(null);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const refreshNow = async () => {
    setError(null);
    setMsg('');
    setRefreshing(true);
    try {
      const res = await api.post('/api/maestro/refresh', {});
      data.setData((prev) => ({ ...(prev || {}), snapshot: res.snapshot, backingAgent: res.backingAgent, backingName: res.backingName }));
      setMsg(`Brief refreshed (${res.snapshot?.via === 'ai' ? 'AI summary' : 'live rules'}).`);
    } catch (e) {
      setError(e);
    } finally {
      setRefreshing(false);
    }
  };

  const saveTtsKey = async () => {
    setError(null);
    setMsg('');
    setSaving(true);
    try {
      const res = await api.put('/api/maestro/tts-key', { key: ttsKey });
      data.setData((prev) => ({ ...(prev || {}), settings: { ...(prev?.settings || {}), hasTtsKey: res.hasTtsKey } }));
      setTtsKey('');
      setMsg(res.hasTtsKey ? 'TTS API key saved.' : 'TTS API key cleared.');
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  const ttsUrl = ttsUrlDraft ?? settings.ttsUrl ?? '';
  const ttsModel = ttsModelDraft ?? settings.ttsModel ?? 'tts-1';
  const ttsVoice = ttsVoiceDraft ?? settings.ttsVoice ?? 'onyx';

  return (
    <Card
      title="Property Maestro"
      info="Pulls updates across properties, letting agents, rent, compliance and tasks"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={saving || playing} onClick={() => window.dispatchEvent(new Event('nectar:voice-maestro'))}>Open voice</Button>
          <RefreshButton label="Refresh brief now" busy={refreshing} onClick={refreshNow} />
        </div>
      }
    >
      <div className="space-y-4">
        {msg && <Notice tone="success">{msg}</Notice>}
        {error && <ErrorNotice error={error} />}

        <div className="panel-inset space-y-1 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-ink">
              {backingName ? `Hermes agent: ${backingName}` : 'No Hermes agent assigned yet'}
            </span>
            <span className="text-muted">Last pulled: {formatWhen(snapshot?.created_at)}</span>
          </div>
          <p className="text-ink">{snapshot?.headline || 'No brief pulled yet. Click Refresh brief now.'}</p>
          {snapshot && (
            <p className="text-muted">
              {facts.portfolio?.activeProperties ?? 0} properties · {facts.agentManagement?.openCommitments ?? 0} open agent promises · {facts.rentLedger?.issueCount ?? 0} rent issues · {facts.compliance?.expiredCount ?? 0} overdue certs · {facts.inbox?.pendingApprovals ?? 0} pending approvals
            </p>
          )}
          <p className="text-muted">
            To choose which Hermes agent answers here, pick it for <strong>Property Maestro</strong> under Advanced Maestro settings.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2">
            <TextInput label="Name in conversation" value={nickname??settings.assistantName??'Maestro'} onChange={rename} hint="Up to 32 letters, spaces, hyphens or apostrophes."/>
            {nickname!==null && <Button disabled={saving||!/^['\p{L} -]{1,32}$/u.test(nickname.trim())} onClick={()=>save({assistantName:nickname.trim()})}>Save name</Button>}
          </div>
          <Select label="Response style" value={settings.tone||'direct'} disabled={saving} onChange={tone=>save({tone})}
            options={[{value:'direct',label:'Direct and concise'},{value:'supportive',label:'Warm and supportive'},{value:'analytical',label:'Analytical and detailed'}]}/>
          <Toggle
            checked={settings.enabled !== false}
            disabled={saving}
            onChange={(v) => save({ enabled: v })}
            label="Refresh briefing automatically"
            info="Runs in the background via Autopilot"
          />
          <Toggle
            checked={!!settings.specialistRouting}
            disabled={saving}
            onChange={v=>save({specialistRouting:v})}
            label="Let Maestro use assigned specialists"
            info="Clear requests for recipes, email drafts, deal research or investment analysis can go to the assigned agent, including recent conversation, files and portfolio context. One agent answers each turn."
          />
          <Toggle
            checked={settings.useAiSynthesis !== false}
            disabled={saving}
            onChange={(v) => save({ useAiSynthesis: v })}
            label="AI executive summary"
            info="Uses the assigned Property Maestro agent (falls back to rules if unavailable)"
          />
          <Select
            label="Refresh interval"
            disabled={saving}
            value={String(settings.syncHours ?? 4)}
            onChange={(v) => save({ syncHours: Number(v) })}
            options={INTERVAL_OPTIONS}
          />
          <Select
            label="Voice engine"
            disabled={saving}
            value={settings.voiceProvider || 'browser'}
            onChange={(v) => save({ voiceProvider: v })}
            options={[
              { value: 'local', label: 'Local · Kokoro and Whisper' },
              { value: 'browser', label: 'Browser voice (free, instant)' },
              { value: 'openai_compatible', label: 'OpenAI-compatible TTS (OpenAI / Kokoro)' },
            ]}
          />
          <Select
            label="Speaking speed"
            disabled={saving}
            value={String(settings.voiceRate ?? 1)}
            onChange={(v) => save({ voiceRate: Number(v) })}
            options={RATE_OPTIONS}
          />
          <Toggle
            checked={Boolean(settings.voiceAutoListen)}
            disabled={saving}
            onChange={(v) => save({ voiceAutoListen: v })}
            label="Hands-free auto-listen"
            info="Start listening again automatically after Maestro finishes speaking"
          />
        </div>

        {data.data?.localConfigured === false && (
          <Notice tone="warning">George, Lewis, Daniel and Fable require the private speech worker. On Debian/Proxmox LXC run deploy/setup-voice-lxc.sh, with Docker add docker-compose.voice.yml, or set MAESTRO_LOCAL_URL to your private worker.</Notice>
        )}
        {settings.voiceProvider === 'local' && (
          <div className="space-y-2">
            <Select label="British voice" disabled={saving || playing} value={settings.localVoice}
              onChange={localVoice=>save({localVoice})} options={localVoices.map(value=>({value,label:value[3].toUpperCase()+value.slice(4)}))}/>
            <Button disabled={saving} onClick={sample}>{playing?'Stop preview':'Preview voice'}</Button>
            <p className="text-xs text-muted">Requires the local speech container. Audio stays on your server. Read briefing locally uses no new AI credits. Other questions can use your selected AI agent.</p>
          </div>
        )}
        {settings.voiceProvider === 'openai_compatible' && (
          <div className="space-y-3 rounded-lg border border-line p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <TextInput
                label="TTS endpoint URL"
                value={ttsUrl}
                onChange={setTtsUrlDraft}
                placeholder="https://api.openai.com/v1"
              />
              <TextInput
                label="Model"
                value={ttsModel}
                onChange={setTtsModelDraft}
                placeholder="tts-1"
              />
              <TextInput
                label="Voice"
                value={ttsVoice}
                onChange={setTtsVoiceDraft}
                placeholder="onyx"
              />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Button
                disabled={saving}
                onClick={() => save({ ttsUrl: ttsUrl.trim(), ttsModel: ttsModel.trim(), ttsVoice: ttsVoice.trim() }, 'TTS settings saved.')}
              >
                Save TTS settings
              </Button>
              <div className="min-w-[200px] flex-1">
                <TextInput
                  label={`TTS API key (${settings.hasTtsKey ? 'saved' : 'none saved'})`}
                  type="password"
                  value={ttsKey}
                  onChange={setTtsKey}
                  placeholder="Optional for local Kokoro/Piper"
                />
              </div>
              <Button disabled={saving} onClick={saveTtsKey}>
                {ttsKey.trim() ? 'Save key' : 'Clear key'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}
