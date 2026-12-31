import { OwnerOnly } from '../session.jsx';
import { todayIso } from '../format.js';
import {ActivityButton} from '../components/Activity.jsx';
import { useMemo, useState } from 'react';
import { Button, Modal, Select, TextInput, Input, Toggle } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice } from '../components.jsx';
import { describeDetail, plainDetails } from '../../lib/recipeDetails.js';
import DetailField, { Details } from './DetailField.jsx';
import SendFrom from './SendFrom.jsx';
import { registerDates, readActions, sequenceFields, sequenceRecipe } from '../../lib/sequence.js';
import { buildTemplateVariableGroups, normalizeObjectKey } from '../../lib/recipeTags.js';

const labels = {'call.place':'Make a phone call', 'email.send':'Send an email', 'wait.duration':'Wait a while'};
const blank = type => ({type, days:1, stopOnReply:true, topic:'', subject:'', body:''});

const icons = {
  'email.send': 'M3 5h18v14H3z M3 6l9 7 9-7',
  'wait.duration': 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2',
  'call.place': 'M6 3H3c0 10 8 18 18 18v-5l-5-2-2 2a17 17 0 0 1-6-6l2-2-2-5z',
};

export function TimelineStep({type, children}) {
  const colour = type === 'email.send' ? 'bg-brand-soft text-brand' :
    type === 'call.place' ? 'bg-brand-soft text-ink' : 'bg-paper text-muted';
  return <li className="group relative flex items-start gap-2 pb-3 text-left last:pb-0">
    <span className="absolute bottom-0 left-4 top-8 w-px bg-line group-last:hidden" />
    <span className={'relative mt-1 grid h-8 w-8 shrink-0 place-items-center rounded-full ring-4 ring-surface '+colour}>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={icons[type] || icons['wait.duration']}/></svg>
    </span>
    <div className="panel-inset min-w-0 flex-1 text-sm">{children}</div>
  </li>;
}

const defaultOneShotName = (recordType, record) => {
  const typeLabel = recordType ? `${recordType[0].toUpperCase()}${recordType.slice(1).replaceAll('-', ' ')}` : 'Record';
  const recName = record?.name || record?.address || record?.subject || record?.title || record?.company || '';
  const date = todayIso();
  return [typeLabel, recName, date].filter(Boolean).join(' - ');
};

export default function SequenceBuilder({record, recordType, recipe, oneShot = false, onClose, onSaved}) {
  const [actions,setActions] = useState(() => recipe ? readActions(recipe) : []);
  const [name,setName] = useState(() => recipe?.name || (oneShot ? defaultOneShotName(recordType, record) : ''));
  const [prompt,setPrompt] = useState('');
  const [expanded,setExpanded] = useState(null);
  const [previous,setPrevious] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(null);
  const [source,setSource] = useState(recipe?.trigger?.source || '');
  const [daysBefore,setDaysBefore] = useState(Math.abs(recipe?.trigger?.offsetDays ?? 0));
  const [contactId,setContactId] = useState(recipe?.trigger?.contactId || '');
  const activeType = recordType || recipe?.attached_record_type || null;
  const [varObject, setVarObject] = useState(() => normalizeObjectKey(activeType) || 'all');
  const contacts = useLoad(()=>source ? api.get('/api/contacts',{limit:2000,sort:'name',fields:'summary'}) : Promise.resolve([]),source);
  const customDefs = useLoad(() => api.get('/api/field-definitions', { limit: 500 }).catch(() => []), 'recipe-custom-fields');
  const needsContact = ['loan','insurance'].includes(source);
  const recordKeys = source ? ['record_address','record_due','record_item'] : [...Object.keys(sequenceFields(record)).sort(),...(record?.id ? ['record_last_call'] : [])];
  const fields = ['name','email','phone',...recordKeys];
  const known = fields.join();
  const details = useMemo(() => {
    const named = keys => keys.map(key => ({tag:'{{'+key+'}}', label:describeDetail(key)}));
    const list = known.split(',');
    return {describe:describeDetail, groups:[{name:'The person', options:named(list.slice(0,3))}, {name:source ? 'What is due' : 'This record', options:named(list.slice(3))}].filter(g=>g.options.length)};
  }, [known,source]);
  const varGroups = buildTemplateVariableGroups({
    recordType: activeType,
    customFields: customDefs.data || [],
    isOneShot: oneShot,
    attachedRecord: record,
  });
  const varFilterOptions = [{ value: 'all', label: 'All objects' }, ...varGroups.map((g) => ({ value: g.id, label: g.label }))];
  const filteredVars = varObject === 'all'
    ? varGroups.flatMap((g) => g.items)
    : (varGroups.find((g) => g.id === varObject)?.items || []);
  const options = [
    ...fields.map((key) => ({ value: key, label: key.replace(/_/g, ' ') })),
    ...filteredVars.map((v) => ({
      value: v.token.replace(/^\{\{|\}\}$/g, ''),
      label: `${v.label}${v.custom ? ' (custom)' : ''} · ${v.object}`,
    })),
  ];

  function generate() {
    request(async () => {
      const draft = await api.post('/api/recipes/draft-sequence',{prompt, fields:recordKeys});
      setPrevious(actions.length ? {name,actions} : null);
      setName(draft.name);
      setActions(draft.actions);
      setExpanded(null);
    });
  }
  function move(i, offset) {
    const next = [...actions];
    next.splice(i+offset,0,...next.splice(i,1));
    setActions(next);
    setExpanded(i+offset);
  }
  const patch = (index, change) => setActions(list => list.map((a,i) => i === index ? {...a,...change} : a));

  async function request(fn) {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(e); } finally { setBusy(false); }
  }
  function save() {
    request(async () => {
      const draft = sequenceRecipe(name || actions.find(a => a.subject)?.subject || actions[0]?.body?.slice(0,60) || '', actions);
      if (source) {
        if (daysBefore === '' || !Number.isInteger(+daysBefore) || +daysBefore < 0 || +daysBefore > 365)
          throw Error('Choose a lead time of 0 to 365 days.');
        if (needsContact && !contactId) throw Error('Choose a broker or adviser.');
        if (draft.inputs.some(f=>!fields.includes(f.key))) throw Error('Some details in your messages aren’t known for this kind of start. Take them out, or pick others.');
        draft.trigger = {...draft.trigger,kind:'relativeDate',source,offsetDays:-daysBefore,contactId:contactId || null};
      }
      if (oneShot) draft.is_one_shot = true;
      if (record?.id && recordType) {
        draft.attached_record_type = recordType;
        draft.attached_record_id = record.id;
      } else if (recipe?.attached_record_type) {
        draft.attached_record_type = recipe.attached_record_type;
        draft.attached_record_id = recipe.attached_record_id;
      }
      const saved = recipe ? await api.put('/api/recipes/' + recipe.id, {...draft, limits:recipe.limits})
        : await api.post('/api/recipes', draft);
      onSaved(saved);
    });
  }
  return <Modal open title={recipe ? 'Edit recipe' : oneShot ? 'New one-shot' : 'New recipe'} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button>
      <Button variant={actions.length ? 'primary' : 'secondary'} disabled={busy || !actions.length} onClick={save}>{record ? 'Save and check' : oneShot ? 'Save and choose a record' : 'Save'}</Button></>}>
    <Details.Provider value={details}><fieldset disabled={busy} className="min-w-0 space-y-4 text-left">
      <ActivityButton type={recordType || recipe?.attached_record_type} id={record?.id || recipe?.attached_record_id} label="Review calls and activity"/>
      <section className="space-y-2 rounded-lg bg-brand-soft p-3">
        <DetailField label="What should happen?" rows={3} value={prompt} onChange={setPrompt}
          placeholder="Email them to arrange a viewing, wait two days, then call to agree a time."/>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Select aria-label="Filter variables by object" value={varObject} options={varFilterOptions} onChange={setVarObject} />
            <Select aria-label="Insert field in prompt" value="" options={options}
              onChange={key => setPrompt((prompt+' ' + '{{'+key+'}}').trimStart())}/>
          </div>

          <div className="flex items-center gap-2">
            <OwnerOnly><a href="#/settings/ai" className="text-xs font-medium text-ink hover:underline">Choose which AI does this</a></OwnerOnly>
            <Button variant={actions.length ? 'secondary' : 'primary'} disabled={!prompt.trim() || busy} onClick={generate}>
              {busy ? 'Building…' : actions.length ? 'Build it again' : 'Build it'}
            </Button>
          </div>
        </div>
      </section>
      <ErrorNotice error={error}/>
      {previous && <Button onClick={() => {
        setActions(previous.actions); setName(previous.name); setPrevious(null); setExpanded(null);
      }}>Undo redraft</Button>}
      {actions.length > 0 && <>
        <Input size="title" look="quiet" aria-label="Recipe name" placeholder="Recipe name" value={name}
          onChange={e => setName(e.target.value)} className="w-full"/>
        {!record && <details open={!!source} className="rounded-lg border border-line p-3 text-sm">
          <summary>{source ? 'Starts by itself · '+registerDates[source] : 'Starts when I press Run'}</summary>
          <div className="mt-3 space-y-2">
            <Select label="Start when" value={source} onChange={v=>{setSource(v);setContactId('');}}
              options={[{value:'',label:'I press Run'},...Object.entries(registerDates).map(([value,label])=>({value,label}))]}/>
            {source && <>
              <TextInput label="How many days before?" type="number" min="0" max="365" value={daysBefore} onChange={setDaysBefore}/>
              <ErrorNotice error={contacts.error}/>
              <Select label="Who gets it?" value={contactId} onChange={setContactId}
                options={[{value:'',label:needsContact?'Choose a contact':'Letting agent for each property'},...(contacts.data||[]).map(c=>({value:c.id,label:c.name}))]}/>
              <p className="text-xs text-muted">This covers every property. You check each email and call before it goes.</p>
            </>}
          </div>
        </details>}
        <ol>
        {actions.map((a,i) => {
          const email = a.type === 'email.send';
          const wait = a.type === 'wait.duration';
          const open = expanded === i;
          return <TimelineStep type={a.type} key={i}>
            <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : i)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-paper">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{wait ? 'Wait '+a.days+' day'+(+a.days === 1 ? '' : 's') + (a.stopOnReply && actions[i-1]?.type === 'email.send' ? ' or until reply' : '') : labels[a.type]}</span>
                {!wait && !open && <span className="block truncate text-muted">{plainDetails(email ? a.subject : a.body) || 'Nothing written yet'}</span>}
              </span>
              <span className="text-xs font-medium text-brand">{open ? 'Done' : 'Edit'}</span>
            </button>
            {open && <div className="space-y-2 border-t border-line p-3">
          {a.type === 'wait.duration' ? <>
              <TextInput type="number" min="1" label="How many days?" value={a.days} onChange={days => patch(i,{days})}/>
              {actions[i-1]?.type === 'email.send' && <Toggle label="Stop if they reply before then" checked={a.stopOnReply} onChange={stopOnReply=>patch(i,{stopOnReply})}/>}
            </> :
            <>
              {email && <>
                <SendFrom value={a.account} onChange={account => patch(i,{account})}/>
                <DetailField label="What should the AI write about?" placeholder="Ask for a viewing next week" value={a.topic} onChange={topic => patch(i,{topic})}/>
                <div className="flex items-center gap-2">
                  <Button disabled={!a.topic?.trim() || busy} onClick={() => request(async () => {
                    patch(i,await api.post('/api/recipes/email-template',{topic:a.topic}));
                  })}>{busy ? 'Working…' : 'Write it with AI'}</Button>
                </div>
                <DetailField label="Subject" value={a.subject} onChange={subject => patch(i,{subject})}/>
              </>}
              <DetailField rows={email ? 6 : 3} label={email ? 'Message' : 'What should the AI say and find out?'}
                value={a.body} onChange={body => patch(i,{body})}/>
            </>}
              <div className="flex flex-wrap gap-1">
                <Button disabled={!i} onClick={() => move(i,-1)}>Move up</Button>
                <Button disabled={i === actions.length-1} onClick={() => move(i,1)}>Move down</Button>
                <Button className="ml-auto" onClick={() => {
                  setActions(actions.filter((_,j) => j!==i)); setExpanded(null);
                }}>Remove</Button>
              </div>
            </div>}
          </TimelineStep>;
        })}
        </ol>
      </>}
      <div className="space-y-2">
        {!actions.length && <p className="text-xs text-muted">Or add a step yourself</p>}
        <div className="flex flex-wrap gap-2">{Object.entries(labels).map(([type,label]) =>
          <Button key={type} onClick={() => {
            setActions([...actions,blank(type)]); setExpanded(actions.length);
          }}>{label}</Button>)}</div>
      </div>
      <p className="text-xs text-muted">You check each email and call before it goes.</p>
    </fieldset></Details.Provider>
  </Modal>;
}
