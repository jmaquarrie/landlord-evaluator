import ObjectActions from './ObjectActions.jsx';
import {ActivityButton} from '../components/Activity.jsx';
import { lazy, Suspense, useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { chooseOneShot } from './OneShotChooser.jsx';
import { startCall } from './DirectCall.jsx';
import AiCallModal from './AiCallModal.jsx';
import { noticeDialog } from '../ConfirmDialog.jsx';
import { useSession } from '../session.jsx';

const EnrolRecords = lazy(() => import('./EnrolRecords.jsx'));
const Run = lazy(() => import('../pages/RecipesPage.jsx').then(m => ({default:m.StartRunModal})));

// Every menu ends Ignore, Activity, Delete (F-514): `children` come first, `ignore` above Activity and `last` at the bottom.
export default function RecordRecipe({type, record, hideActivity = false, children, ignore, last, allowRecipe=true, size}) {
  const {isOwner, isAdmin, can, status} = useSession();
  const [open,setOpen]=useState(false);
  const [enrolling,setEnrolling]=useState(false);
  const [calling,setCalling]=useState(false);
  const enabled=isOwner && status==='ready' && !record.deleted_at;
  const recipes=enabled && can('recipes');
  const calls=enabled && can('calls');
  if(!recipes && !(calls && type==='email') && !(enabled && isAdmin) && !children && !ignore && !last) return null;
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
  const oneShotFor = !email || allowRecipe ? { type, id: record.id, name: record.name || record.address || record.subject || record.title, record, inputs: initialInputs }
    : record.known_contact ? { type: 'contact', id: record.known_contact.id, name: record.known_contact.name } : null;
  return <>
    <ObjectActions size={size}>
      {children}
      {recipes && allowRecipe && <>
        <Button size="sm" onClick={()=>setOpen(true)}>Attach recipe</Button>
        <Button size="sm" onClick={()=>setEnrolling(true)}>Enrol several in a recipe</Button>
      </>}
      {recipes && (allowRecipe || email) && <Button size="sm" onClick={()=>chooseOneShot(oneShotFor)}>Enrol in a one-shot</Button>}
      {calls && email && record.known_contact && <Button size="sm" onClick={()=>startCall({contactId:record.known_contact.id,name:record.known_contact.name,propertyId:record.property_id,source:{type:'email',id:record.id}})}>Call</Button>}
      {calls && recipes && email && <Button size="sm" onClick={()=>setCalling(true)}>AI call</Button>}
      {ignore}
      {enabled && isAdmin && !hideActivity && !['contact','company'].includes(type) && <ActivityButton type={type} id={record.id}/>}
      {last}
    </ObjectActions>
    {calling && <AiCallModal source={{type:'email',id:record.id}} onClose={()=>setCalling(false)} onPlaced={name=>noticeDialog({title:`Calling ${name}`,message:'The recording and summary show in Calls when the call ends.'})}
      start={{contactId:record.known_contact?.id, name:record.direction==='out' ? record.counterpart : record.from_name || record.from_address,
        propertyId:record.property_id, goal:record.subject ? `Follow up on the email “${record.subject.replace(/^((re|fw|fwd):\s*)+/i,'')}”` : ''}}/>}
    {enrolling && <Suspense fallback={null}><EnrolRecords recordType={type} recordIds={[record.id]} onClose={()=>setEnrolling(false)}/></Suspense>}
    {open && <Suspense fallback="Loading recipes…"><Run key={record.id} record={record} recordType={type} initialInputs={initialInputs} onClose={() => setOpen(false)}/></Suspense>}
  </>;
}
