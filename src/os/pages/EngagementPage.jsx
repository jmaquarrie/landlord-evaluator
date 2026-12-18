import { useState } from 'react';
import { hashQuery } from '../../router.js';
import { Button, Card, Notice, Select, Tag, TextArea, TextInput } from '../../components/ui.jsx';
import { dayAfter, expandMail } from '../../lib/engagement.js';
import { useStore } from '../../state/store.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import { useSession } from '../session.jsx';

const root = '/api/engagement';
const link = 'text-sm font-medium text-teal underline';
const approval = (id) => '#/?approval=' + encodeURIComponent(id);

function Composer({ data, initial, close, saved }) {
  const { templates, criteria, contacts, signature, today } = data;
  const source = initial || {};
  const selected = contacts.find((c) => c.id === (initial?.contact_id || hashQuery().contact));
  const [form, set] = useState({
    contact_id: selected?.id || '',
    recipient: selected?.addresses[0] || '',
    start_on: today,
    end_on: dayAfter(today, source.duration || 90),
    cadence: source.cadence || 14,
    name: source.name || '',
    subject: source.subject || '',
    body: source.body || '',
  });
  const [brief, describe] = useState('');
  const [busy, waiting] = useState('');
  const [error, fail] = useState(null);
  const [notice, tell] = useState('');
  const update = (patch) => set((v) => ({ ...v, ...patch }));
  const contact = contacts.find((c) => c.id === form.contact_id);
  const preview = expandMail(form, { contact: contact?.name, criteria, signature });
  const complete = form.name.trim() && form.subject.trim() && form.body.trim();
  const duration = Math.round((Date.parse(form.end_on) - Date.parse(form.start_on)) / 86400000);
  const count = duration >= 0 && form.cadence > 0 ? 1 + Math.floor(duration / form.cadence) : 0;
  const use = (t) => {
    if (t)
      update({
        name: t.name,
        subject: t.subject,
        body: t.body,
        cadence: t.cadence,
        end_on: dayAfter(form.start_on, t.duration),
      });
  };
  async function run(which) {
    fail(null);
    waiting(which);
    tell('');
    try {
      if (which === 'ai') {
        update(await api.post(root + '/generate', { brief }));
        tell('Review and edit the suggested message before saving.');
      }
      if (which === 'template') {
        const t = await api.post(root + '/templates', { ...form, duration: Math.max(1, duration) });
        tell('Saved ' + t.name + ' to templates.');
        saved(null);
      }
      if (which === 'plan') {
        const p = await api.post(root + '/plans', form);
        saved(p);
      }
    } catch (e) {
      fail(e);
    } finally {
      waiting('');
    }
  }
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <Card
        title="Email workflow"
        actions={
          <Button size="sm" onClick={close} disabled={!!busy}>
            Cancel
          </Button>
        }
      >
        <div className="space-y-3">
          <Select
            label="Start from a template"
            value=""
            onChange={(id) => use(templates.find((t) => t.id === id))}
            options={[
              { value: '', label: 'Choose to replace the message…' },
              ...templates.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          <TextInput
            label="Workflow name"
            maxLength={120}
            value={form.name}
            onChange={(name) => update({ name })}
            placeholder="Fortnightly listing check"
          />
          <Select
            label="Contact"
            value={form.contact_id}
            options={[
              { value: '', label: 'Choose a contact with an email address' },
              ...contacts.map((c) => ({ value: c.id, label: c.name + ' · ' + c.addresses[0] })),
            ]}
            onChange={(id) =>
              update({ contact_id: id, recipient: contacts.find((c) => c.id === id)?.addresses[0] || '' })
            }
          />
          {!contacts.length && (
            <a className={link} href="#/contacts">
              Add a contact with an email address
            </a>
          )}
          {contact?.addresses.length > 1 && (
            <Select
              label="Recipient"
              value={form.recipient}
              options={contact.addresses.map((a) => ({ value: a, label: a }))}
              onChange={(recipient) => update({ recipient })}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-3">
            <TextInput
              type="date"
              label="First draft"
              value={form.start_on}
              onChange={(start_on) => update({ start_on })}
            />
            <TextInput
              type="date"
              label="End date"
              value={form.end_on}
              min={form.start_on}
              onChange={(end_on) => update({ end_on })}
            />
            <TextInput
              type="number"
              label="Every (days)"
              min={1}
              max={3650}
              value={form.cadence}
              onChange={(cadence) => update({ cadence })}
            />
          </div>
          <details className="rounded-lg border border-line p-3">
            <summary className="cursor-pointer text-sm font-medium">Draft a template with AI</summary>
            <div className="mt-3 space-y-2">
              <TextArea
                label="What should the email ask for?"
                value={brief}
                onChange={describe}
                rows={2}
                maxLength={1500}
              />
              <p className="text-xs text-muted">
                Your default Hermes agent receives this brief, your search areas and price ceiling. Keep contact details
                out of the brief.
              </p>
              <Button disabled={!!busy || !brief.trim()} onClick={() => run('ai')}>
                {busy === 'ai' ? 'Drafting…' : 'Generate template'}
              </Button>
            </div>
          </details>
          <TextInput label="Subject" value={form.subject} maxLength={200} onChange={(subject) => update({ subject })} />
          <TextArea
            label="Message"
            value={form.body}
            rows={7}
            maxLength={12000}
            onChange={(body) => update({ body })}
          />
          <div className="flex flex-wrap gap-2">
            {['first_name', 'buy_box', 'signature'].map((k) => (
              <Button size="sm" key={k} onClick={() => update({ body: form.body + '{{' + k + '}}' })}>
                + {k.replace('_', ' ')}
              </Button>
            ))}
          </div>
        </div>
      </Card>
      <div className="space-y-3 xl:sticky xl:top-4">
        <Card title="Draft preview" subtitle={form.recipient || 'Choose the recipient'}>
          <div className="break-words rounded-lg bg-paper p-4 text-sm">
            <h3 className="font-semibold">{preview.subject || 'No subject yet'}</h3>
            <p className="mt-3 whitespace-pre-wrap">{preview.body || 'Write your message or choose a template.'}</p>
          </div>
          <p className="mt-3 text-xs text-muted">
            Each new draft uses your latest{' '}
            <a className="underline" href="#/buy-box" target="_blank" rel="noreferrer">
              buy box
            </a>{' '}
            areas and maximum price. Your return targets stay private.
          </p>
          <p className="mt-3 text-sm">
            {count
              ? 'Up to ' + count + ' drafts · every ' + form.cadence + ' day' + (Number(form.cadence) === 1 ? '' : 's')
              : 'Check dates and frequency'}
          </p>
          <p className="mt-2 text-xs text-muted">
            Approve each message on Today for delivery by {data.sendVia}. Dates use UK time. Missed drafts are skipped.
          </p>
          <ErrorNotice error={error} />
          {notice && <Notice tone="success">{notice}</Notice>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              disabled={!!busy || !complete || !form.recipient || !count}
              variant="primary"
              onClick={() => run('plan')}
            >
              {busy === 'plan' ? 'Saving…' : 'Start workflow'}
            </Button>
            <Button disabled={!!busy || !complete || !count} onClick={() => run('template')}>
              Save as template
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

function Engagement() {
  const { syncNow } = useStore();
  const data = useLoad(async () => {
    await syncNow(false);
    return api.get(root);
  }, 'engagement');
  const [edit, show] = useState(hashQuery().contact ? {} : null);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState(null);
  const [msg, tell] = useState('');
  const [review, select] = useState('');
  if (data.loading && !data.data) return <Loading />;
  if (!data.data) return <ErrorNotice error={data.error} onRetry={data.reload} />;
  const { plans, templates, schedulerEnabled, today } = data.data;
  const start = (t) => {
    show(t);
    tell('');
    select('');
    fail(null);
    window.scrollTo(0, 0);
  };
  const act = async (fn) => {
    setBusy(true);
    fail(null);
    tell('');
    select('');
    try {
      await fn();
      data.reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const prepare = async (p) => {
    const result = await api.post(root + '/plans/' + p.id + '/prepare', {});
    if (result.approval) {
      tell('Draft ready for approval.');
      select(result.approval.id);
      window.dispatchEvent(new Event('nectar:approvals'));
    } else tell('No new draft due. Check the workflow and last delivery.');
  };
  const change = (p, status) => {
    if (
      status === 'removed' &&
      !window.confirm(
        'Remove this workflow and withdraw its pending draft? Already approved messages can still be delivered.',
      )
    )
      return;
    act(() => api.patch(root + '/plans/' + p.id, { status, revision: p.revision }));
  };
  const saved = (p) => {
    if (!p) {
      data.reload();
      return;
    }
    show(null);
    if (p.next_on <= today) act(() => prepare(p));
    else {
      tell('Workflow scheduled for ' + p.next_on + '.');
      data.reload();
    }
  };
  return (
    <div className="space-y-4">
      <PageHeader
        title="Engagement"
        subtitle="Keep in touch with your contacts"
        actions={
          !edit && (
            <>
              <Button onClick={data.reload}>Refresh</Button>
              <Button onClick={() => start({})} variant="primary">
                + New workflow
              </Button>
            </>
          )
        }
      />
      <ErrorNotice error={error || data.error} onRetry={data.reload} />
      {msg && (
        <Notice tone="success">
          {msg}{' '}
          {review && (
            <a className={link} href={approval(review)}>
              Review on Today
            </a>
          )}
        </Notice>
      )}
      {!schedulerEnabled && (
        <Notice tone="warning">Automatic preparation is off. Use Prepare draft when a workflow is due.</Notice>
      )}
      {edit ? (
        <Composer data={data.data} initial={edit} close={() => show(null)} saved={saved} />
      ) : (
        <>
          <Card title="Workflows" subtitle="Each email needs your approval. Pausing withdraws pending drafts.">
            {!plans.length ? (
              <p className="text-sm text-muted">Choose a template below or start with a blank email.</p>
            ) : (
              <ul className="divide-y divide-line">
                {plans.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div className="min-w-0 space-y-1 break-words">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold">{p.name}</h3>
                        <Tag tone={p.status === 'active' ? 'success' : 'neutral'}>{p.status}</Tag>
                      </div>
                      <div>
                        {p.contact ? (
                          <a className={link} href={'#/contact/' + encodeURIComponent(p.contact_id)}>
                            {p.contact}
                          </a>
                        ) : (
                          'Unavailable contact'
                        )}{' '}
                        · <span className="text-sm text-muted">{p.recipient}</span>
                      </div>
                      <p className="text-xs text-muted">
                        {p.start_on} – {p.end_on} · every {p.cadence} days{' '}
                        {p.next_on && p.status === 'active' && ' · Next ' + p.next_on}
                      </p>
                      {p.delivery && (
                        <p className="text-sm">
                          Last draft · {p.delivery}{' '}
                          {p.delivery === 'pending' && (
                            <a className={link} href={approval(p.last_approval_id)}>
                              Review draft
                            </a>
                          )}
                        </p>
                      )}
                      {p.issue && <p className="text-sm text-rose-700">{p.issue}</p>}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {p.status === 'active' && p.next_on <= today && !['pending', 'approved'].includes(p.delivery) && (
                        <Button disabled={busy} size="sm" onClick={() => act(() => prepare(p))}>
                          Prepare draft
                        </Button>
                      )}
                      {p.status !== 'finished' && (
                        <Button
                          size="sm"
                          disabled={busy || (p.status === 'paused' && p.end_on < today)}
                          onClick={() => change(p, p.status === 'paused' ? 'active' : 'paused')}
                        >
                          {p.status === 'active' ? 'Pause' : 'Resume'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onClick={() =>
                          start({
                            ...p,
                            duration: Math.round((Date.parse(p.end_on) - Date.parse(p.start_on)) / 86400000),
                          })
                        }
                      >
                        Duplicate
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(p, 'removed')}>
                        Remove
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <h2 className="font-display text-xl font-semibold">Templates</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {templates.map((t) => (
              <Card key={t.id} title={t.name} subtitle={'Every ' + t.cadence + ' days · ' + t.duration + ' days'}>
                <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm text-muted">{t.body}</p>
                <div className="mt-3 flex gap-2">
                  <Button onClick={() => start(t)}>Use template</Button>
                  <Button
                    disabled={busy}
                    variant="ghost"
                    onClick={() =>
                      window.confirm('Delete this template? Existing workflows keep their own copies.') &&
                      act(() => api.del(root + '/templates/' + t.id))
                    }
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
export default function EngagementPage() {
  const session = useSession();
  return (
    <RequireServer title="Engagement">
      {session.isOwner ? <Engagement /> : <Notice>Only the owner can manage email workflows.</Notice>}
    </RequireServer>
  );
}
