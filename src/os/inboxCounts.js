import { watchInbox } from './inboxRefresh.js';
// Menu badges and inbox pages share one result per channel and signed-in account.
import { createContext, createElement, useContext, useEffect } from 'react';
import { api, useLoad } from './api.js';
import { useSession } from './session.jsx';
import { getServerConfig } from '../state/sync.js';

const Inbox = createContext(null);
export const useInboxCounts = () => useContext(Inbox);

export function InboxProvider({ children }) {
  const session = useSession();
  const ready = session.status === 'ready' && session.isOwner;
  const email = ready && session.can('email');
  const calls = ready && session.can('calls');
  const account = JSON.stringify([getServerConfig().url, session.me?.user?.id]);
  const mail = useLoad(() => email ? api.get('/api/email/counts') : null, email && account);
  const phone = useLoad(() => calls ? api.get('/api/calls/summary') : null, calls && account);
  const timed = Boolean(mail.data?.later || phone.data?.nextReminder);
  useEffect(() => {
    if (email || calls) return watchInbox(email && mail.reload, calls && phone.reload, timed);
  }, [email, calls, timed, mail.reload, phone.reload]);
  return createElement(Inbox.Provider, { value: { mail, phone } }, children);
}
