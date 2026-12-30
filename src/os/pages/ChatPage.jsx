import MaestroPortrait from '../components/MaestroPortrait.jsx';
// Chat with your Hermes agent. A full page (#/chat) and a panel that opens from any page and tells
// the agent what you're looking at. Settings > Hermes chat picks the agent and holds the setup steps.
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Card, Notice, Select, TextInput, Toggle, cx, IconButton, Heading, Picker, TextBox, TextButton, Glyph } from '../../components/ui.jsx';
import { useDialogFocus } from '../../lib/dialogFocus.js';
import { apiBase, getServerConfig } from '../../state/sync.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { useStore } from '../../state/store.jsx';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';

import { AssistantCards, refreshPage } from '../components/AssistantCards.jsx';
import { AddFiles, SentFiles, WaitingFiles, useChatFiles } from '../components/ChatFiles.jsx';
import {chatLocation} from '../../lib/chatContext.js';
import {createPortal} from 'react-dom';
import { useMobileKeyboardOpen } from '../useMobileKeyboard.js';

/** What the owner is looking at, from the address bar. */
export function pageContext({ entityId, sharePlan } = {}) {
  const location = chatLocation(window.location.hash,entityId);
  const section = location.page.split('/')[1];
  const raw = section === 'growth' && document.querySelector('[data-purchase-plan]')?.dataset.purchasePlan;
  const plan = sharePlan && raw ? JSON.parse(raw) : null;
  const heading = document.querySelector('main h1')?.textContent?.trim();
  return {
    ...location,
    ...(plan ? {sharePlan:true, plan} : {}),
    ...(heading ? { title: heading.slice(0, 200) } : {}),
  };
}

/** POSTs a message and reads the Server-Sent Events stream. */
async function streamChat(body, { onEvent, signal }) {
  const cfg = getServerConfig();
  const res = await fetch(`${apiBase(cfg.url)}/api/hermes/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const j = await res.json().catch(() => null);
    throw new Error(j?.error || `Server replied ${res.status}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const event = /^event: (\w+)/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) onEvent(event, JSON.parse(data));
    }
  }
}

// ---------------------------------------------------------------- a small, safe Markdown reader

function inline(text, keyBase) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\((?:https?:\/\/|#)[^)\s]+\))/g;
  let last = 0;
  let m;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) out.push(<strong key={`${keyBase}-${k++}`}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={`${keyBase}-${k++}`} className="rounded-md bg-ink/5 px-1 text-[0.85em]">{t.slice(1, -1)}</code>);
    else {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(t);
      out.push(<a key={`${keyBase}-${k++}`} href={href} className="font-medium text-ink underline decoration-edge underline-offset-2" {...(href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{label}</a>);
    }
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }) {
  const blocks = [];
  const lines = String(text || '').split('\n');
  let list = null;
  let code = null;
  const flushList = () => { if (list) { blocks.push(list); list = null; } };
  lines.forEach((line, i) => {
    if (line.startsWith('```')) {
      if (code) { blocks.push({ type: 'code', text: code.join('\n') }); code = null; } else { flushList(); code = []; }
      return;
    }
    if (code) { code.push(line); return; }
    const item = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      if (!list) list = { type: /^\s*\d/.test(line) ? 'ol' : 'ul', items: [] };
      list.items.push(item[1]);
      return;
    }
    flushList();
    const h = /^#{1,4}\s+(.*)$/.exec(line);
    if (h) blocks.push({ type: 'h', text: h[1] });
    else if (line.trim()) blocks.push({ type: 'p', text: line, i });
  });
  if (code) blocks.push({ type: 'code', text: code.join('\n') });
  flushList();
  return (
    <div className="space-y-2 text-sm leading-relaxed">
      {blocks.map((b, i) => {
        if (b.type === 'code') return <pre key={i} className="overflow-x-auto rounded-lg bg-ink/5 p-3 text-xs">{b.text}</pre>;
        if (b.type === 'h') return <p key={i} className="font-semibold">{inline(b.text, i)}</p>;
        if (b.type === 'ul' || b.type === 'ol') {
          const Tag = b.type;
          return <Tag key={i} className={cx('space-y-1 pl-5', b.type === 'ul' ? 'list-disc' : 'list-decimal')}>{b.items.map((t, j) => <li key={j}>{inline(t, `${i}-${j}`)}</li>)}</Tag>;
        }
        return <p key={i}>{inline(b.text, i)}</p>;
      })}
    </div>
  );
}

// ---------------------------------------------------------------- in-flight chat store (survives navigation)

const activeChatRuns = new Map();
const chatRunListeners = new Set();

function notifyChatRuns() {
  for (const fn of chatRunListeners) fn();
}

function subscribeChatRuns(fn) {
  chatRunListeners.add(fn);
  return () => chatRunListeners.delete(fn);
}

function getChatRun(conversationId, scopeKey) {
  if (conversationId) return activeChatRuns.get(`convo:${conversationId}`) || null;
  return activeChatRuns.get(`draft:${scopeKey}`) || null;
}

async function startChatRun({
  scopeKey,
  conversationId,
  body,
  userText,
  files = [],
  agentName,
  prepareEvidence,
  onStart,
}) {
  const ctrl = new AbortController();
  const initialKey = conversationId ? `convo:${conversationId}` : `draft:${scopeKey}`;
  const run = {
    scopeKey,
    initialKey,
    conversationId: conversationId || null,
    busy: true,
    userMessage: { id: `local-${Date.now()}`, role: 'user', content: userText, files, at: new Date().toISOString() },
    assistantMessage: { id: 'streaming', role: 'assistant', content: '', streaming: true, ...(agentName ? { agent_name: agentName } : {}) },
    completedMessage: null,
    error: null,
    draftOnError: null,
    filesOnError: files,
    draftRestored: false,
    controller: ctrl,
  };
  activeChatRuns.set(initialKey, run);
  if (conversationId) activeChatRuns.set(`convo:${conversationId}`, run);
  notifyChatRuns();

  try {
    const evidence = prepareEvidence ? await prepareEvidence() : null;
    if (ctrl.signal.aborted) {
      run.busy = false;
      run.assistantMessage = { ...run.assistantMessage, streaming: false, content: '(stopped)' };
      notifyChatRuns();
      return;
    }
    await streamChat(
      { ...body, ...(evidence ? { context: evidence } : {}) },
      {
        signal: ctrl.signal,
        onEvent: (event, data) => {
          if (event === 'start') {
            run.conversationId = data.conversationId;
            activeChatRuns.set(`convo:${data.conversationId}`, run);
            onStart?.(data.conversationId);
            window.dispatchEvent(new CustomEvent('nectar:chat-started', { detail: { scopeKey, conversationId: data.conversationId } }));
            notifyChatRuns();
          } else if (event === 'delta') {
            run.assistantMessage = { ...run.assistantMessage, content: (run.assistantMessage?.content || '') + data.text };
            notifyChatRuns();
          } else if (event === 'step') {
            // Anything said before acting was thinking aloud; the answer comes after.
            run.assistantMessage = { ...run.assistantMessage, content: '', doing: data.label };
            notifyChatRuns();
          } else if (event === 'card') {
            run.assistantMessage = { ...run.assistantMessage, actions: [...(run.assistantMessage?.actions || []), data.card] };
            notifyChatRuns();
          } else if (event === 'done') {
            run.busy = false;
            if (data.message.actions?.length) refreshPage();
            run.completedMessage = data.message;
            run.assistantMessage = null;
            window.dispatchEvent(new Event('nectar:approvals'));
            window.dispatchEvent(new CustomEvent('nectar:chat-done', { detail: { scopeKey, conversationId: run.conversationId } }));
            notifyChatRuns();
          } else if (event === 'error') {
            run.busy = false;
            run.assistantMessage = null;
            run.error = new Error(data.error);
            run.draftOnError = userText;
            notifyChatRuns();
          }
        },
      },
    );
    if (run.busy) {
      run.busy = false;
      notifyChatRuns();
    }
  } catch (e) {
    run.busy = false;
    if (e.name !== 'AbortError') {
      run.error = e;
      run.draftOnError = userText;
      run.assistantMessage = null;
    } else {
      run.assistantMessage = { ...run.assistantMessage, streaming: false, content: run.assistantMessage?.content || '(stopped)' };
    }
    notifyChatRuns();
  }
}

function chatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

function agentInfo(agentId, agents = [], connections = []) {
  const found = agents.find((a) => a.id === agentId);
  if (found) {
    return {
      id: found.id,
      name: found.name || found.model,
      icon: found.icon || '✦',
      colour: found.colour || '#11665e',
      connectionLabel: found.connectionLabel || '',
    };
  }
  return {
    id: agentId || '',
    name: agentId ? agentLabel(agentId, connections) : 'Default agent',
    icon: '✦',
    colour: '#11665e',
    connectionLabel: '',
  };
}

// ---------------------------------------------------------------- the conversation itself

const prompts={
  tasks:['Find my overdue tasks and suggest new due dates.','Help me create a task in this project.'],
  task:['Draft a subtask for the next step.','Help me change the due date.'],
  company:['Help me add a contact to this company.'],
  entity:['Help me create a project for this buyer.'],
  deal:['Challenge this appraisal and cite evidence gaps.','Compare the maximum offer with a delayed refinance.','Draft a due diligence request for approval.'],
  contact:['Summarise our recent conversations and commitments.','Draft a follow-up email.'],
  'deal-inbox':['Compare the shortlisted properties with my buying criteria.','Check the source and missing details for this listing.','Which of the new listings should I review first, and why?'],
  project:['Which dependencies are blocking progress?','Compare quotes and allocated costs with the original plan.','Draft a chase for the next overdue task.'],
  property:['Explain recent costs and compare rent with plan.','Review refinance readiness and missing documents.','What should I request from the agent?'],
  email:['Extract deadlines and propose tasks.','Check related activity and draft a reply.'],
  growth:['Explain the funding gap and the earliest purchase dates in this plan.','How does the stress case change monthly net income and the reserve?','Compare the selected deals and identify the assumptions to check.'],
  finance:['Explain the largest changes and cite records.','Check liquidity by entity.']
};
export function Conversation({ conversationId, onConversation, compact = false, withContext = false, context = null, placeholder = null, reviewPlan = false, scopeKey = null, onMissing = null, ask = null }) {
  const session = useSession();
  const {syncNow} = useStore();
  const resolvedScope = scopeKey || (context?.recordId ? `ctx:${context.recordType}:${context.recordId}` : compact ? 'panel' : 'main');
  const directory=useLoad(async()=>{
    const [cfg,list]=await Promise.all([api.get('/api/hermes/config'),api.get('/api/hermes/agents')]);
    return {...list,defaultId:cfg.agent,maestro:cfg.maestro||null};
  },'chat-directory');
  const [choice,choose]=useState('');
  const rawAgents=directory.data?.agents||[];
  const maestroReady=Boolean(directory.data?.maestro?.ready || directory.data?.defaultId || rawAgents.length);
  const maestroEntry=maestroReady ? {
    id:'maestro',
    name:'Property Maestro',
    icon:<MaestroPortrait />,
    colour:'#0f766e',
    connectionLabel:directory.data?.maestro?.backingName ? `Backed by ${directory.data.maestro.backingName}` : 'Portfolio advisor',
    isMaestro:true,
  } : null;
  const agents=maestroEntry ? [maestroEntry,...rawAgents] : rawAgents;
  const defaultAgentId=maestroReady ? 'maestro' : (directory.data?.defaultId||'');
  const chosen=choice||defaultAgentId;
  const currentAgent=agents.find(a=>a.id===chosen);
  const [includePage,setIncludePage] = useState(true);
  const [includePlan,setIncludePlan] = useState(reviewPlan);
  const section = window.location.hash.split('?')[0].split('/')[1];
  const offerPlan = withContext && section === 'growth' && !!document.querySelector('[data-purchase-plan]');
  const questions = prompts[context?.recordType || (withContext && section)] || ['Add a new contact.','Draft an email to one of my contacts.','Build a recipe that chases a quote.'];
  const [messages, setMessages] = useState([]);
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState(false);
  const [draft, setDraft] = useState(reviewPlan && withContext ? prompts.growth[0] : '');
  const [error, setError] = useState(null);
  const attach = useChatFiles(setError);
  const [, setRunTick] = useState(0);
  const idRef = useRef(conversationId);
  const endRef = useRef(null);
  const listRef = useRef(null);
  const keepAt = useRef(null); // distance from the bottom, held while older messages go in above

  // The last 24 hours. Anything older that was already loaded stays above it.
  const read = (id) => api.get(`/api/hermes/conversations/${id}`, { recent: 1 }).then((c) => {
    if (idRef.current !== id) return c;
    setMessages((had) => {
      const start = c.messages[0]?.at;
      const fresh = new Set(c.messages.map((m) => m.id));
      const above = had.filter((m) => !fresh.has(m.id) && (!start || m.at < start));
      if (!above.length) setMore(Boolean(c.more));
      return [...above, ...c.messages];
    });
    return c;
  });
  const loadOlder = async () => {
    setOlder(true);
    setError(null);
    try {
      const id = conversationId;
      // With nothing from the last day there is no message to count back from, so start at the end.
      const c = await api.get(`/api/hermes/conversations/${id}`, { before: messages[0]?.id || 'end' });
      if (idRef.current !== id) return;
      const box = listRef.current;
      keepAt.current = box ? box.scrollHeight - box.scrollTop : null;
      setMessages((had) => [...c.messages, ...had]);
      setMore(Boolean(c.more));
    } catch (e) { setError(e); } finally { setOlder(false); }
  };
  useLayoutEffect(() => {
    if (keepAt.current == null || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight - keepAt.current;
    keepAt.current = null;
  }, [messages]);

  useEffect(() => subscribeChatRuns(() => setRunTick((t) => t + 1)), []);

  const activeRun = getChatRun(conversationId, resolvedScope);
  const busy = Boolean(activeRun?.busy);

  useEffect(() => {
    idRef.current = conversationId;
    setError(null);
    setMessages([]);
    setMore(false);
    if (!conversationId) {
      choose('');
      const draftRun = activeChatRuns.get(`draft:${resolvedScope}`);
      if (draftRun?.conversationId) {
        onConversation?.(draftRun.conversationId);
      }
      return undefined;
    }
    let live = true;
    read(conversationId).then((c) => {
      if (!live) return;
      choose(c.agent || '');
      const existing = activeChatRuns.get(`convo:${conversationId}`);
      if (existing && !existing.busy && existing.completedMessage && c.messages.some((m) => m.id === existing.completedMessage.id)) {
        activeChatRuns.delete(`convo:${conversationId}`);
        if (activeChatRuns.get(`draft:${existing.scopeKey}`) === existing) {
          activeChatRuns.delete(`draft:${existing.scopeKey}`);
        }
        notifyChatRuns();
      }
    }).catch((e) => {
      if (!live) return;
      if (e.status === 404 && onMissing) onMissing(); else setError(e);
    });
    return () => { live = false; };
  }, [conversationId, resolvedScope]);

  // Reload conversation from server once a background run finishes while mounted on it.
  const prevBusyRef = useRef(busy);
  useEffect(() => {
    if (prevBusyRef.current && !busy && conversationId && activeRun?.completedMessage) {
      let live = true;
      read(conversationId).then((c) => {
        if (!live) return;
        if (c.messages.some((m) => m.id === activeRun.completedMessage.id)) {
          activeChatRuns.delete(`convo:${conversationId}`);
          if (activeChatRuns.get(`draft:${activeRun.scopeKey}`) === activeRun) {
            activeChatRuns.delete(`draft:${activeRun.scopeKey}`);
          }
          notifyChatRuns();
        }
      }).catch(() => {});
      return () => { live = false; };
    }
    prevBusyRef.current = busy;
    return undefined;
  }, [busy, conversationId, activeRun]);

  useEffect(() => {
    if (activeRun?.error && activeRun.draftOnError && !activeRun.draftRestored) {
      activeRun.draftRestored = true;
      setDraft((d) => d || activeRun.draftOnError);
      attach.restore(activeRun.filesOnError);
    }
  }, [activeRun]);

  const displayedMessages = (() => {
    const out = [...messages];
    if (!activeRun) return out;
    if (activeRun.userMessage) {
      const hasUser = out.some((m) => m.role === 'user' && m.content === activeRun.userMessage.content && (m.id === activeRun.userMessage.id || activeRun.busy || activeRun.completedMessage));
      if (!hasUser) out.push(activeRun.userMessage);
    }
    if (activeRun.assistantMessage) {
      out.push(activeRun.assistantMessage);
    } else if (activeRun.completedMessage && !out.some((m) => m.id === activeRun.completedMessage.id)) {
      out.push(activeRun.completedMessage);
    }
    return out;
  })();

  // A draft reworded later in the chat shows once, at its latest place.
  const newest = new Map(displayedMessages.flatMap((m) => m.actions || []).filter((c) => c.approval_id).map((c) => [c.approval_id, c.id]));

  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [displayedMessages.at(-1)?.id, activeRun?.assistantMessage?.content]);

  // An email on its way out: look again until it is reported sent.
  const sending = displayedMessages.some((m) => m.actions?.some((c) => c.kind === 'email' && c.state === 'queued'));
  useEffect(() => {
    if (!sending || busy || !conversationId) return undefined;
    const timer = setInterval(() => { if (!document.hidden) read(conversationId).catch(() => {}); }, 30000);
    return () => clearInterval(timer);
  }, [sending, busy, conversationId]);

  // A question typed in the search box is sent once the agent is known. With none chosen it waits in the box.
  const asked = useRef(false);
  useEffect(() => {
    if (!ask || asked.current || directory.loading) return;
    asked.current = true;
    if (chosen) send(ask.text); else setDraft(ask.text);
  });

  // The server keeps working if a phone drops the connection, so Stop has to tell it.
  const stop = async () => {
    const cid = activeRun?.conversationId;
    if (!cid) { activeRun?.controller.abort(); return; }
    try { await api.post(`/api/hermes/conversations/${cid}/stop`); } catch { activeRun?.controller.abort(); }
  };
  const updateCard = (card) => setMessages((list) => list.map((m) => (m.actions?.some((x) => x.id === card.id) ? { ...m, actions: m.actions.map((x) => (x.id === card.id ? card : x)) } : m)));

  const send = (typed = draft) => {
    if (!chosen && !directory.loading && !directory.error) { setError(new Error('Choose the agent to answer.')); return; }
    const files = attach.files;
    const text = typed.trim() || (files.length ? `What ${files.length === 1 ? 'is this' : 'are these'}, and what should I do with ${files.length === 1 ? 'it' : 'them'}?` : '');
    if (!text || busy || attach.uploading) return;
    setDraft('');
    attach.clear();
    setError(null);
    const evidenceSnapshot = !includePage ? null : context || (withContext ? pageContext({
      entityId: session.entity?.id, sharePlan: !!(offerPlan && includePlan),
    }) : null);

    startChatRun({
      scopeKey: resolvedScope,
      conversationId: idRef.current,
      userText: text,
      files,
      agentName: currentAgent?.name || currentAgent?.model || null,
      body: { conversationId: idRef.current, message: text, ...(files.length ? { files: files.map((f) => f.id) } : {}), ...(chosen ? { agent: chosen } : {}) },
      prepareEvidence: async () => {
        if (evidenceSnapshot?.sharePlan || evidenceSnapshot?.recordType === 'deal') await syncNow(false);
        return evidenceSnapshot;
      },
      onStart: (cid) => {
        idRef.current = cid;
        onConversation?.(cid);
      },
    });
  };

  const shownError = error || activeRun?.error || null;

  // Only files are taken over here: pasted or dropped words behave as usual.
  const takeFiles = (e, data) => { if (data?.files?.length) { e.preventDefault(); attach.add(data.files); } };

  return (
    <div onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => takeFiles(e, e.dataTransfer)}
      className={cx('flex min-h-0 flex-col', compact ? 'h-full' : 'h-[calc(100dvh-13.5rem)] min-h-[360px] sm:h-[calc(100dvh-14rem)]')}>
      <div ref={listRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1" aria-live="polite">
        {more && <div className="text-center"><TextButton disabled={older} onClick={loadOlder}>{older ? 'Loading…' : 'Load more history'}</TextButton></div>}
        {!displayedMessages.length && (
          <div className="rounded-lg bg-surface p-4 text-sm text-muted ring-1 ring-line">
            {placeholder || 'Ask a question, or say what you want done: add a contact, change a project, draft an email, build a recipe. Add a file with the clip to have it read or saved. Changes can be undone, and nothing is sent until you press Send.'}
            <div className="mt-3 flex flex-wrap gap-2">
              {questions.map(q=>
                <button type="button" className="rounded-lg bg-brand-soft px-3 py-2 text-left text-xs text-brand" key={q} onClick={()=>setDraft(q)}>{q}</button>)}
            </div>
          </div>
        )}
        {displayedMessages.map((m) => (
          <div key={m.id} className={cx('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
            <div className={cx('min-w-0', m.actions?.length ? 'w-full sm:w-[85%]' : 'max-w-[85%]')}><div className={cx('rounded-lg px-4 py-2.5', m.role === 'user' ? 'bg-solid text-white' : m.ok === false ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-200' : 'bg-surface text-ink ring-1 ring-line')}>
              {m.agent_name && <div className="mb-1 text-xs font-semibold text-brand">{m.agent_name}</div>}
              {m.role === 'user' ? <><p className="whitespace-pre-wrap text-sm">{m.content}</p><SentFiles files={m.files} onError={setError} /></> : m.content ? <Markdown text={m.content} /> : <p className="text-sm text-muted">{m.doing ? `${m.doing}…` : 'Thinking…'}</p>}
              {m.at && !compact && <p className={cx('mt-1 text-2xs', m.role === 'user' ? 'text-white/60' : 'text-muted')}>{new Date(m.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</p>}
            </div>
              <AssistantCards cards={m.actions?.filter((c) => !c.approval_id || newest.get(c.approval_id) === c.id)} onChange={updateCard} />
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>
      {shownError && <div className="mt-3"><ErrorNotice error={shownError} /></div>}
      {(withContext || context) && <div className="mt-2 space-y-1 text-xs text-muted">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={includePage} onChange={e=>setIncludePage(e.target.checked)}/>
          Include {context?.recordType==='email' ? 'this email' : context?.recordType==='task' ? 'this saved task' : 'current page details'} with my message
        </label>
        {offerPlan && includePage && <label className="flex items-center gap-2">
          <input type="checkbox" checked={includePlan} onChange={e=>setIncludePlan(e.target.checked)}/>
          Share buyer, selected deals, timing, stress settings and forecast
        </label>}
        {!!displayedMessages.length && <details><summary>Suggested questions</summary>
          {questions.map(q=><button type="button" key={q} onClick={()=>setDraft(q)} className="block py-1 text-left text-brand">{q}</button>)}
        </details>}
      </div>}
      <div className="mt-3 flex items-center gap-2">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white" aria-hidden="true" style={{backgroundColor:currentAgent?.colour||'#11665e'}}>{currentAgent?.icon||'✦'}</span>
        <Picker aria-label="Replying agent" disabled={busy} value={chosen} onChange={e=>choose(e.target.value)} className="min-w-0 flex-1">
          {!chosen&&<option value="">{directory.loading?'Looking up agents…':'Choose an agent'}</option>}
          {chosen&&!currentAgent&&<option value={chosen}>{chosen.startsWith('workshop::')?'Saved agent':chosen.split('::').slice(1).join('::')}</option>}
          {agents.map(a=><option key={a.id} value={a.id}>{a.name||a.model} · {a.connectionLabel}</option>)}
        </Picker>
        <a className="text-xs text-ink underline decoration-edge underline-offset-2" href="#/settings/agents">Agents</a>
        <IconButton icon="refresh" label="Refresh chat agents" disabled={directory.loading} onClick={directory.reload} />
      </div>
      {directory.error && <ErrorNotice error={directory.error} onRetry={directory.reload}/>}
      {chosen&&choice&&choice!==directory.data?.defaultId&&!!displayedMessages.length&&<p className="mt-1 text-xs text-muted">This agent receives recent messages in this thread.</p>}
      <WaitingFiles files={attach.files} onRemove={attach.remove} />
      <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="sr-only" htmlFor={compact ? 'chat-input-panel' : 'chat-input'}>Message</label>
        <div className="relative min-w-0 flex-1">
        <TextBox
          id={compact ? 'chat-input-panel' : 'chat-input'}
          rows={compact ? 2 : 3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          onPaste={(e) => takeFiles(e, e.clipboardData)}
          placeholder="Ask, or say what to do…"
          className="w-full resize-none pl-10"
        />
          <AddFiles disabled={busy} onPick={attach.add} className="absolute left-1.5 top-1.5" />
        </div>
        {busy
          ? <Button onClick={stop}>Stop</Button>
          : <Button variant="primary" type="submit" disabled={(!draft.trim()&&!attach.files.length)||attach.uploading||(!chosen&&!directory.loading&&!directory.error)}>Send</Button>}
      </form>
    </div>
  );
}

function useChatConfig() {
  return useLoad(() => api.get('/api/hermes/config'), 'hermes-config');
}

function NotSetUp() {
  return (
    <Notice>
      Hermes chat isn't set up yet. Add your Hermes server and pick an agent in{' '}
      <a href="#/settings/ai" className="font-medium underline">Settings › AI and Hermes</a>.
    </Notice>
  );
}

// ---------------------------------------------------------------- full page

export default function ChatPage({ id }) {
  return (
    <RequireServer title="Chat">
      <ChatPageInner id={id} />
    </RequireServer>
  );
}

function ChatPageInner({ id }) {
  const session = useSession();
  const cfg = useChatConfig();
  const list = useLoad(() => api.get('/api/hermes/conversations'), 'chats');
  const agentsLoad = useLoad(() => api.get('/api/hermes/agents').catch(() => ({ agents: [] })), 'chat-page-agents');
  const [current, setCurrent] = useState(id || null);
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [, setRunTick] = useState(0);

  useEffect(() => subscribeChatRuns(() => setRunTick((t) => t + 1)), []);
  useEffect(() => {
    if (id) {
      setCurrent(id);
      setMobileListOpen(false);
      return;
    }
    const draftRun = activeChatRuns.get('draft:main');
    if (draftRun?.conversationId) {
      setCurrent(draftRun.conversationId);
    } else {
      setCurrent(null);
    }
  }, [id]);

  useEffect(() => {
    const onRefresh = () => list.reload();
    window.addEventListener('nectar:chat-started', onRefresh);
    window.addEventListener('nectar:chat-done', onRefresh);
    return () => {
      window.removeEventListener('nectar:chat-started', onRefresh);
      window.removeEventListener('nectar:chat-done', onRefresh);
    };
  }, [list.reload]);

  if (!session.isOwner) return <><PageHeader title="Chat" switcher={false} /><Notice>Only an owner can chat with Hermes.</Notice></>;

  const agents = agentsLoad.data?.agents || [];
  const connections = cfg.data?.connections || [];
  const activeConvo = (list.data || []).find((c) => c.id === current) || null;
  const headerAgent = agentInfo(activeConvo?.agent || cfg.data?.agent, agents, connections);

  const remove = async (c) => {
    if (!(await confirmDialog({
      title: `Delete “${c.title}”?`,
      message: 'Files in it that you haven’t saved to a record go too.',
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
    }))) return;
    await api.del(`/api/hermes/conversations/${c.id}`);
    activeChatRuns.delete(`convo:${c.id}`);
    if (current === c.id) setCurrent(null);
    list.reload();
  };

  const startNewChat = () => {
    const draftRun = activeChatRuns.get('draft:main');
    if (draftRun && !draftRun.busy) activeChatRuns.delete('draft:main');
    setCurrent(null);
    setMobileListOpen(false);
    window.location.hash = '#/chat';
  };

  const chatCount = (list.data || []).length;

  return (
    <>
      <PageHeader title="Chat" switcher={false}
        actions={
          <Button className="lg:hidden" onClick={() => setMobileListOpen((v) => !v)}>
            {mobileListOpen ? 'Back to chat' : `Recent (${chatCount})`}
          </Button>
        }
        main={{ label: 'New chat', onClick: startNewChat }} />
      {cfg.loading ? <Loading /> : cfg.error ? <ErrorNotice error={cfg.error} onRetry={cfg.reload} /> : !cfg.data?.agent && !cfg.data?.connections?.length ? <NotSetUp /> : (
        <div className="lg:-mx-5 lg:-my-4 lg:grid lg:min-h-[calc(100dvh-49px)] lg:grid-cols-[280px_minmax(0,1fr)]">
          <nav aria-label="Chats" className={cx('w-full space-y-1 lg:border-r lg:border-line lg:bg-menu/40 lg:px-2 lg:py-3', !mobileListOpen && 'hidden lg:block')}>
            <p className="px-2 pb-1 text-xs font-medium text-muted">Recent</p>
            {(list.data || []).map((c) => {
              const info = agentInfo(c.agent, agents, connections);
              const dateText = chatDate(c.created_at || c.updated_at);
              const isThinking = Boolean(activeChatRuns.get(`convo:${c.id}`)?.busy);
              return (
                <div key={c.id} className={cx('group flex items-center gap-1 rounded-lg border pr-1 transition', current === c.id ? 'border-line bg-surface shadow-card' : 'border-transparent hover:bg-paper/60')}>
                  <a href={`#/chat/${c.id}`} onClick={() => setMobileListOpen(false)} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-sm" aria-current={current === c.id ? 'page' : undefined}>
                    <span
                      aria-hidden="true"
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold text-white"
                      style={{ backgroundColor: info.colour }}
                      title={info.name}
                    >
                      {info.icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium text-ink">{c.title}</span>
                        {dateText && <span className="shrink-0 text-2xs tabular-nums text-muted">{dateText}</span>}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs leading-snug text-muted">
                        <span className="truncate">{info.name}</span>
                        {isThinking && <span className="inline-block h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-brand" title="Thinking…" />}
                      </span>
                    </span>
                  </a>
                  <IconButton icon="close" label={`Delete ${c.title}`} onClick={() => remove(c)} className="opacity-0 group-hover:opacity-100 focus:opacity-100 [@media(hover:none)]:opacity-60" />
                </div>
              );
            })}
            {list.data && !list.data.length && <p className="px-3 text-sm text-muted">No chats yet.</p>}
          </nav>
          <section aria-label="Conversation" className={cx('flex min-w-0 flex-col', mobileListOpen && 'hidden lg:flex')}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2.5 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-semibold text-white"
                  style={{ backgroundColor: headerAgent.colour }}
                >
                  {headerAgent.icon}
                </span>
                <div className="min-w-0">
                  <Heading as="h2" className="truncate">{activeConvo?.title || 'New chat'}</Heading>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs leading-snug text-muted">
                    <span className="inline-flex items-center gap-1 rounded-md bg-paper px-1.5 py-0.5 font-medium text-ink">
                      {headerAgent.name}
                    </span>
                    {activeConvo && <span>· {chatDate(activeConvo.created_at || activeConvo.updated_at)}</span>}
                  </div>
                </div>
              </div>
              {activeChatRuns.get(`convo:${current}`)?.busy && (
                <span className="chip bg-brand-soft text-brand">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand" />
                  Thinking…
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1 px-3 py-3 sm:px-5 sm:py-4">
              <Conversation conversationId={current} scopeKey="main" onConversation={(cid) => { setCurrent(cid); list.reload(); }} />
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function agentLabel(agent, connections = []) {
  const [conn, model] = String(agent || '').split('::');
  if (conn==='workshop') return 'Saved workshop agent';
  const c = connections.find((x) => x.id === conn);
  return model ? `${model}${c ? ` on ${c.label}` : ''}` : 'none';
}

// ---------------------------------------------------------------- panel on every page

/** "Ask": a chat bubble at the bottom right of every page, above the menu on phones (F-281). */
export function ChatLauncher({ hideOnPhone }) {
  const session = useSession();
  if (session.status !== 'ready' || !session.isOwner) return null;
  return <ContextChat key={[session.me?.user?.id,session.entityId].join('/')} hideOnPhone={hideOnPhone} canOpenAsk={session.canOpen('ask')}/>;
}

const LAST_CHAT = 'nectar:last-chat';

function ContextChat({ hideOnPhone, canOpenAsk }) {
  const [task,setTask] = useState(null);
  const [reviewPlan,setReviewPlan] = useState(false);
  const [question,setQuestion] = useState(null); // asked from the search box: { id, text }
  const [problem,setProblem] = useState(null);
  const [open, setOpen] = useState(false);
  const [convo, keepConvo] = useState(() => { try { return localStorage.getItem(LAST_CHAT); } catch { return null; } });
  const setConvo = useCallback((id) => {
    keepConvo(id);
    try { if (id) localStorage.setItem(LAST_CHAT, id); else localStorage.removeItem(LAST_CHAT); } catch { /* private browsing */ }
  }, []);
  const [cfg, setCfg] = useState(null);
  // One conversation, whatever page you are on, until you press New (F-377). On a phone, following a
  // link moves the panel aside to show the page, and Ask brings it back.
  useEffect(() => {
    const moved = () => {
      setTask(null);
      setReviewPlan(false);
    };
    window.addEventListener('hashchange', moved);
    return () => window.removeEventListener('hashchange', moved);
  }, []);
  const followed = (e) => {
    const link = e.target.closest?.('a[href^="#/"]');
    if (!link || link.target === '_blank' || link.dataset.leave) return;
    if (window.innerWidth < 640) setOpen(false);
  };
  const load = useCallback(() => { setProblem(null); api.get('/api/hermes/config').then(setCfg).catch(setProblem); }, []);
  useEffect(() => { if (open && !cfg) load(); }, [open, cfg, load]);
  useEffect(() => {
    const onKey = (e) => {
      const dialogs = document.querySelectorAll('[role="dialog"]');
      if (e.key === 'Escape' && !e.defaultPrevented && (!dialogs.length || dialogs[dialogs.length - 1].hasAttribute('data-assistant'))) setOpen(false);
    };
    const ask = e => {
      setTask({page:'#/tasks',recordType:'task',recordId:e.detail});
      setReviewPlan(false);setOpen(true);
    };
    window.addEventListener('nectar:ask-task',ask);
    window.addEventListener('keydown', onKey);
    return () => {window.removeEventListener('keydown', onKey);window.removeEventListener('nectar:ask-task',ask);};
  }, []);
  useEffect(() => {
    const review = () => {setReviewPlan(true);setOpen(true);};
    window.addEventListener('nectar:plan-review',review);
    return () => window.removeEventListener('nectar:plan-review',review);
  }, []);
  useEffect(() => {
    const asked = (e) => { setTask(null); setReviewPlan(false); setConvo(null); setQuestion({ id: Date.now(), text: e.detail }); setOpen(true); };
    window.addEventListener('nectar:ask', asked);
    return () => window.removeEventListener('nectar:ask', asked);
  }, [setConvo]);
  // Beside the page on a computer, so Tab can still leave it.
  const panel = useRef(null);
  const launcher = useRef(null);
  useDialogFocus(panel, open, { trap: false, back: launcher });
  const keyboardOpen = useMobileKeyboardOpen();
  const launch = () => { setQuestion(null); setTask(null); setReviewPlan(false); setOpen(true); };
  return (
    <Fragment>
      {!open && !keyboardOpen && createPortal(
        <button ref={launcher} type="button" onClick={launch} aria-label="Ask the assistant" title="Ask the assistant"
          className={cx('fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] right-3.5 z-30 h-11 w-11 items-center justify-center gap-1.5 rounded-full rounded-br-md bg-solid text-sm font-semibold text-white shadow-float hover:bg-solid-soft lg:bottom-4 lg:w-auto lg:px-4 no-print', hideOnPhone ? 'hidden lg:flex' : 'flex')}>
          <Glyph name="ai" filled className="!h-5 !w-5 text-brand-bright" /><span className="hidden lg:inline">Ask</span>
        </button>,
        document.body,
      )}
      {open && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-end bg-scrim/45 backdrop-blur-[1px] sm:pointer-events-none sm:block sm:bg-transparent sm:backdrop-blur-none no-print"
          onClick={() => setOpen(false)}
        >
          <section ref={panel} tabIndex={-1} role="dialog" data-assistant="" onClick={(e) => { e.stopPropagation(); followed(e); }} aria-label="Assistant" className="flex h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-line bg-elevated shadow-float outline-none sm:pointer-events-auto sm:fixed sm:bottom-3 sm:right-3 sm:h-[min(620px,calc(100dvh-24px))] sm:w-[420px] sm:rounded-xl">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 font-display text-base font-semibold leading-snug text-ink"><MaestroPortrait />Assistant</p>
                {cfg?.agent && <p className="truncate text-xs leading-snug text-muted">{cfg.sendPageContext === false ? 'page sharing off' : 'page sharing available'}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <IconButton icon="mic" label="Talk to Property Maestro" onClick={() => window.dispatchEvent(new Event('nectar:voice-maestro'))} />
                {convo && <Button onClick={() => setConvo(null)}>New</Button>}
                {canOpenAsk && <TextButton data-leave="" href="#/ask" onClick={() => setOpen(false)} className="whitespace-nowrap px-1.5">Documents</TextButton>}
                <TextButton data-leave="" href={convo ? `#/chat/${convo}` : '#/chat'} onClick={() => setOpen(false)} className="whitespace-nowrap px-1.5">Full page</TextButton>
                <IconButton icon="close" label="Close chat" onClick={() => setOpen(false)} />
              </div>
            </header>
            {problem ? <div className="p-3"><ErrorNotice error={problem} onRetry={load}/></div> : !cfg ? <Loading /> : !cfg.agent && !cfg.connections?.length ? <div className="p-3"><NotSetUp /></div> : (
              <div className="min-h-0 flex-1 p-3 pb-safe sm:pb-3">
                <Conversation key={question?.id || task?.recordId || "screen"} ask={question} context={cfg.sendPageContext === false ? null : task} conversationId={convo} onConversation={setConvo} onMissing={() => setConvo(null)} compact withContext={cfg.sendPageContext !== false} reviewPlan={reviewPlan} />
              </div>
            )}
          </section>
        </div>, document.body
      )}
    </Fragment>
  );
}

// ---------------------------------------------------------------- Settings › AI and Hermes

const newConnectionId = (label, existing) => {
  const base = String(label || 'hermes').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'hermes';
  let id = base;
  for (let i = 2; existing.includes(id) || id === 'env'; i++) id = `${base}-${i}`;
  return id;
};

export function HermesSettings() {
  const session = useSession();
  const cfg = useChatConfig();
  const setting = useLoad(() => api.get('/api/config/settings').then((all) => all.hermes_chat || {}), 'hermes-setting');
  const setup = useLoad(() => api.get('/api/hermes/setup'), 'hermes-setup');
  const [agents, setAgents] = useState(null);
  const [finding, setFinding] = useState(false);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ label: '', url: '', key: '' });
  const [keys, setKeys] = useState({});
  const [tests, setTests] = useState({});

  if (cfg.loading || setting.loading) return <Loading />;
  if (cfg.error) return <ErrorNotice error={cfg.error} onRetry={cfg.reload} />;
  const value = setting.data || {};
  const own = (value.connections || []).filter((c) => c.id !== 'env');
  const owner = session.isOwner;

  const save = async (patch, note) => {
    setError(null);
    try {
      await api.put('/api/config/settings/hermes_chat', { value: { ...value, ...patch } });
      setMsg(note || 'Saved.');
      setting.reload();
      cfg.reload();
    } catch (e) { setError(e); }
  };
  const findAgents = async () => {
    setFinding(true);
    setError(null);
    try { setAgents(await api.get('/api/hermes/agents')); } catch (e) { setError(e); } finally { setFinding(false); }
  };
  const addConnection = async () => {
    if (!form.url.trim()) return;
    const id = newConnectionId(form.label || form.url.replace(/^https?:\/\//, ''), own.map((c) => c.id));
    await save({ connections: [...own, { id, label: form.label.trim() || id, url: form.url.trim() }] }, 'Connection added.');
    if (form.key.trim()) await api.put(`/api/hermes/connections/${id}/key`, { key: form.key.trim() });
    setForm({ label: '', url: '', key: '' });
    cfg.reload();
  };
  const saveKey = async (id) => {
    try { await api.put(`/api/hermes/connections/${id}/key`, { key: keys[id] || '' }); setKeys((k) => ({ ...k, [id]: '' })); setMsg('Key saved.'); cfg.reload(); } catch (e) { setError(e); }
  };
  const test = async (id) => {
    setTests((t) => ({ ...t, [id]: 'Checking…' }));
    try { const r = await api.post(`/api/hermes/connections/${id}/test`); setTests((t) => ({ ...t, [id]: r.ok ? 'Answering' : `Not answering${r.status ? ` (${r.status})` : r.error ? `: ${r.error}` : ''}` })); } catch (e) { setTests((t) => ({ ...t, [id]: e.message })); }
  };

  const agentOptions = [
    { value: '', label: 'Pick an agent' },
    ...(agents?.agents || []).map((a) => ({ value: a.id, label: (a.name || a.model)+' ('+a.connectionLabel+')' })),
    ...(value.agent && !(agents?.agents || []).some((a) => a.id === value.agent) ? [{ value: value.agent, label: agentLabel(value.agent, cfg.data.connections) }] : []),
  ];

  return (
    <>
      {msg && <Notice tone="success">{msg}</Notice>}
      {error && <ErrorNotice error={error} />}
      <Card title="Agent">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-0 w-full sm:min-w-[240px] sm:flex-1">
            <Select label="Chat with" value={value.agent || ''} onChange={(v) => save({ agent: v || null }, 'Agent chosen.')} options={agentOptions} />
          </div>
          <Button onClick={findAgents} disabled={finding || !cfg.data.connections.length}>{finding ? 'Looking…' : 'Find my agents'}</Button>
        </div>
        {agents?.errors?.map((e) => <p key={e.connection} className="mt-2 text-sm text-amber-800">{e.error}</p>)}
        {agents && !agents.agents.length && !agents.errors.length && <p className="mt-2 text-sm text-muted">No agents found.</p>}
        {!cfg.data.connections.length && <p className="mt-2 text-sm text-muted">Add a Hermes server below first.</p>}
        <div className="mt-4 grid gap-3 border-t border-line pt-4 sm:grid-cols-2">
          <Toggle checked={value.sendPageContext !== false} onChange={(v) => save({ sendPageContext: v })} label="Tell Hermes which page I'm on" info="So 'this property' works from the chat panel" />
          <Select label="Messages of history sent each time" value={String(value.historyMessages || 20)} onChange={(v) => save({ historyMessages: Number(v) })}
            options={[6, 10, 20, 40].map((n) => ({ value: String(n), label: String(n) }))} />
          <Toggle checked={value.actions !== false} onChange={(v) => save({ actions: v })} label="Let Ask change records" info="Adds and edits records, recipes and reports, each with Undo. It can never send, call or text: you press Send" />
        </div>
        <label className="mt-4 block text-sm font-medium" htmlFor="hermes-prompt">Instructions sent with every chat</label>
        <TextBox id="hermes-prompt" defaultValue={value.systemPrompt || ''} rows={4} disabled={!owner}
          onBlur={(e) => { if (e.target.value !== (value.systemPrompt || '')) save({ systemPrompt: e.target.value }, 'Instructions saved.'); }}
          className="mt-1 w-full" />
      </Card>

      <Card title="Hermes servers" info="One per Hermes profile">
        <div className="space-y-3">
          {cfg.data.connections.map((c) => (
            <div key={c.id} className="rounded-lg border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">{c.label}</p>
                  <p className="text-xs text-muted">{c.url} · {c.hasKey ? 'key saved' : 'no key'}{c.fromEnv ? ' · from the server settings (HERMES_URL)' : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  {tests[c.id] && <span className="text-xs text-muted">{tests[c.id]}</span>}
                  <Button onClick={() => test(c.id)}>Test</Button>
                  {!c.fromEnv && <Button onClick={() => save({ connections: own.filter((x) => x.id !== c.id), ...(String(value.agent || '').startsWith(`${c.id}::`) ? { agent: null } : {}) }, 'Connection removed.')}>Remove</Button>}
                </div>
              </div>
              {!c.fromEnv && (
                <div className="mt-2 flex items-end gap-2">
                  <TextInput label="API key (API_SERVER_KEY)" type="password" value={keys[c.id] || ''} onChange={(v) => setKeys((k) => ({ ...k, [c.id]: v }))} className="flex-1" />
                  <Button onClick={() => saveKey(c.id)}>{keys[c.id] ? 'Save key' : 'Clear key'}</Button>
                </div>
              )}
            </div>
          ))}
          <div className="grid gap-2 rounded-lg bg-paper p-3 sm:grid-cols-[1fr_1.4fr_1fr_auto] sm:items-end">
            <TextInput label="Name" value={form.label} onChange={(v) => setForm((f) => ({ ...f, label: v }))} placeholder="Work profile" />
            <TextInput label="Address" value={form.url} onChange={(v) => setForm((f) => ({ ...f, url: v }))} placeholder="http://hermes.lan:8642" />
            <TextInput label="API key" type="password" value={form.key} onChange={(v) => setForm((f) => ({ ...f, key: v }))} />
            <Button onClick={addConnection} disabled={!owner || !form.url.trim()}>Add</Button>
          </div>
        </div>
      </Card>

      <Card title="Set up Hermes" info="Run once on the Hermes machine">
        <ol className="list-decimal space-y-3 pl-5 text-sm">
          <li>
            Switch on Hermes's API server: add these lines to <code>~/.hermes/.env</code> (or a profile's <code>.env</code> in <code>~/.hermes/profiles/&lt;name&gt;/</code>, with its own port), then run <code>hermes gateway</code>.
            <pre tabIndex={0} className="mt-2 overflow-x-auto rounded-lg bg-solid p-3 text-xs text-white">{setup.data?.env}</pre>
          </li>
          <li>
            Give Hermes the NectarOS tools: add this to Hermes's <code>config.yaml</code>, using the app's automation token (<code>API_TOKEN</code> in the app server's <code>.env</code>), then restart Hermes.
            <pre tabIndex={0} className="mt-2 overflow-x-auto rounded-lg bg-solid p-3 text-xs text-white">{setup.data?.mcp}</pre>
          </li>
          <li>Add the Hermes address and the <code>API_SERVER_KEY</code> above, press <strong>Find my agents</strong> and pick one.</li>
          <li>Ask something from the <a className="font-medium underline" href="#/chat">Chat</a> page or the <strong>Ask</strong> button on any page.</li>
        </ol>
      </Card>
    </>
  );
}
