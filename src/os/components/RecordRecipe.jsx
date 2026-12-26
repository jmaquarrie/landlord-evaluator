import { ENROL_RECORD_BY_KEY } from '../../lib/recipeEnrolment.js';
import ObjectActions from './ObjectActions.jsx';
import {ActivityButton} from '../components/Activity.jsx';
import { lazy, Suspense, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { navigate } from '../../router.js';
import AiCallModal from './AiCallModal.jsx';
import { noticeDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';

const EnrolRecords = lazy(() => import('./EnrolRecords.jsx'));
const Run = lazy(() => import('../pages/RecipesPage.jsx').then(m => ({default:m.StartRunModal})));

// Every menu ends Ignore, Activity, Delete (F-514): `children` come first, `ignore` above Activity and `last` at the bottom.
export default function RecordRecipe({type, record, hideActivity = false, children, ignore, last, allowRecipe=true, size}) {
  const {isOwner, status} = useSession();
  const [open,setOpen]=useState(false);
  const [enrolling,setEnrolling]=useState(false);
  const [calling,setCalling]=useState(false);
  const enabled=isOwner && status==='ready' && !record.deleted_at;
  if(!enabled && !children && !last) return null;
  const contact = type === 'contact';
  const email = type === 'email';
  const initialInputs = {
    recordType:type, recordId:record.id,
    name:type==='deal' ? record.agentName||record.agent : contact ? record.name : email ? record.from_name || record.contact_name : '',
    phone:record.phone || record.agentPhone || '', email:email ? record.from_address : record.email || record.agentEmail || '',
    contactId: contact ? record.id : type === 'property' ? record.letting_agent_id : record.contact_id,
    propertyId: type === 'property' ? record.id : record.property_id,
  };
  // An email you sent is attached by who it went to, as its sender is you.
  const oneShotFor = !email || allowRecipe ? encodeURIComponent(type)+'&target='+encodeURIComponent(record.id)
    : record.known_contact ? 'contact&target='+encodeURIComponent(record.known_contact.id) : 'new';
  return <>
    <ObjectActions size={size}>
      {children}
      {enabled && allowRecipe && <>
        <Button size="sm" onClick={()=>setOpen(true)}>Attach recipe</Button>
        <Button size="sm" onClick={()=>setEnrolling(true)}>Enrol several in a recipe</Button>
      </>}
      {enabled && ENROL_RECORD_BY_KEY[type] && <Button size="sm" href={'#/recipes/data?type='+type+'&record='+encodeURIComponent(record.id)}>Automations</Button>}
      {enabled && (allowRecipe || email) && <Button size="sm" onClick={()=>navigate('/recipes/new?once='+oneShotFor)}>New one-shot</Button>}
      {enabled && email && <Button size="sm" onClick={()=>setCalling(true)}>AI call</Button>}
      {ignore}
      {enabled && !hideActivity && !['contact','company'].includes(type) && <ActivityButton type={type} id={record.id}/>}
      {last}
    </ObjectActions>
    {calling && <AiCallModal onClose={()=>setCalling(false)} onPlaced={name=>noticeDialog({title:`Calling ${name}`,message:'The recording and summary show in Calls when the call ends.'})}
      start={{contactId:record.known_contact?.id, name:record.direction==='out' ? record.counterpart : record.from_name || record.from_address,
        propertyId:record.property_id, goal:record.subject ? `Follow up on the email “${record.subject.replace(/^((re|fw|fwd):\s*)+/i,'')}”` : ''}}/>}
    {enrolling && <Suspense fallback={null}><EnrolRecords recordType={type} recordIds={[record.id]} onClose={()=>setEnrolling(false)}/></Suspense>}
    {open && <Suspense fallback="Loading recipes…"><Run key={record.id} record={record} recordType={type} initialInputs={initialInputs} onClose={() => setOpen(false)}/></Suspense>}
  </>;
}
