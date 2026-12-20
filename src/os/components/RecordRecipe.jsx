import {ActivityButton} from '../components/Activity.jsx';
import { lazy, Suspense, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { useSession } from '../session.jsx';

const Run = lazy(() => import('../pages/RecipesPage.jsx').then(m => ({default:m.StartRunModal})));

export default function RecordRecipe({type, record}) {
  const {isOwner, status} = useSession();
  const [open,setOpen] = useState(false);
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
    {!['contact','company'].includes(type) && <ActivityButton type={type} id={record.id}/>}
    <Button onClick={() => setOpen(true)}>Add recipe</Button>
    {open && <Suspense fallback="Loading recipes…"><Run key={record.id} record={record} recordType={type} initialInputs={initialInputs} onClose={() => setOpen(false)}/></Suspense>}
  </>;
}
