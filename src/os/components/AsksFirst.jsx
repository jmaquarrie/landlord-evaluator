// Whether a message you send goes straight out or waits for your approval (Settings › Message approval).
// This only words the button: the server decides (server/src/domain/sendGate.js).
import { modeOf } from '../../lib/messageApproval.js';
import { api, useLoad } from '../api.js';
import { showToast } from '../toast.js';

/** True when this way of sending asks first. */
export function useAsksFirst(way) {
  const load = useLoad(() => api.get('/api/message-approval').catch(() => null), 'message-approval');
  return Boolean(load.data) && modeOf(load.data, way) === 'ask';
}

export const AsksFirstHint = () => <>You asked to approve these first. Change it in <a className="underline" href="#/settings/sending">Settings › Message approval</a>.</>;

/** Whatever the server returned after Send: is it still waiting for you? */
export const isWaiting = (res) => {
  const a = res?.approval || res;
  return ['pending', 'proposed', 'waiting'].includes(a?.status) || a?.queued === true;
};
export const sentWords = (res, sent) => (isWaiting(res) ? 'It’s waiting for your approval on Today.' : sent);

/** Tells you what became of it. */
export function saySent(res, sent) {
  if (res?.status === 'failed') { showToast(res.result?.error ? `Not sent. ${res.result.error}` : 'It could not be sent.', { tone: 'danger', duration: 8000 }); return; }
  showToast(sentWords(res, sent), { tone: isWaiting(res) ? 'warning' : 'success' });
  window.dispatchEvent(new Event('nectar:approvals'));
}
