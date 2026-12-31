import MaestroPortrait from '../components/MaestroPortrait.jsx';
import { dayMonth } from '../format.js';
import { useState } from 'react';
import { api, useLoad } from '../api.js';
import { useAgencyChoices } from '../agencyChoices.js';
import { Button, Card, Glyph, Select, Tag, TextInput, TextButton } from '../../components/ui.jsx';
import { ErrorNotice } from '../components.jsx';
import { operatingFields, operatingProfile } from '../../lib/propertyOperations.js';
import FormModal from './FormModal.jsx';

function Profile({ p, data, onClose, reload }) {
  const [scope, setScope] = useState('property');
  const key = scope === 'account' ? scope : scope + ':' + (scope === 'entity' ? p.entity_id : p.id);
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const agents = useAgencyChoices([data.agent]);
  const profiles = data.profiles;
  const fields = drafts[key] || profiles[key] || {};
  const set = (name, value) => setDrafts({ ...drafts, [key]: { ...fields, [name]: value } });
  const inherited = operatingProfile(
    {
      account: scope === 'account' ? {} : profiles.account,
      ...(scope === 'property' ? { ['entity:' + p.entity_id]: profiles['entity:' + p.entity_id] } : {}),
    },
    p.entity_id,
    p.id,
  );
  async function save() {
    setBusy(true);
    try {
      await api.put('/api/investor/operations/' + p.id, { scope, fields, previous: profiles[key] || {} });
      reload();
      onClose();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }
  return (
    <FormModal
      title="Operating profile"
      saveLabel="Save this level"
      save={save}
      busy={busy}
      error={error}
      onClose={onClose}
    >
      <Select
        label="Apply to"
        value={scope}
        onChange={setScope}
        options={[
          { value: 'property', label: p.name },
          { value: 'entity', label: 'This entity’s properties' },
          { value: 'account', label: 'All properties' },
        ]}
      />
      <p className="text-sm text-muted">
        Blank fields inherit the level above. Property settings take priority over entity and account defaults. Targets
        leave signed terms and financial reserves unchanged.
      </p>
      <Select
        label="Default agent"
        value={fields.agent || ''}
        onChange={(v) => set('agent', v)}
        hint="A letting agent on the property takes priority."
        options={[
          { value: '', label: 'Use inherited agent' },
          ...(agents.data || [])
            .filter((a) => !a.id.startsWith('company:'))
            .map((a) => ({ value: a.id, label: a.name })),
        ]}
      />
      <Select
        label="Track agent promises"
        value={String(fields.track ?? '')}
        onChange={(v) => set('track', v === '' ? null : v === 'true')}
        options={[
          { value: '', label: 'Inherit (' + (inherited.track ? 'on' : 'off') + ')' },
          { value: 'true', label: 'On' },
          { value: 'false', label: 'Off' },
        ]}
        hint="Daily checks create tasks from the linked agent’s emails, WhatsApp messages, call summaries and meeting notes from the last week. Confirm completion yourself."
      />
      <div className="grid gap-3 sm:grid-cols-2">
        {operatingFields.map(([name, label, min = 0, max]) => (
          <TextInput
            key={name}
            type="number"
            step={min === 1 ? 1 : 0.01}
            min={min}
            max={max}
            label={label}
            placeholder={String(inherited[name] ?? '')}
            value={fields[name] ?? ''}
            onChange={(v) => set(name, v === '' ? '' : Number(v))}
          />
        ))}
      </div>
      <p className="text-xs text-muted">
        Repair limits can only tighten automatic approvals. At the two-quote threshold you must review the evidence
        yourself. Save each level separately.
      </p>
    </FormModal>
  );
}

export default function PropertyOperations({ p }) {
  const [edit, setEdit] = useState(false);
  const { data, error, reload } = useLoad(() => api.get('/api/investor/operations/' + p.id), p.id);
  if (!data) return error ? <ErrorNotice error={error} onRetry={reload} /> : null;
  const open = data.promises.filter((t) => !t.done_at);
  return (
    <Card title={<span className="flex items-center gap-2"><MaestroPortrait />Maestro Property manager</span>} actions={<Button onClick={() => setEdit(true)}>Operating profile</Button>}>
      <div className="divide-y divide-line">
        {data.items.map(([label, detail, tab, warn]) => (
          <a
            key={label}
            href={'#/property/' + p.id + '/' + tab}
            className="flex min-h-11 items-center justify-between gap-3 text-sm"
          >
            <span className="flex items-center gap-2 font-medium"><Glyph className="text-brand" name={({ Rent: 'money', Compliance: 'shieldCheck', Repairs: 'settings', Promises: 'clock', Finance: 'chart' })[label] || 'home'} />{label}</span>
            <span className="text-right text-muted">
              {detail} {warn && <Tag tone="warning">Review</Tag>}
            </span>
          </a>
        ))}
      </div>
      {open.map((t) => (
        <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 text-sm">
          <a className="min-w-0 flex-1 break-words underline" href={'#/tasks/' + t.project_id + '/' + t.id}>
            {t.name} · {dayMonth(t.due_on)}
          </a>
          <details className="w-full">
            <summary className="cursor-pointer text-xs font-medium">Evidence</summary>
            <p className="my-2 break-words text-muted">{t.excerpt || 'Check the original record.'}</p>
            <TextButton
              href={
                ['email', 'whatsapp'].includes(t.data.source)
                  ? '#/' + t.data.source + '/' + encodeURIComponent(t.data.sourceId)
                  : '#/property/' + p.id + '/activity'
              }
            >
              Open source
            </TextButton>
          </details>
        </div>
      ))}
      {data.recent && (
        <a href={'#/recipes/runs/' + data.recent.id} className="block py-1 text-xs underline">
          Last recipe · {data.recent.name} · {data.recent.status.replaceAll('_', ' ')}
        </a>
      )}
      {data.next && (
        <a href={'#' + data.next.path} className="block py-1 text-xs underline">
          Next check · {data.next.title} · {dayMonth(data.next.date)}
        </a>
      )}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          Review every {data.profile.review} months · Follow up in {data.profile.chase} days
          {data.profile.reserve != null ? ' · Reserve target £' + data.profile.reserve : ''}
        </span>
        <TextButton href="#/recipes/marketplace">Agent recipes</TextButton>
      </div>
      {edit && <Profile p={p} data={data} reload={reload} onClose={() => setEdit(false)} />}
    </Card>
  );
}
