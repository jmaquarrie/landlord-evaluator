import { Button } from '../../components/ui.jsx';
import { useSession } from '../session.jsx';

export default function EventLink({ size = 'sm' }) {
  return useSession().isOwner ? <Button size={size} href="#/viewings?event=1">New event</Button> : null;
}
