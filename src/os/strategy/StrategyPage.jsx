// The strategy planner (decision 219). It fills the screen with no menus, with a read-only forecast on smaller screens.
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { goBack } from '../../router.js';
import { Button, EmptyState, Glyph, Heading, IconButton, Segmented } from '../../components/ui.jsx';
import { METRIC, ROUTES, band, compare, options, risks } from '../../lib/finance/planner.js';
import { GOALS, HOME_SETTABLE, LABELS, SETTABLE, STEP_SETTABLE, about, applyChanges, askFacts, describe, difference, monthly, newPlan, nextMove, openPlan, plainAnswer, planInput, readSentence, worthChecking } from '../../lib/strategyPlan.js';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';
import AppStatusBar from '../components/AppStatusBar.jsx';
import { useSession } from '../session.jsx';
import { showToast, toastSaved } from '../toast.js';
import { AreasPanel, AskPanel, HomePanel, HousePanel, PlansPanel, Sentence, SettingsPanel } from './Panels.jsx';
import PlanView from './PlanView.jsx';

const CompareView = lazy(() => import('./CompareView.jsx'));

const COMPUTER = '(min-width: 1024px) and (hover: hover)';
function useComputer() {
  const [on, setOn] = useState(() => window.matchMedia(COMPUTER).matches);
  useEffect(() => {
    const q = window.matchMedia(COMPUTER); const turn = () => setOn(q.matches);
    q.addEventListener('change', turn); return () => q.removeEventListener('change', turn);
  }, []);
  return on;
}

export default function StrategyPage() {
  const computer = useComputer();
  const load = useLoad(() => api.get('/api/strategy'), 'strategy');
  if (load.error) return <main className="p-6"><Heading as="h1" size="page" className="mb-3">Strategy</Heading><ErrorNotice error={load.error} onRetry={load.reload} /><Button className="mt-3" onClick={goBack}>Go back</Button></main>;
  if (!load.data) return <main className="p-6"><Heading as="h1" size="page">Strategy</Heading><p role="status" className="mt-2 text-sm text-muted">Reading your records…</p></main>;
  if (!load.data.records.owners.length) return <main className="grid min-h-screen place-items-center p-4"><EmptyState as="h1" title="Add an owner first" body="The plan starts from who owns what. Add yourself or a company in Owners." action={<Button href="#/owners">Open owners</Button>} /></main>;
  return computer ? <Planner data={load.data} /> : <PocketPlan data={load.data} />;
}

function PocketPlan({ data }) {
  const { records, current } = data;
  const plan = openPlan(current?.plan, records.start);
  const input = planInput(plan, records);
  const comparison = compare(input);
  const route = comparison.all[plan.route] || comparison.all[comparison.best];
  const move = nextMove(input, route);
  return (
    <main className="mx-auto max-w-xl space-y-5 p-4">
      <Heading as="h1" size="page">Strategy</Heading>
      <p className="text-sm text-muted">Estimated outcomes by the end of {input.until}. Open on a computer to edit the plan.</p>
      {Object.values(comparison.all).map((r) => (
        <section key={r.route} className="space-y-3 rounded-xl border border-line bg-paper p-4">
          <Heading as="h2">{ROUTES[r.route].name}{r === route ? ' · Current plan' : ''}</Heading>
          <dl className="grid grid-cols-2 gap-2 text-sm tabular-nums">
            <dt>Net worth</dt><dd className="text-right">{about(r.end.net)}</dd>
            <dt>Monthly income</dt><dd className="text-right">{monthly(r.end.income)}</dd>
            <dt>Cash and funds</dt><dd className="text-right">{about(r.end.ready)}</dd>
          </dl>
        </section>
      ))}
      {move && <section><Heading as="h2">{move.title}</Heading><p className="text-sm">{move.body}</p></section>}
      <Button onClick={goBack}>Go back</Button>
    </main>
  );
}

/** The same text for the same plan, whatever order its parts were set in: the database hands them back in its own order. */
const text = (p) => JSON.stringify(p, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

function Planner({ data }) {
  const { records } = data; const { start } = records;
  const session = useSession();
  const blank = useMemo(() => newPlan(start), [start]);
  const [plans, setPlans] = useState(data.plans);
  const [first] = useState(() => { const kept = data.current || {}; return { plan: openPlan(kept.plan, start), scenario: data.plans.find((p) => p.id === kept.scenario)?.id || null, tab: kept.tab === 'compare' ? 'compare' : 'plan', started: kept.started || {} }; });
  const [plan, setPlan] = useState(first.plan);
  const [past, setPast] = useState([]); const [future, setFuture] = useState([]);
  const [scenarioId, setScenarioId] = useState(first.scenario);
  const [tab, setTabOnly] = useState(first.tab);
  const [started, setStarted] = useState(first.started);
  const [panel, setPanel] = useState(() => (window.innerWidth >= 1360 ? { name: 'ask' } : null));
  const [at, setAt] = useState(null); const [zoom, setZoom] = useState('all'); const [metricPicked, setMetric] = useState(null);
  const [chat, setChat] = useState([]); const [pending, setPending] = useState(null); const [asking, setAsking] = useState(false);
  const main = useRef(null);

  // The sums
  const A = useMemo(() => planInput(plan, records), [plan, records]);
  const C = useMemo(() => compare(A), [A]);
  const R = C.all[plan.route] || C.all[C.best]; const key = METRIC[A.goal];
  const B = useMemo(() => band(A, R.route), [A, R.route]);
  const why = useMemo(() => risks(A, R.route), [A, R.route]);
  const move = useMemo(() => nextMove(A, R), [A, R]);
  const end = useCallback((p) => { const a = planInput(p, records); const c = compare(a); return { a, r: c.all[p.route] || c.all[c.best] }; }, [records]);
  const scenario = plans.find((p) => p.id === scenarioId) || null;
  const base = useMemo(() => text(scenario ? openPlan(scenario.plan, start) : blank), [scenario, start, blank]);
  const dirty = base !== text(plan);

  // What is on screen is kept in the account, so it is there next time.
  const firstRun = useRef(true); const waiting = useRef(null); const latest = useRef(null);
  const revision = useRef(data.revision);
  const queue = useRef(Promise.resolve());
  const keep = useCallback(() => {
    clearTimeout(waiting.current);
    waiting.current = null;
    const snapshot = latest.current;
    queue.current = queue.current.then(async () => {
      const saved = await api.put('/api/strategy/current', { plan: snapshot, revision: revision.current });
      revision.current = saved.revision;
    }).catch((e) => showToast(`Your plan couldn’t be saved. ${e.message}`, { tone: 'danger', duration: 8000 }));
  }, []);
  latest.current = { plan, scenario: scenarioId, tab, started };
  useEffect(() => {
    if (firstRun.current) { firstRun.current = false; return; }
    clearTimeout(waiting.current);
    waiting.current = setTimeout(keep, 600);
  }, [plan, scenarioId, tab, started, keep]);
  useEffect(() => () => { if (waiting.current) keep(); }, [keep]);

  // Changing it. Every change can be undone, and says what it did to the goal.
  const put = (next) => { setPast((l) => [...l.slice(-60), plan]); setFuture([]); setPlan(next); };
  const undoRef = useRef(null);
  const undo = () => { if (!past.length) return; setFuture((l) => [plan, ...l]); setPlan(past[past.length - 1]); setPast(past.slice(0, -1)); };
  const redo = () => { if (!future.length) return; setPast((l) => [...l, plan]); setPlan(future[0]); setFuture(future.slice(1)); };
  undoRef.current = undo;
  const change = (label, fn, { quiet, after } = {}) => {
    const next = structuredClone(plan); fn(next);
    if (text(next) === text(plan)) return;
    const { a, r } = end(next); const d = r.end[METRIC[a.goal]] - R.end[key]; const alike = a.goal === A.goal && a.until === A.until;
    put(next);
    if (!alike) setAt(null);
    const more = after?.() || (quiet || !alike ? '' : Math.abs(d) < 50 ? `No real difference by ${a.until}` : `${difference(d, key)} by ${a.until}`);
    showToast(more ? `${label}. ${more}.` : `${label}.`, { duration: 7000, action: { label: 'Undo', onClick: () => undoRef.current() } });
  };
  const refuse = (label) => showToast(`${label} can’t be that. Try another figure`, { tone: 'warning' });
  const setOwn = (k, v) => { const good = SETTABLE[k](v); if (good === undefined) return refuse(LABELS[k]); if (k === 'goal') setMetric(null); return change(`${LABELS[k]} changed`, (p) => { p.own[k] = good; }); };
  const resetOwn = (k) => change(`${LABELS[k]} is back to your records`, (p) => { delete p.own[k]; });
  const nameOf = (id) => records.homes.find((h) => h.id === id)?.name || 'That home';
  const setHome = (id, k, v) => { const good = HOME_SETTABLE[k](v); if (good === undefined) return refuse('That figure'); return change(`${nameOf(id)} updated`, (p) => { p.homes[id] = { ...p.homes[id], [k]: good }; }); };
  const resetHome = (id, k) => change(`${nameOf(id)} is back to your records`, (p) => { delete p.homes[id]?.[k]; });
  /** `whole` replaces everything set on that house. */
  const setStep = (i, o, label, whole) => {
    const good = {};
    for (const [k, v] of Object.entries(o)) { good[k] = v === undefined || !STEP_SETTABLE[k] ? v : STEP_SETTABLE[k](v); if (v !== undefined && good[k] === undefined) { refuse('That figure'); return; } }
    change(label, (p) => { p.steps[i] = strip({ ...(whole ? {} : p.steps[i]), ...good }); if (!Object.keys(p.steps[i]).length) delete p.steps[i]; });
  };
  const setRoute = (route) => change(`Showing ${ROUTES[route].name.toLowerCase()}`, (p) => { p.route = route === C.best ? null : route; });

  const open = (name, sel = null) => setPanel((was) => (was?.name === name && was.sel === sel ? null : { name, sel }));
  const setTab = (t) => { setTabOnly(t); if (main.current) main.current.scrollTop = 0; };

  // Scenarios
  const show = (p) => { put(openPlan(p.plan, start)); setScenarioId(p.id); setAt(null); setMetric(null); setPending(null); };
  const failed = (e) => { showToast(`That didn’t save: ${e.message}`, { tone: 'danger', duration: 8000 }); return false; };
  const saveAs = async (name) => { try { const row = await api.post('/api/strategy/plans', { name, plan }); setPlans((l) => [row, ...l]); setScenarioId(row.id); toastSaved(); return true; } catch (e) { return failed(e); } };
  const savePlan = async () => { try { const row = await api.put(`/api/strategy/plans/${scenario.id}`, { plan }); setPlans((l) => l.map((p) => (p.id === row.id ? row : p))); toastSaved(); return true; } catch (e) { return failed(e); } };
  const removePlan = async (p) => { try { await api.del(`/api/strategy/plans/${p.id}`); setPlans((l) => l.filter((x) => x.id !== p.id)); if (scenarioId === p.id) setScenarioId(null); toastSaved('Deleted'); } catch (e) { failed(e); } };
  const fresh = () => { change('Started again from your records', (p) => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, structuredClone(blank)); }, { quiet: true }); setScenarioId(null); };
  const outcomeOf = (p) => { const { a, r } = end(openPlan(p.plan, start)); return `${ROUTES[r.route].name} · ${about(r.end.net)} by ${a.until} · ${monthly(r.end.income)} a month`; };

  // Asking
  const say = (m) => setChat((l) => [...l.slice(-30), m]);
  const settle = (done) => setChat((l) => l.map((m, i) => (i === l.length - 1 ? { ...m, done } : m)));
  const ask = async (q) => {
    if (asking) return;
    if (pending) settle('Left as it was');
    setPanel({ name: 'ask', sel: null }); setPending(null); say({ from: 'me', text: q });
    const got = { C, R, B, why, move, checks: worthChecking(records, plan) };
    let reply = null; let changes = []; let trouble = null;
    if (data.ai) {
      setAsking(true);
      try { ({ reply, changes } = await api.post('/api/strategy/ask', { question: q, facts: askFacts(A, records, got), earlier: chat.map(({ from, text: t }) => ({ from, text: t })) })); } catch (e) { trouble = e.message; }
      setAsking(false);
    }
    let made = applyChanges(plan, changes, records);
    if (!made.done.length && !reply) {
      const read = readSentence(q, records); made = applyChanges(plan, read || [], records);
      if (!read && /(best|optimal|what (should|to|do) .*buy|which (house|area))/i.test(q)) {
        const top = options(A, R.route === 'save' ? 'save' : 'buy')[0];
        if (top) { made = applyChanges(plan, [{ type: 'house', number: null, ...top.spec }], records); reply = `I tried every kind of house in your areas. A ${describe(A, top.spec)} does most for your goal. It rests on area averages, so check it against real listings.`; }
      }
      reply ||= made.done.length ? null : plainAnswer(q, A, got) || (trouble ? `The AI didn’t answer: ${trouble}` : data.ai ? 'I couldn’t answer that with figures I can stand behind. Try asking it another way.' : 'I only follow a few kinds of sentence without AI, such as “I’m getting £20,000 in June” or “I can save £800 a month”.');
    }
    if (made.done.length && text(made.plan) !== text(plan)) {
      const { a, r } = end(made.plan); const alike = a.goal === A.goal && a.until === A.until; const d = r.end[key] - R.end[key];
      setPending({ ...made, on: text(plan), effect: !alike ? `${about(r.end.net)} and ${monthly(r.end.income)} a month by ${a.until}` : Math.abs(d) < 50 ? 'No real difference' : `${difference(d, key)} by ${a.until}` });
      reply ||= alike && d < -50 ? 'That leaves you with less, so I would only do it if you need to.' : 'Here is what that does.';
    } else reply ||= 'Your plan already does that.';
    say({ from: 'ai', text: reply });
  };
  // A plan changed since the suggestion was worked out gets it applied afresh only if nothing moved underneath.
  useEffect(() => { if (pending && pending.on !== text(plan)) setPending(null); }, [plan, pending]);
  const accept = () => { const { plan: next } = pending; settle(`Done: ${pending.done.join(', ')}`); setPending(null); change(pending.done[0], (p) => { for (const k of Object.keys(p)) delete p[k]; Object.assign(p, next); }); };
  const leave = () => { settle('Left as it was'); setPending(null); };

  const s = { records, ai: data.ai, plan, A, C, R, B, why, move, key, at, setAt, zoom, setZoom, metric: metricPicked || GOALS[A.goal].key, setMetric, sel: panel?.sel, open, setTab, change, setOwn, resetOwn, setHome, resetHome, setStep, setRoute,
    plans, scenario, dirty, outcomeOf, load: show, saveAs, savePlan, removePlan, fresh, chat, pending, asking, ask, accept, leave, started, setStarted, canStart: session.canOpen('projects') };
  const close = () => setPanel(null);
  const PANELS = { ask: AskPanel, set: SettingsPanel, areas: AreasPanel, plans: PlansPanel, home: HomePanel, house: HousePanel }; const Side = PANELS[panel?.name];
  useEffect(() => {
    const press = (e) => {
      if (e.target.closest?.('input, select, textarea, [role=dialog]')) return;
      if (e.key === 'Escape') setPanel(null);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); undoRef.current(); }
    };
    window.addEventListener('keydown', press); return () => window.removeEventListener('keydown', press);
  }, []);

  return (
    <div className="flex h-screen flex-col bg-surface text-ink">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2">
        <Button onClick={goBack}><Glyph name="left" />NectarOS</Button>
        <Heading as="h1" size="page" className="mx-2">Strategy</Heading>
        <Button onClick={() => open('plans')} aria-expanded={panel?.name === 'plans'}><span className="max-w-[14rem] truncate">{scenario?.name || 'My plan'}</span>{dirty && <span className="h-1.5 w-1.5 rounded-full bg-brand" title="Changed since it was saved"><span className="sr-only">, changed</span></span>}<Glyph name="down" /></Button>
        <Segmented label="View" value={tab} onChange={setTab} options={[{ value: 'plan', label: 'Plan' }, { value: 'compare', label: 'Compare' }]} />
        <span className="flex-1" />
        <a href="#/finance/capital" className="hidden text-xs font-medium text-muted underline decoration-edge underline-offset-2 hover:text-ink xl:inline">Finance › Capital</a>
        <IconButton icon="undo" label="Undo" disabled={!past.length} onClick={undo} /><IconButton icon="redo" label="Redo" disabled={!future.length} onClick={redo} />
        <Button onClick={() => open('set')} aria-expanded={panel?.name === 'set'}><Glyph name="settings" />Assumptions</Button><Button onClick={() => open('ask')} aria-expanded={panel?.name === 'ask'}><Glyph name="ai" />Ask</Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <main ref={main} className="min-w-0 flex-1 overflow-y-auto overflow-x-hidden px-6 py-5 xl:px-10">
          <div className="mx-auto max-w-[1240px] space-y-7">
            <AppStatusBar />
            <Sentence s={s} />
            {tab === 'compare' ? <Suspense fallback={<Loading />}><CompareView s={s} /></Suspense> : <PlanView s={s} />}
            <p className="border-t border-line pt-3 text-xs text-muted">Values, rents, loans and cash come from your records unless you typed over them. {A.taxOn ? 'Tax is a guide.' : 'Figures are before income tax and company tax, apart from tax on a sale.'} It adds up every owner’s money to plan with, so check with your accountant before moving any between them. A guide to plan with, not financial advice.</p>
          </div>
        </main>
        {Side && <aside aria-label="Side panel" className="flex w-[372px] shrink-0 flex-col border-l border-line"><Side key={`${panel.name}${panel.sel || ''}`} s={s} id={panel.sel} onClose={close} /></aside>}
      </div>
    </div>
  );
}
