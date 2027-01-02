import { Suspense, lazy, useState } from 'react';
import { ActionsMenu } from '../components.jsx';
import { useSession } from '../session.jsx';
import { navigate } from '../../router.js';

const ComposeEmail = lazy(() => import('./ComposeEmail.jsx'));
const AiCallModal = lazy(() => import('./AiCallModal.jsx'));
const NewSms = lazy(() => import('./NewSms.jsx'));

/**
 * Consistent top-right "+" menu across all comms tabs (Inbox, Email, WhatsApp, Calls/SMS)
 * to start a new email, WhatsApp message, SMS, AI call, or direct call.
 */
export function CommsNewMenu({ onDone }) {
  const session = useSession();
  const [modal, setModal] = useState(null);
  const close = () => {
    setModal(null);
    onDone?.();
  };

  const items = [
    session.can('email') && { label: 'New email', icon: 'mail', onClick: () => setModal('email') },
    session.isOwner && session.canOpen('whatsapp') && { label: 'New WhatsApp message', icon: 'chat', onClick: () => navigate('/whatsapp?new=1') },
    session.isOwner && session.can('calls') && { label: 'New SMS', icon: 'chat', onClick: () => setModal('sms') },
    session.isOwner && session.can('calls') && { label: 'New AI call', icon: 'phone', onClick: () => setModal('ai-call') },
    session.isOwner && session.can('calls') && { label: 'New direct call', icon: 'phone', onClick: () => navigate('/calls?dial=1') },
  ].filter(Boolean);

  if (!items.length) return null;

  return (
    <>
      <ActionsMenu icon="add" label="New message or call" items={items} />
      <Suspense fallback={null}>
        {modal === 'email' && <ComposeEmail close={close} onSent={close} />}
        {modal === 'sms' && <NewSms close={close} />}
        {modal === 'ai-call' && <AiCallModal onClose={close} onPlaced={close} />}
      </Suspense>
    </>
  );
}

/**
 * Smart unified Actions button inside any comms object (Email, WhatsApp, SMS, Call).
 * Greys out follow-up channels when the contact's email or phone is unknown.
 */
export function CommsObjectActions({ contactId = null, name = '', email = '', phone = '', onDone }) {
  const session = useSession();
  const [modal, setModal] = useState(null);
  const close = () => {
    setModal(null);
    onDone?.();
  };

  const hasEmail = Boolean(String(email || '').trim());
  const hasPhone = Boolean(String(phone || '').trim());

  const items = [
    // 1. Create / send message items
    session.can('email') && {
      label: 'Send email',
      icon: 'mail',
      disabled: !hasEmail,
      hint: hasEmail ? undefined : 'unknown',
      onClick: () => setModal('email'),
    },
    session.isOwner && session.can('calls') && {
      label: 'Send SMS',
      icon: 'chat',
      disabled: !hasPhone,
      hint: hasPhone ? undefined : 'unknown',
      onClick: () => setModal('sms'),
    },
    session.isOwner && session.canOpen('whatsapp') && {
      label: 'Send WhatsApp',
      icon: 'chat',
      disabled: !hasPhone,
      hint: hasPhone ? undefined : 'unknown',
      onClick: () => navigate(`/whatsapp/${encodeURIComponent(phone)}`),
    },
    !contactId && session.can('contacts') && {
      label: 'Create contact',
      icon: 'add',
      onClick: () => navigate('/contacts?new=1'),
    },
    'divider',
    // 2. Call & AI call
    session.isOwner && session.can('calls') && {
      label: 'Call',
      icon: 'phone',
      disabled: !hasPhone,
      hint: hasPhone ? undefined : 'unknown',
      onClick: () => navigate(`/calls?dial=${encodeURIComponent(phone)}`),
    },
    session.isOwner && session.can('calls') && {
      label: 'Make AI call',
      icon: 'phone',
      disabled: !hasPhone,
      hint: hasPhone ? undefined : 'unknown',
      onClick: () => setModal('ai-call'),
    },
    'divider',
    // 3. Attach to / Recipes & one-shots
    {
      label: 'Attach to property, project or deal',
      icon: 'link',
      onClick: () => navigate('/portfolio'),
    },
    session.isOwner && {
      label: 'Start one-shot',
      icon: 'sparkle',
      onClick: () => navigate('/recipes/one-shots'),
    },
    // 4. Contact & activity
    contactId && 'divider',
    contactId && { label: 'Open contact', icon: 'people', onClick: () => navigate(`/contact/${contactId}`) },
  ].filter(Boolean);

  return (
    <>
      <ActionsMenu label="Actions" items={items} />
      <Suspense fallback={null}>
        {modal === 'email' && (
          <ComposeEmail contactId={contactId || undefined} name={name} email={email} close={close} onSent={close} />
        )}
        {modal === 'sms' && <NewSms contactId={contactId || undefined} phone={phone} close={close} />}
        {modal === 'ai-call' && (
          <AiCallModal start={{ contactId: contactId || '', name, phone }} onClose={close} onPlaced={close} />
        )}
      </Suspense>
    </>
  );
}
