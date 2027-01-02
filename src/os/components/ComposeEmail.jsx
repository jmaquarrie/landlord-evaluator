import AgentPurpose from './AgentPurpose.jsx';
// The email window: from one of your accounts, to one person, with help from AI to draft it. Opened blank
// from Email, from a contact, and from a deal with its listing contact filled in (F-507).
import { useId, useState } from 'react';
import { Button, Glyph, Modal, Notice, Select, TextArea, TextInput } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import FormModal from './FormModal.jsx';
import { AsksFirstHint, isWaiting, useAsksFirst } from './AsksFirst.jsx';

/** A new email to one person. Without `email` it starts blank and you type the address (F-574). It goes out once "Send" is pressed.
 * `invoice` attaches its PDF: that message is ready to send as it is. */
export default function ComposeEmail({purpose,setPurpose,onSent,name='',email='',contactId,dealId,projectId,startSubject='',startBody='',beforeSend,invoice=null,close}) {
  const settings=useLoad(()=>api.get('/api/email/settings').then(s=>({via:s.sendVia || 'hermes',addresses:(s.accounts || []).map(a=>a.address)})),'sender-accounts');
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
  const [sent,setSent]=useState(null);
  const asks=useAsksFirst('direct_email');
  const mailbox=(from || settings.data?.addresses[0] || '').trim().toLowerCase();
  async function submit(draft) {
    setBusy(true);setError(null);
    try {
      if(draft) {
        const r=await api.post('/api/recipes/email-template',{topic:[subject,body].join('\n')});
        setSubject(r.subject.replaceAll('{{name}}',called || 'there'));
        setBody(r.body.replaceAll('{{name}}',called || 'there'));
      } else {
        await beforeSend?.(); // the server checks the address against the saved deal
        const res=await api.post('/api/email/compose',{mailbox,to,contactId:contactId || undefined,dealId,viewingPurpose:purpose,projectId,subject,body,...((blank || invoice) && {blank:true}),...(invoice && {invoiceId:invoice.id})});
        window.dispatchEvent(new Event('nectar:approvals'));
        if(!isWaiting(res))onSent?.();
        setSent(isWaiting(res) ? 'waiting' : 'sent');
      }
    } catch(e){setError(e);} finally {setBusy(false);}
  }
  const same=!body.trim() || !invoice && body.trim()===startBody.trim();
  // Hermes is handed words only. The server refuses it too.
  const noFiles=invoice && settings.data?.via==='hermes';
  const blanks=/\{\{/.test(subject+body) && 'the {{ }} parts filled in';
  if(sent==='waiting') return <Modal open title="Waiting for you" onClose={close} footer={<Button onClick={close}>Close</Button>}><Notice>This email to {to} goes when you approve it on <a className="underline" href="#/" onClick={close}>Today</a>.</Notice></Modal>;
  if(sent) return <Modal open title="Email sent" onClose={close} footer={<Button onClick={close}>Close</Button>}><Notice tone="success">On its way to {to} from {mailbox}.</Notice></Modal>;
  return <FormModal title={blank ? 'New email' : 'Email '+name} onClose={close} save={()=>submit(false)} saveLabel={asks ? 'Send for approval' : 'Send'} busyLabel="Working…" busy={busy} enter={false}
    error={error || settings.error} needs={[noFiles && 'a way to send files',!mailbox && 'an account to send from',!to && 'an address',!subject.trim() && 'a subject',same && 'a message',blanks]}>
    {error && <a href="#/settings/ai" className="text-sm underline">AI settings</a>}
    {blank ? <><TextInput label="To" type="email" autoFocus list={listId} value={typed} onChange={setTyped} placeholder="name@example.com" hint={who ? who.name : undefined}/>
      <datalist id={listId}>{(known.data || []).filter(c=>c.email).map(c=><option key={c.id} value={c.email}>{c.name}</option>)}</datalist></>
      : <Select label="To" value={picked} onChange={setPicked} options={addresses.map(a=>({value:a,label:a}))}/>}
    {mailbox ? (settings.data?.addresses || []).length<2 ? <p className="text-xs text-muted">From {mailbox}</p> : <Select label="From" value={mailbox} onChange={setFrom} options={(settings.data?.addresses || []).map(a=>({value:a.trim().toLowerCase(),label:a}))}/>
      : settings.data && <a href="#/settings/email" className="inline-block py-1 text-sm underline">Add your email accounts in Settings › Email</a>}
    <TextInput label="Subject" value={subject} onChange={setSubject}/>
    {setPurpose&&<AgentPurpose value={purpose} onChange={(key,message)=>{setPurpose(key);setBody(startBody+message)}}/>}
    <TextArea label="Message" rows={9} placeholder="Write it, or give AI a topic" value={body} onChange={setBody}/>
    {asks && <p className="text-xs text-muted"><AsksFirstHint/></p>}
    {invoice && (noFiles ? <Notice tone="warning">Hermes can’t send files. Choose n8n or Google Direct in <a className="underline" href="#/settings/email">Settings › Email</a>, or save the PDF and send it yourself.</Notice>
      : <p className="flex items-center gap-1.5 text-sm text-ink"><Glyph name="clip" className="text-muted"/>Invoice {invoice.number}, PDF</p>)}
    <Button disabled={busy || !(subject || body).trim()} onClick={()=>submit(true)}>Write it with AI</Button>
  </FormModal>;
}
