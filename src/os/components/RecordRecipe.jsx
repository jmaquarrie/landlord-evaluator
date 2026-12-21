import ObjectActions from './ObjectActions.jsx';
import {ActivityButton} from '../components/Activity.jsx';
import { lazy, Suspense, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import { useSession } from '../session.jsx';

const Run = lazy(() => import('../pages/RecipesPage.jsx').then(m => ({default:m.StartRunModal})));

export default function RecordRecipe({type, record, hideActivity = false, children, allowRecipe=true}) {
  const {isOwner, status} = useSession();
  const [open,setOpen]=useState(false);
  const enabled=isOwner && status==='ready' && !record.deleted_at;
  if(!enabled && !children) return null;
  const contact = type === 'contact';
  const email = type === 'email';
  const initialInputs = {
    recordType:type, recordId:record.id,
    name:type==='deal' ? record.agentName||record.agent : contact ? record.name : email ? record.from_name || record.contact_name : '',
    phone:record.phone || record.agentPhone || '', email:email ? record.from_address : record.email || record.agentEmail || '',
    contactId: contact ? record.id : type === 'property' ? record.letting_agent_id : record.contact_id,
    propertyId: type === 'property' ? record.id : record.property_id,
  };
  return <>
    <ObjectActions>
      {children}
      {enabled && !hideActivity && !['contact','company'].includes(type) && <ActivityButton type={type} id={record.id}/>}
      {enabled && allowRecipe && <>
        <Button size="sm" onClick={()=>setOpen(true)}>Attach recipe</Button>
        <Button size="sm" onClick={()=>navigate('/recipes/new')}>New recipe</Button>
        <Button size="sm" onClick={()=>navigate('/recipes/new?once='+encodeURIComponent(type)+'&target='+encodeURIComponent(record.id))}>New one-shot</Button>
      </>}
    </ObjectActions>
    {open && <Suspense fallback="Loading recipes…"><Run key={record.id} record={record} recordType={type} initialInputs={initialInputs} onClose={() => setOpen(false)}/></Suspense>}
  </>;
}
