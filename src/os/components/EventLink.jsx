import {useSession} from '../session.jsx';

export default function EventLink() {
  const session=useSession();
  if(!session.isOwner) return null;
  return <a href="#/viewings?event=1" className="inline-flex shrink-0 items-center rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-teal hover:bg-paper">+ Event</a>;
}
