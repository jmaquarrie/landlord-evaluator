// Rental rules, England: the landlord register, rent increases, pet requests, papers tenants must
// have, and ending a tenancy. Dates: src/lib/rentalLaw.js. Server: server/src/domain/rentalLaw.js.
import { useState } from 'react';
import { Button, Card, DataTable, EmptyState, Glyph, Notice, Sections, Select, Tag, TextInput, cx, Info } from '../../components/ui.jsx';
import { toastSaved } from '../toast.js';
import { addMonths, groundDates, noticeBy, petReplyBy, registerFee, rentIncrease } from '../../lib/rentalLaw.js';
import { RENTAL_RULES_SECTIONS } from '../../lib/pageSections.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { RENT_FREQUENCIES, money } from '../fields.js';
import { dayMonth, dueLabel, dueTone, todayIso } from '../format.js';
import { entityFilter, useSession } from '../session.jsx';
import FormModal, { Fields, More } from '../components/FormModal.jsx';
import { sentWords } from '../components/AsksFirst.jsx';

const who = (t) => t.tenants?.join(', ') || 'Tenant not named';
const often = (f) => RENT_FREQUENCIES.find((x) => x.value === f)?.label.toLowerCase() || '';
const pounds = (n) => `£${Number(n).toLocaleString('en-GB', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export default function RentalRulesPage({ tab }) {
  return <RequireServer title="Rental rules"><Rules wanted={RENTAL_RULES_SECTIONS.some((s) => s.id === tab) ? tab : null} /></RequireServer>;
}

function Rules({ wanted }) {
  const session = useSession();
  const query = { ...entityFilter(session), ...(session.property ? { property_id: session.property.id } : {}) };
  const load = useLoad(() => api.get('/api/rental-rules', query), `rental-rules:${JSON.stringify(query)}`);
  const d = load.data;
  const parts = { register: Register, requests: Requests, papers: Papers, ending: Ending };
  return (
    <>
      <PageHeader title="Rental rules" info="England only for now. Dates are worked out from the rules on GOV.UK, not by AI. This is not legal advice: check with a solicitor before giving a tenant notice to leave." />
      <ErrorNotice error={load.error} onRetry={load.reload} />
      {load.loading && !d ? <Loading /> : d && (!d.properties.length
        ? <EmptyState title="No homes to rent in England" body="Properties in England show here. Commercial lets and serviced accommodation have different rules." />
        : <Sections name="rental-rules" sections={RENTAL_RULES_SECTIONS} wanted={wanted}>{(id) => {
          const Part = parts[id];
          return <><Part d={d} reload={load.reload} /><Sources d={d} tab={id} /></>;
        }}</Sections>)}
    </>
  );
}

const SOURCES = {
  register: [['register', 'Register guidance'], ['service', 'Register a property']],
  requests: [['rent', 'Rent increases'], ['rentLaw', 'Housing Act, section 13'], ['pets', 'Pet requests']],
  papers: [['terms', 'Written information for tenants']],
  ending: [['grounds', 'Grounds for possession'], ['notice', 'Giving notice'], ['relet', 'Letting again after notice']],
};
function Sources({ d, tab }) {
  return (
    <p className="mt-3 text-xs text-muted">
      Rules checked {dayMonth(d.register.checkedOn)} against{' '}
      {SOURCES[tab].map(([key, label], i) => <span key={key}>{i > 0 && ', '}<a className="text-ink underline decoration-edge underline-offset-2" href={d.register.sources?.[key]} target="_blank" rel="noreferrer">{label}</a></span>)}.
    </p>
  );
}

// ---- Register ----
const STATES = {
  late: ['danger', 'Late'], open: ['warning', 'Register now'], soon: ['neutral', 'Not open yet'], details: ['warning', 'Details to add'], registered: ['success', 'Registered'],
  not_let: ['neutral', 'Not let'], no_region: ['warning', 'Region needed'], not_needed: ['neutral', 'Not needed'],
};
function Register({ d, reload }) {
  const session = useSession();
  const [editing, setEditing] = useState(null);
  const [landlord, setLandlord] = useState(null);
  const owners = [...new Map(d.properties.map((p) => [p.entity_id, p])).values()];
  const todo = d.properties.filter((p) => ['late', 'open', 'soon'].includes(p.state));
  return (
    <>
      {todo.length > 0 && <p className="mb-2 text-sm text-ink">{todo.length} to register. Doing {todo.length === 1 ? 'it' : 'them all'} today would cost {pounds(todo.reduce((sum, p) => sum + p.fee, 0))}, then {pounds(d.rules.registerFeeGbp * todo.length)} a year.</p>}
      <ul className="panel divide-y divide-line">
        {d.properties.map((p) => (
          <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2.5 sm:px-4">
            <div className="min-w-0">
              <a href={`#/property/${p.id}/tenancy`} className="block truncate text-sm font-semibold text-ink hover:underline">{p.name}</a>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                <Tag tone={STATES[p.state][0]}>{STATES[p.state][1]}</Tag>
                <span>{registerLine(p)}</span>
              </div>
            </div>
            {session.canWrite(p.entity_id) && <Button className="shrink-0" onClick={() => setEditing(p)}>{p.registered_on || p.not_needed ? 'Edit' : 'Record'}</Button>}
          </li>
        ))}
      </ul>
      <Card title="Landlord accounts" className="mt-3" info="Each owner registers once, free, and gets a landlord number. All of an owner's properties share one renewal date: a year after the first was registered. Joint owners must each register.">
        <ul className="divide-y divide-line">
          {owners.map((p) => (
            <li key={p.entity_id} className="flex items-center justify-between gap-3 py-2">
              <span className="min-w-0"><span className="block truncate text-sm font-medium text-ink">{p.entity_name}</span>
                <span className="block text-xs text-muted">{[p.landlord_number || 'No landlord number yet', p.renews_on && `Renews ${dayMonth(p.renews_on)}`].filter(Boolean).join(' · ')}</span></span>
              {session.canWrite(p.entity_id) && <Button onClick={() => setLandlord(p)}>Edit</Button>}
            </li>
          ))}
        </ul>
      </Card>
      {editing && <RegisterModal p={editing} d={d} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {landlord && <LandlordModal p={landlord} onClose={() => setLandlord(null)} onSaved={() => { setLandlord(null); reload(); }} />}
    </>
  );
}
function registerLine(p) {
  if (p.state === 'registered') return p.number || 'No property number recorded';
  if (p.state === 'details') return `Add certificates and tenancy details by ${dayMonth(p.due)}`;
  if (p.state === 'not_needed') return p.not_needed;
  if (p.state === 'no_region') return p.postcode ? 'The postcode could not be looked up. Choose the region.' : 'Add a postcode, or choose the region.';
  if (p.state === 'not_let') return p.deadline ? `${p.region}. Register when it is let${p.deadline ? `, from ${dayMonth(p.opens)}` : ''}` : 'Register when it is let';
  return `${p.region} · by ${dayMonth(p.deadline)} · ${pounds(p.fee)} if done today`;
}

function useSave(onSaved) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (fn) => {
    setBusy(true);
    setError(null);
    try { const kept = await fn(); toastSaved(); onSaved(kept); } catch (e) { setError(e); setBusy(false); }
  };
  return { busy, error, save };
}

function RegisterModal({ p, d, onClose, onSaved }) {
  const [f, setF] = useState({ number: p.number || '', registered_on: p.registered_on || '', details_on: p.details_on || '', region: p.picked_region || '', not_needed: p.not_needed || '' });
  const { busy, error, save } = useSave(onSaved);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  const on = f.registered_on || d.on;
  return (
    <FormModal title={`Register entry · ${p.name}`} onClose={onClose} busy={busy} error={error} save={() => save(() => api.put(`/api/rental-rules/register/${p.id}`, f))}>
      <p className="text-sm">Register on <a className="text-ink underline decoration-edge underline-offset-2" href={d.register.sources?.service} target="_blank" rel="noreferrer">GOV.UK</a>, then record it here. <Info>You must start it and pay yourself. An agent can add the details after.</Info></p>
      <Fields>
        <TextInput label="Registered on" type="date" value={f.registered_on} onChange={set('registered_on')} hint={`Fee: ${pounds(registerFee({ on, renewsOn: p.renews_on, fee: d.rules.registerFeeGbp, chargesFrom: d.register.chargesFrom }))}`} />
        <TextInput label="Property number" placeholder="P-XXXX-XXXX" value={f.number} onChange={set('number')} />
      </Fields>
      <TextInput label="All details added on" type="date" value={f.details_on} onChange={set('details_on')} info={`Gas, electrical and energy certificates and the tenancy, within ${d.rules.registerDetailsDays} days`} />
      <More name="register" hint="Region, why it doesn’t need registering" values={[f.region, f.not_needed]}>
        <Select label="Region" value={f.region} onChange={set('region')} options={[{ value: '', label: p.region && !p.picked_region ? `From postcode: ${p.region}` : 'From postcode' }, ...d.register.regions.map((r) => ({ value: r.region, label: r.region }))]} />
        <TextInput label="Doesn’t need registering because" placeholder="It is let to a company" info="Another reason: a lodger in your own home. Leave blank if it does need it." value={f.not_needed} onChange={set('not_needed')} />
      </More>
    </FormModal>
  );
}
function LandlordModal({ p, onClose, onSaved }) {
  const [f, setF] = useState({ number: p.landlord_number || '', renews_on: p.renews_on || '' });
  const { busy, error, save } = useSave(onSaved);
  return (
    <FormModal title={`Landlord account · ${p.entity_name}`} onClose={onClose} busy={busy} error={error} save={() => save(() => api.put(`/api/rental-rules/landlord/${p.entity_id}`, f))}>
      <Fields>
        <TextInput label="Landlord number" placeholder="L-XXXX-XXXX" value={f.number} onChange={(number) => setF({ ...f, number })} />
        <TextInput label="Renews on" type="date" info="Set from the first property registered" value={f.renews_on} onChange={(renews_on) => setF({ ...f, renews_on })} />
      </Fields>
      {f.renews_on && <Button onClick={() => setF({ ...f, renews_on: addMonths(f.renews_on, 12) })}>Renewed: move on a year</Button>}
    </FormModal>
  );
}

// ---- Rent increases and pets ----
function Requests({ d, reload, compact }) {
  const session = useSession();
  const [open, setOpen] = useState(null); // { kind, tenancy, request }
  const [error, setError] = useState(null);
  const [sent, setSent] = useState(null);
  const writable = (t) => session.canWrite(d.properties.find((p) => p.id === t.property_id)?.entity_id);
  const live = d.requests.filter((r) => r.status === 'open');
  const past = d.requests.filter((r) => r.status !== 'open');
  const act = async (fn, message) => { setError(null); setSent(null); try { const res = await fn(); setSent(message ? sentWords(res, message) : null); reload(); } catch (e) { setError(e); } };
  const tenancyOf = (r) => d.tenancies.find((t) => t.id === r.tenancy_id);
  const row = (r) => {
    const t = tenancyOf(r);
    const can = r.status === 'open' && t && writable(t);
    const edit = () => setOpen({ kind: r.kind, tenancy: t, request: r });
    return (
      <li key={r.id} className="flex items-start justify-between gap-3 px-3 py-2.5 sm:px-4">
        <div className="min-w-0 text-sm">
          <div className="font-semibold text-ink">{r.kind === 'pet' ? `Pet: ${r.data.pet}` : `Rent ${pounds(r.data.from)} to ${pounds(r.data.rent)}`}</div>
          <div className="text-xs text-muted">{compact ? '' : `${r.property_name} · `}{requestLine(r)}</div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {r.due && r.step !== 'given' && <Tag tone={dueTone(r.due, 10)}>{dueLabel(r.due)}</Tag>}
          {can && <ActionsMenu items={[
            r.step === 'update' && { label: 'Update the rent', onClick: () => act(() => api.post(`/api/rental-rules/requests/${r.id}/start`, {}), 'The rent on the tenancy is updated.') },
            { label: r.kind === 'pet' ? 'Record answer' : 'Edit', onClick: edit },
            session.isOwner && (r.step === 'give' || (r.kind === 'pet' && r.data.answer)) && { label: 'Draft email to agent', onClick: () => act(() => api.post(`/api/rental-rules/requests/${r.id}/draft`, {}), 'The email is on its way.') },
            'divider',
            { label: 'Cancel', danger: true, onClick: async () => { if (await confirmDialog({ title: 'Cancel this?', message: 'It stays in the history but stops reminding you.', confirmLabel: 'Cancel it', danger: true })) act(() => api.post(`/api/rental-rules/requests/${r.id}/cancel`, {})); } },
          ].filter(Boolean)} />}
        </div>
      </li>
    );
  };
  return (
    <>
      <ErrorNotice error={error} />
      {sent && <div className="mb-3 sm:mb-4"><Notice tone="success">{sent}</Notice></div>}
      {live.length > 0 && <ul className="panel mb-3 sm:mb-4 divide-y divide-line">{live.map(row)}</ul>}
      {!d.tenancies.length ? <EmptyState title="No tenancies recorded" body="Add a tenancy to a property to plan a rent increase or log a pet request." /> : (
        <ul className="panel divide-y divide-line">
          {d.tenancies.map((t) => {
            const rising = live.some((r) => r.kind === 'rent' && r.tenancy_id === t.id);
            return (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5 sm:px-4">
                <div className="min-w-0 text-sm">
                  <div className="font-semibold text-ink">{compact ? who(t) : t.property_id ? <a href={`#/property/${t.property_id}/tenancy`} className="hover:underline">{t.property_name}</a> : t.property_name}</div>
                  <div className="text-xs text-muted">{t.rent == null ? 'No rent recorded' : `${money(t.rent)} ${often(t.rent_frequency)}`} · {rising ? 'Increase in progress' : `can rise from ${dayMonth(t.next_increase.earliest)}`}</div>
                </div>
                {writable(t) && <div className="flex gap-2">
                  <Button onClick={() => setOpen({ kind: 'pet', tenancy: t })}>Log pet request</Button>
                  {!rising && <Button onClick={() => setOpen({ kind: 'rent', tenancy: t })}>Raise rent</Button>}
                </div>}
              </li>
            );
          })}
        </ul>
      )}
      {past.length > 0 && <details className="mt-3"><summary className="cursor-pointer text-xs font-medium text-muted">Finished ({past.length})</summary><ul className="panel mt-2 divide-y divide-line">{past.map(row)}</ul></details>}
      {open?.kind === 'rent' && <RentModal {...open} d={d} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
      {open?.kind === 'pet' && <PetModal {...open} d={d} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </>
  );
}
function requestLine(r) {
  const x = r.data;
  if (r.status === 'cancelled') return 'Cancelled';
  if (r.kind === 'pet') {
    if (r.status === 'done') return `${x.answer === 'yes' ? 'Agreed' : 'Refused'} ${dayMonth(x.answered_on)}`;
    return r.step === 'waiting' ? 'Waiting for the tenant to send information' : `Answer in writing by ${dayMonth(r.due)}`;
  }
  if (r.status === 'done') return `Started ${dayMonth(x.starts_on)}`;
  return r.step === 'give' ? `Give Form 4A by ${dayMonth(x.give_by)} to start ${dayMonth(x.starts_on)}` : r.step === 'given' ? `Form 4A given ${dayMonth(x.given_on)}. Starts ${dayMonth(x.starts_on)}` : `Started ${dayMonth(x.starts_on)}. Update the rent on the tenancy`;
}

function RentModal({ tenancy: t, request, d, onClose, onSaved }) {
  const x = request?.data || {};
  const [f, setF] = useState({ rent: x.rent ?? '', starts_on: x.starts_on || '', last_increase: x.last_increase || '', given_on: x.given_on || '' });
  const { busy, error, save } = useSave(onSaved);
  const set = (k) => (v) => setF((y) => ({ ...y, [k]: v }));
  const last = [f.last_increase, t.last_increase].filter(Boolean).sort().at(-1) || null;
  const { earliest, because } = rentIncrease({ tenancy: t, lastIncrease: last, noticeOn: f.given_on || d.on, noticeMonths: d.rules.rentNoticeMonths });
  const starts = f.starts_on || earliest;
  const rise = Number(f.rent) - Number(t.rent);
  const early = starts < earliest;
  const lastBox = <TextInput label="Last increased on" type="date" max={todayIso()} value={f.last_increase} onChange={set('last_increase')} hint={t.last_increase ? `Recorded here: ${dayMonth(t.last_increase)}` : 'Leave blank if it never has'} />;
  const givenBox = <TextInput label="Form 4A given on" type="date" max={todayIso()} value={f.given_on} onChange={set('given_on')} hint={`Last day: ${dayMonth(noticeBy(starts, d.rules.rentNoticeMonths))}. Allow time for post`} />;
  const known = !!t.last_increase; // asked for up front only when nothing is recorded
  return (
    <FormModal title={`Raise rent · ${t.property_name}`} onClose={onClose} busy={busy} error={error} disabled={early} needs={!(rise > 0) && 'a higher rent'}
      save={() => save(() => (request ? api.patch(`/api/rental-rules/requests/${request.id}`, { ...f, starts_on: starts }) : api.post('/api/rental-rules/requests', { kind: 'rent', tenancy_id: t.id, ...f, starts_on: starts })))}>
      <Fields>
        <TextInput label="New rent (£)" inputMode="decimal" value={f.rent} onChange={set('rent')} hint={t.rent == null ? 'Add the current rent to the tenancy first' : rise > 0 ? `${pounds(rise)} more, ${((rise / t.rent) * 100).toFixed(1)}% up on ${pounds(t.rent)}` : `Now ${pounds(t.rent)} ${often(t.rent_frequency)}`} />
        <TextInput label="Starts" type="date" value={starts} onChange={set('starts_on')} hint={`Earliest: ${dayMonth(earliest)}, ${because}`} />
        {!known && lastBox}
        {request && givenBox}
      </Fields>
      {early && <Notice tone="warning">That start date is too early. Choose {dayMonth(earliest)} or later, on the first day of a rent period.</Notice>}
      <p className="text-xs text-muted">Every increase needs <a className="text-ink underline decoration-edge underline-offset-2" href={d.register.sources?.rent} target="_blank" rel="noreferrer">Form 4A</a>. <Info>Even one the tenant has agreed to. They can ask a tribunal to check it is no higher than the market rent.</Info> <a className="text-ink underline decoration-edge underline-offset-2" href="#/rents">See local rents</a></p>
      {(known || !request) && <More name="raise-rent" hint={[!request && 'Form 4A given', known && 'last increase'].filter(Boolean).join(', ')} values={[!request && f.given_on, known && f.last_increase]}>
        <Fields>{!request && givenBox}{known && lastBox}</Fields>
      </More>}
    </FormModal>
  );
}

function PetModal({ tenancy: t, request, d, onClose, onSaved }) {
  const x = request?.data || {};
  const [f, setF] = useState({ pet: '', asked_on: todayIso(), info_asked_on: '', info_given_on: '', agreed_until: '', answer: '', reason: '', answered_on: '', ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v || ''])) });
  const { busy, error, save } = useSave(onSaved);
  const set = (k) => (v) => setF((y) => ({ ...y, [k]: v }));
  const due = f.asked_on ? petReplyBy(f, { days: d.rules.petReplyDays, extra: d.rules.petExtraDays }) : null;
  return (
    <FormModal title={`Pet request · ${t.property_name}`} onClose={onClose} busy={busy} error={error}
      needs={[!f.pet.trim() && 'the pet', !f.asked_on && 'the date they asked', f.answer === 'no' && !f.reason.trim() && 'a reason']}
      save={() => save(() => (request ? api.patch(`/api/rental-rules/requests/${request.id}`, f) : api.post('/api/rental-rules/requests', { kind: 'pet', tenancy_id: t.id, ...f })))}>
      <Notice>{due ? <>Answer in writing by <strong>{dayMonth(due)}</strong>.</> : 'The clock waits until the tenant sends what you asked for.'} You can only refuse for a good reason.</Notice>
      <Fields>
        <TextInput label="Pet" placeholder="A small dog" value={f.pet} onChange={set('pet')} />
        <TextInput label="Asked in writing on" type="date" max={todayIso()} value={f.asked_on} onChange={set('asked_on')} />
        <Select label="Your answer" value={f.answer} onChange={set('answer')} options={[{ value: '', label: 'Not decided' }, { value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
        {f.answer && <TextInput label="Told them in writing on" type="date" max={todayIso()} value={f.answered_on} onChange={set('answered_on')} info="Finishes this request" />}
      </Fields>
      {f.answer === 'no' && <TextInput label="Reason" value={f.reason} onChange={set('reason')} placeholder="Your own lease bans pets" info="The tenant can challenge it in court" />}
      <More name="pet" label="More time" hint="You asked for information, or agreed a later date" values={[f.info_asked_on, f.info_given_on, f.agreed_until]}>
        <Fields>
          <TextInput label="Asked them for more on" type="date" value={f.info_asked_on} onChange={set('info_asked_on')} />
          {f.info_asked_on && <TextInput label="They sent it on" type="date" value={f.info_given_on} onChange={set('info_given_on')} />}
          <TextInput label="Later date you both agreed" type="date" value={f.agreed_until} onChange={set('agreed_until')} />
        </Fields>
      </More>
    </FormModal>
  );
}

// ---- Papers ----
function Papers({ d, reload }) {
  const session = useSession();
  const [on, setOn] = useState(todayIso());
  const [picked, setPicked] = useState([]);
  const { busy, error, save } = useSave(() => { setPicked([]); reload(); });
  const gaps = d.tenancies.filter((t) => !t.terms_given_on && t.status !== 'upcoming');
  const can = (t) => session.canWrite(d.properties.find((p) => p.id === t.property_id)?.entity_id);
  if (!d.tenancies.length) return <EmptyState title="No tenancies recorded" body="Add a tenancy to a property to check its papers." />;
  return (
    <>
      <p className="mb-2 text-sm text-ink">Tenancies from before 1 May 2026 needed the Renters’ Rights Act information sheet by 31 May 2026. Newer ones need the main terms in writing before they are agreed. Your agent may have done this: ask for the date and a copy.</p>
      <ErrorNotice error={error} />
      <DataTable>
        <thead><tr>{gaps.some(can) && <th><span className="sr-only">Choose</span></th>}<th>Property</th><th>Needs</th><th>Served</th></tr></thead>
        <tbody>{d.tenancies.map((t) => (
          <tr key={t.id}>
            {gaps.some(can) && (
              <td className="w-9">
                {!t.terms_given_on && can(t)
                  ? <input type="checkbox" className="h-4 w-4 accent-brand" aria-label={`Choose ${t.property_name}`} checked={picked.includes(t.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, t.id] : picked.filter((i) => i !== t.id))} />
                  : <Glyph name="check" className="text-muted" />}
              </td>
            )}
            <td><a className="font-medium text-ink hover:underline" href={`#/property/${t.property_id}/tenancy`}>{t.property_name}</a><div className="text-xs text-muted">{who(t)}</div></td>
            <td className="text-muted">{t.terms ? t.terms.label : 'Add the start date'}</td>
            <td>
              {t.terms_given_on
                ? <Tag tone={t.terms && t.terms_given_on > t.terms.due ? 'warning' : 'success'}>Served · {dayMonth(t.terms_given_on)}{t.terms && t.terms_given_on > t.terms.due ? ', late' : ''}</Tag>
                : <Tag tone="warning">Not served</Tag>}
              {t.prescribed_info_on && <div className="mt-0.5 text-2xs text-muted">Prescribed info · {dayMonth(t.prescribed_info_on)}</div>}
            </td>
          </tr>
        ))}</tbody>
      </DataTable>
      {gaps.some(can) && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <TextInput label="Given on" type="date" max={todayIso()} value={on} onChange={setOn} />
          <Button variant="primary" disabled={busy || !picked.length || !on} onClick={() => save(() => api.post('/api/rental-rules/terms', { tenancy_ids: picked, given_on: on }))}>{busy ? 'Saving…' : 'Record as given'}</Button>
        </div>
      )}
    </>
  );
}

// ---- Ending a tenancy ----
function Ending({ d }) {
  const [id, setId] = useState(d.tenancies[0]?.id || '');
  const [on, setOn] = useState(todayIso());
  const t = d.tenancies.find((x) => x.id === id);
  if (!t) return <EmptyState title="No tenancies recorded" body="Add a tenancy to a property to see the dates." />;
  const p = d.properties.find((x) => x.id === t.property_id);
  const checks = [
    Number(t.deposit) > 0 && [!!t.deposit_protected_on, 'Deposit protected', 'A court will refuse most notices until the deposit is protected or returned'],
    Number(t.deposit) > 0 && [!!t.prescribed_info_on, 'Prescribed information given', 'Needed with the deposit'],
    [!!t.start_on, 'Start date recorded', 'Needed to work out the protected first year'],
    p.registered_on ? [true, 'Property registered'] : null,
  ].filter(Boolean);
  return (
    <>
      <div className="mb-3 grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_180px]">
        <Select label="Tenancy" value={id} onChange={setId} options={d.tenancies.map((x) => ({ value: x.id, label: `${x.property_name} · ${who(x)}` }))} />
        <TextInput label="If notice is given on" type="date" value={on} onChange={(v) => v && setOn(v)} />
      </div>
      <Card title="Before you give notice" className="mb-3">
        <ul className="space-y-1.5">{checks.map(([ok, label, why]) => <li key={label} className="flex items-start gap-2 text-sm"><Tag tone={ok ? 'success' : 'danger'}>{ok ? 'Yes' : 'Not recorded'}</Tag><span>{label}{!ok && <span className="block text-xs text-muted">{why}</span>}</span></li>)}</ul>
        <p className="mt-2 text-xs text-muted">Notice is given on Form 3A. There are no “no fault” notices any more, and tenants do not have to leave until a court says so. Get legal advice first.</p>
      </Card>
      <ul className="panel divide-y divide-line">
        {d.grounds.map((g) => {
          const x = groundDates(g, { noticeOn: on, startOn: t.start_on });
          return (
            <li key={g.ground} className="flex items-start justify-between gap-3 px-3 py-2.5 sm:px-4">
              <div className="min-w-0 text-sm">
                <div className="font-semibold text-ink">{g.label}</div>
                <div className="text-xs text-muted">Ground {g.ground} · {g.mandatory ? 'court must agree if proved' : 'court decides if it is fair'}</div>
                {(g.note || x.relet || g.protectedMonths) && <div className={cx('mt-0.5 text-xs text-muted')}>{[g.note, g.protectedMonths && `Not in the first ${g.protectedMonths} months.`, x.relet && `You can’t let or advertise it again until after ${dayMonth(x.relet)}.`].filter(Boolean).join(' ')}</div>}
              </div>
              <div className="shrink-0 text-right text-sm"><div className="font-medium tabular-nums text-ink">{x.courtFrom ? dayMonth(x.courtFrom) : dayMonth(x.ends)}</div><div className="text-2xs text-muted">{x.courtFrom ? 'earliest court order' : 'notice can end'}</div></div>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted">There are other grounds for special cases, such as agricultural and supported housing.</p>
    </>
  );
}

/** The same requests, for one property. */
export function PropertyRentalRules({ propertyId }) {
  const load = useLoad(() => api.get('/api/rental-rules', { property_id: propertyId }), `rental-rules:${propertyId}`);
  if (!load.data?.properties.length || !load.data.tenancies.length) return <ErrorNotice error={load.error} />;
  return <Card title="Rent and pets" className="mt-3" info="Rent can rise once a year with Form 4A and two months of notice. Pet requests need a written answer in 28 days."><Requests d={load.data} reload={load.reload} compact /></Card>;
}
