// The email window: from one of your accounts, to one person, with help from AI to draft it. Opened blank
// from Email, from a contact, and from a deal with its listing contact filled in (F-507).
import { useId, useState } from 'react';
import { Button, Input, Modal, Notice, Select, TextBox, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';

/** A new email to one person. Without `email` it starts blank and you type the address (F-574). It goes out once "Approve and send" is pressed. */
export default function ComposeEmail({name='',email='',contactId,dealId,startSubject='',startBody='',beforeSend,close}) {
  const settings=useLoad(()=>api.get('/api/email/settings').then(s=>(s.accounts || []).map(a=>a.address)),'sender-addresses');
  const addresses=email.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]+/g) || [];
  const blank=!addresses.length;
  const known=useLoad(()=>blank ? api.get('/api/contacts',{limit:5000,sort:'name'}) : Promise.resolve([]),'compose-contacts-'+blank);
  const listId=useId();
  const [typed,setTyped]=useState('');
  const [picked,setPicked]=useState(addresses[0]);
  const to=blank ? (/^[\w.+'-]+@[\w.-]+\.[a-z]{2,}$/i.test(typed.trim()) ? typed.trim().toLowerCase() : '') : picked;
  const who=blank ? (known.data || []).find(c=>to && (c.email || '').toLowerCase().includes(to)) : null;
  const called=name || who?.name || '';
  const [from,setFrom]=useState('');
  const [subject,setSubject]=useState(startSubject);
  const [body,setBody]=useState(startBody);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const [sent,setSent]=useState(false);
  const mailbox=(from || settings.data?.[0] || '').trim().toLowerCase();
  async function submit(draft) {
    setBusy(true);setError(null);
    try {
      if(draft) {
        const r=await api.post('/api/recipes/email-template',{topic:[subject,body].join('\n')});
        setSubject(r.subject.replaceAll('{{name}}',called || 'there'));
        setBody(r.body.replaceAll('{{name}}',called || 'there'));
      } else {
        await beforeSend?.(); // the server checks the address against the saved deal
        await api.post('/api/email/compose',{mailbox,to,contactId,dealId,subject,body,...(blank && {blank:true})});
        setSent(true);
      }
    } catch(e){setError(e);} finally {setBusy(false);}
  }
  return <Modal open title={blank ? 'New email' : 'Email '+name} onClose={close} footer={sent ? <Button onClick={close}>Close</Button> : <>
    <Button disabled={busy || !(subject || body).trim()} onClick={()=>submit(true)}>Help me draft</Button>
    <Button variant="primary" disabled={busy || !to || !mailbox || !subject.trim() || !body.trim() || body.trim()===startBody.trim() || /\{\{/.test(subject+body)} onClick={()=>submit(false)}>Approve and send</Button>
  </>}>
    {sent ? <Notice tone="success">Queued for delivery from {mailbox}.</Notice> : <div className="space-y-3">
      <ErrorNotice error={error || settings.error}/>
      {error && <a href="#/settings/ai" className="text-sm underline">AI settings</a>}
      <Select label="From" value={mailbox} onChange={setFrom} options={(settings.data || []).map(a=>({value:a.trim().toLowerCase(),label:a}))}/>
      {!mailbox && <a href="#/settings/email" className="text-sm underline">Add your email accounts in Settings › Email</a>}
      {blank ? <><TextInput label="To" type="email" autoFocus list={listId} value={typed} onChange={setTyped} placeholder="name@example.com" hint={who ? who.name : undefined}/>
        <datalist id={listId}>{(known.data || []).filter(c=>c.email).map(c=><option key={c.id} value={c.email}>{c.name}</option>)}</datalist></>
        : <Select label="To" value={picked} onChange={setPicked} options={addresses.map(a=>({value:a,label:a}))}/>}
      <Input aria-label="Subject" className="w-full" placeholder="Subject" value={subject} onChange={e=>setSubject(e.target.value)}/>
      <TextBox aria-label="Message" className="w-full" rows={9} placeholder="Write your message or give AI a topic" value={body} onChange={e=>setBody(e.target.value)}/>
    </div>}
  </Modal>;
}
