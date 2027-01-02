import { Button, Glyph, TextButton } from '../../components/ui.jsx';
import { useSession } from '../session.jsx';

/** Opens a new calendar event. With `callId` it is filled in from that call, or from one follow-up of it (`about`). `text` makes it match Add task beside it (F-617). */
export default function EventLink({ variant, callId, about, text, className, menu }) {
  const session = useSession();
  if (!session.isOwner || !session.can('calendar')) return null;
  const href = `#/viewings?event=1${callId ? `&call=${encodeURIComponent(callId)}${about ? `&about=${encodeURIComponent(about)}` : ''}` : ''}`;
  if (text) return <TextButton tone="muted" href={href} className={className}><Glyph name="add" />Add event</TextButton>;
  return <Button role={menu ? 'menuitem' : undefined} variant={variant} href={href}>Add event</Button>;
}
