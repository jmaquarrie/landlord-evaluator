import {useSession} from '../session.jsx';

// size 'md' lines up with the buttons in a page header.
export default function EventLink({ size, label = '+ Event' }) {
  const session=useSession();
  if(!session.isOwner) return null;
  return <a href="#/viewings?event=1" className={size === 'md'
    ? 'inline-flex h-8 min-h-[34px] shrink-0 items-center whitespace-nowrap rounded-lg border border-line bg-white px-2.5 text-[13px] font-medium text-ink shadow-card transition hover:bg-paper sm:min-h-0'
    : 'inline-flex shrink-0 items-center rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-brand hover:bg-paper'}>{label}</a>;
}
