import { Button } from '../../components/ui.jsx';
import { useSession } from '../session.jsx';

/** Opens a new calendar event. With `callId` it is filled in from that call, or from one follow-up of it (`about`). */
export default function EventLink({ size = 'sm', variant, callId, about }) {
  const session = useSession();
  if (!session.isOwner || !session.can('calendar')) return null;
  const from = callId ? `&call=${encodeURIComponent(callId)}${about ? `&about=${encodeURIComponent(about)}` : ''}` : '';
  return <Button size={size} variant={variant} href={`#/viewings?event=1${from}`}>New event</Button>;
}
