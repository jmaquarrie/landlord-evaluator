import {ActivityButton} from '../components/Activity.jsx';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useSession } from '../session.jsx';

const Run = lazy(() => import('../pages/RecipesPage.jsx').then(m => ({default:m.StartRunModal})));

export default function RecordRecipe({type, record, hideActivity = false}) {
  const {isOwner, status} = useSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = (e) => { if (!ref.current?.contains(e.target)) setMenuOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  if (!isOwner || status !== 'ready' || record.deleted_at) return null;
  const contact = type === 'contact';
  const email = type === 'email';
  const initialInputs = {
    recordType:type, recordId:record.id,
    name:contact ? record.name : email ? record.from_name || record.contact_name : '',
    phone:record.phone || '', email:email ? record.from_address : record.email || '',
    contactId: contact ? record.id : type === 'property' ? record.letting_agent_id : record.contact_id,
    propertyId: type === 'property' ? record.id : record.property_id,
  };
  return <>
    {!hideActivity && !['contact','company'].includes(type) && <ActivityButton type={type} id={record.id}/>}
    <div ref={ref} className="relative inline-block">
      <Button size="sm" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
        Add recipe ▾
      </Button>
      {menuOpen && (
        <div role="menu" aria-label="Recipe options" className="absolute right-0 top-full z-40 mt-1 w-64 rounded-xl border border-line bg-white py-1 text-left shadow-float">
          <button
            type="button"
            role="menuitem"
            onClick={() => { setMenuOpen(false); setOpen(true); }}
            className="block w-full px-3 py-2 text-left hover:bg-paper"
          >
            <div className="text-xs font-semibold text-ink">Attach recipe</div>
            <div className="text-[11px] text-muted">Run an existing reusable recipe on this record</div>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => { setMenuOpen(false); navigate('/recipes/new'); }}
            className="block w-full px-3 py-2 text-left hover:bg-paper"
          >
            <div className="text-xs font-semibold text-ink">New recipe</div>
            <div className="text-[11px] text-muted">Reusable across objects using data snippets</div>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              navigate(`/recipes/new?once=${encodeURIComponent(type)}&target=${encodeURIComponent(record.id)}`);
            }}
            className="block w-full px-3 py-2 text-left hover:bg-paper"
          >
            <div className="text-xs font-semibold text-ink">New one-shot</div>
            <div className="text-[11px] text-muted">Runs once for this record using the builder</div>
          </button>
        </div>
      )}
    </div>
    {open && <Suspense fallback="Loading recipes…"><Run key={record.id} record={record} recordType={type} initialInputs={initialInputs} onClose={() => setOpen(false)}/></Suspense>}
  </>;
}
