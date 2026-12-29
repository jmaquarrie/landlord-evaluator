// The quiet way round Settings › Message approval for one recipe or one-shot: a warning you have to accept.
// The server keeps it, and drops it as soon as the recipe's steps change (setRecipeOverride in sendGate.js).
import { useState } from 'react';
import { Heading, Notice, TextButton } from '../../../components/ui.jsx';
import { modeOf } from '../../../lib/messageApproval.js';
import { canonicalType } from '../../../lib/recipeSteps.js';
import { londonTime } from '../../../lib/runWords.js';
import { api, useLoad } from '../../api.js';
import { ErrorNotice } from '../../components.jsx';
import FormModal from '../FormModal.jsx';

const WAYS = { 'email.send': ['recipe_email', 'emails'], 'sms.send': ['recipe_text', 'texts'], 'call.place': ['recipe_call', 'calls'] };
const listed = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** What it sends: [[way, word]]. */
const sends = (recipe) => {
  const steps = recipe?.steps || [];
  const found = steps.map((s) => WAYS[canonicalType(s.type)]).filter(Boolean);
  if (steps.some((s) => canonicalType(s.type) === 'email.send' && s.config?.channel === 'auto')) found.push(WAYS['sms.send'], WAYS['call.place']);
  return Object.values(WAYS).filter((w) => found.includes(w));
};
export const sendsMessages = (recipe) => sends(recipe).length > 0;
const put = (id, body) => api.put(`/api/recipes/${encodeURIComponent(id)}/send-override`, body);
export const askAgain = (id) => put(id, { on: false });

export function OverrideWarning({ recipe, id = recipe.id, oneShot = recipe.is_one_shot, onClose, onDone }) {
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const thing = oneShot ? 'one-shot' : 'recipe';
  const what = listed(sends(recipe).map(([, word]) => word));
  const accept = async () => {
    setBusy(true);
    setError(null);
    try { onDone(await put(id, { on: true, acknowledged: agreed })); onClose(); } catch (e) { setError(e); setBusy(false); }
  };
  return (
    <FormModal title="Send without asking me?" onClose={onClose} save={accept} saveLabel="Send without asking" cancelLabel="Keep asking me" busy={busy} enter={false} dirty={false}
      error={error} needs={[!agreed && 'your tick']}>
      <Notice tone="warning">The {what} in “{recipe.name}” will go as soon as they are ready{oneShot ? '' : ', in every run'}. You won’t read them first, and a sent message can’t be taken back.</Notice>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        <li>This {thing} no longer follows Settings › Message approval. Everything else still does.</li>
        <li>Anything it has waiting for you now goes too.</li>
        <li>If its steps change, it asks you again.</li>
      </ul>
      <label className="flex cursor-pointer items-start gap-2 text-sm font-medium">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        I understand these go without my approval
      </label>
    </FormModal>
  );
}

/** On the recipe or one-shot page: what happens before it sends, and the button to change that. */
export default function SendOverride({ recipe, dirty, save, onChange }) {
  const setting = useLoad(() => api.get('/api/message-approval').catch(() => null), 'message-approval');
  const [open, setOpen] = useState(null);
  const [error, setError] = useState(null);
  const ways = sends(recipe);
  if (!ways.length || !setting.data) return null;
  const on = recipe.send_override;
  const asks = ways.filter(([way]) => modeOf(setting.data, way) === 'ask').map(([, word]) => word);
  const start = async () => { setError(null); const saved = recipe.id && !dirty ? recipe : await save(); if (saved?.id) setOpen(saved); };
  const stop = async () => { setError(null); try { await askAgain(recipe.id); onChange(null); } catch (e) { setError(e); } };
  return (
    <div className="space-y-1.5 border-t border-line pt-3 text-sm">
      <Heading size="label">Before it sends</Heading>
      {on ? <p className="text-amber-900">Sends without asking you. You accepted this on {londonTime(on.at)}.{dirty ? ' Changing its steps turns this off when you save.' : ''}</p>
        : <p className="text-muted">{asks.length ? `You approve its ${listed(asks)} each time.` : 'Its messages go without asking, as you chose in Settings › Message approval.'}</p>}
      {on ? <TextButton onClick={stop}>Ask me again</TextButton> : asks.length > 0 && <TextButton tone="muted" onClick={start}>Send without asking me…</TextButton>}
      <ErrorNotice error={error} />
      {open && <OverrideWarning recipe={open} onClose={() => setOpen(null)} onDone={(r) => onChange(r.send_override)} />}
    </div>
  );
}
