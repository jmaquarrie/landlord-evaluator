import { useState } from 'react';
import { Button, Modal, Select, TextArea, TextInput } from '../../components/ui.jsx';
import { api } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { readActions, sequenceFields, sequenceRecipe } from '../../lib/sequence.js';

const labels = {'call.place':'AI call', 'email.send':'Email', 'wait.duration':'Wait'};
const blank = type => ({type, days:1, topic:'', subject:'', body:''});

export default function SequenceBuilder({record, recipe, onClose, onSaved}) {
  const [actions,setActions] = useState(() => recipe ? readActions(recipe) : [blank('email.send')]);
  const [name,setName] = useState(recipe?.name || '');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(null);
  const fields = ['name','email','phone',...Object.keys(sequenceFields(record)).sort()];
  const patch = (index, change) => setActions(list => list.map((a,i) => i === index ? {...a,...change} : a));

  async function request(fn) {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); }
  }
  function save() {
    request(async () => {
      const draft = sequenceRecipe(name || actions.find(a => a.subject)?.subject || actions[0]?.body?.slice(0,60) || '', actions);
      const saved = recipe ? await api.put('/api/recipes/' + recipe.id, {...draft, limits:recipe.limits})
        : await api.post('/api/recipes', draft);
      onSaved(saved);
    });
  }
  return <Modal open title={recipe ? 'Edit sequence' : 'New sequence'} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={busy || !actions.length} onClick={save}>{record ? 'Save and review' : 'Save sequence'}</Button></>}>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <TextInput label="Sequence name (optional)" placeholder="Viewing follow-up" value={name} onChange={setName}/>
      {actions.map((a,i) => {
        const email = a.type === 'email.send';
        const tagPicker = field => <Select aria-label={'Insert tag into ' + field} value=""
          options={[{value:'',label:'Insert field…'}, ...fields.map(key => ({value:key,label:key.replace(/_/g,' ')}))]}
          onChange={key => patch(i,{[field]: ((a[field] || '') + ' {{' + key + '}}').trimStart()})}/>;
        return <section key={i} className="space-y-2 rounded-lg border border-line p-3">
          <div className="flex items-center gap-3">
            <span className="font-bold text-teal">{i+1}</span>
            <Select aria-label="Action" value={a.type} options={Object.entries(labels).map(([value,label]) => ({value,label}))}
              onChange={type => patch(i,blank(type))}/>
            <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setActions(actions.filter((_,j) => j!==i))}>Remove</Button>
          </div>
          {a.type === 'wait.duration' ? <TextInput type="number" min="1" label="Days" value={a.days} onChange={days => patch(i,{days})}/> :
            <>
              {email && <>
                <TextInput label="What should AI write about?" placeholder="Ask for a viewing next week" value={a.topic} onChange={topic => patch(i,{topic})}/>
                <div className="flex items-center gap-2">{tagPicker('topic')}
                  <Button size="sm" disabled={!a.topic?.trim() || busy} onClick={() => request(async () => {
                    patch(i,await api.post('/api/recipes/email-template',{topic:a.topic}));
                  })}>{busy ? 'Working…' : 'Draft with AI'}</Button>
                </div>
                <TextInput label="Subject" value={a.subject} onChange={subject => patch(i,{subject})}/>
              </>}
              <TextArea rows={email ? 4 : 2} label={email ? 'Email template' : 'What should the AI ask on the call?'}
                value={a.body} onChange={body => patch(i,{body})}/>
              {tagPicker('body')}
            </>}
        </section>;
      })}
      <div className="flex flex-wrap gap-2">{Object.entries(labels).map(([type,label]) =>
        <Button key={type} size="sm" onClick={() => setActions([...actions,blank(type)])}>+ {label}</Button>)}</div>
      <p className="text-xs text-muted">Choose the recipient at enrolment. Each call and email waits for your approval.</p>
      <ErrorNotice error={error}/>
    </fieldset>
  </Modal>;
}
