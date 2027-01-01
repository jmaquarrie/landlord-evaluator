import { Card, FigureRow, Stat, Button, Heading, Tag, TextButton } from '../../components/ui.jsx';
import { api } from '../api.js';
import { useSettingsRead } from '../settingsData.js';
import { ErrorNotice, Loading } from '../components.jsx';
import { money } from '../fields.js';

const ai = [
  ['ai', 'Maestro and assignments'],
  ['usage', 'Usage and spending'],
];
const automation = [
  ['autopilot', 'Automation rules'],
  ['sending', 'Approvals and safety'],
  ['recipes', 'Phone and messaging'],
];
export function WorkspaceLinks({ active }) {
  const group = [ai, automation].find((items) => items.some(([id]) => id === active));
  if (!group) return null;
  return (
    <nav aria-label="Related settings" className="flex flex-wrap gap-2">
      {group
        .filter(([id]) => id !== active)
        .map(([id, label]) => (
          <Button key={id} href={'#/settings/' + id}>
            {label}
          </Button>
        ))}
      {group === automation && <Button href="#/history?approvals=1">Approval history</Button>}
    </nav>
  );
}

export default function SettingsHome() {
  const services = useSettingsRead('services', () => api.get('/api/connections'));
  const budget = useSettingsRead('budget', () => api.get('/api/ai/budget'));
  const safety = useSettingsRead('pause', () => api.get('/api/settings/kill-switch'));
  const rows = services.data;
  const issues = rows?.filter((c) => c.state === 'problem') || [];
  const b = budget.data;
  return (
    <>
      <Card title="Workspace overview" actions={<><Button onClick={()=>window.dispatchEvent(new Event('nectar:toggle-chat'))}>Ask Maestro</Button><Button href="#/settings/health">System health</Button></>}>
        <ErrorNotice error={services.error || budget.error || safety.error} />
        {services.loading && <Loading />}
        <FigureRow>
          <Stat
            label="Integrations"
            value={rows ? rows.filter((c) => c.state !== 'off').length : '—'}
            hint="Configured services"
            href="#/settings/connections"
          />
          <Stat
            label="Needs attention"
            value={rows ? issues.length : '—'}
            hint="Connection issues"
            href="#/settings/connections"
          />
          <Stat
            label="AI spending"
            value={b ? money(b.spent) : '—'}
            hint={b?.cap ? 'Monthly limit ' + money(b.cap) : 'This month'}
            href="#/settings/usage"
          />
          <Stat
            label="Recipes"
            value={safety.data ? (safety.data.enabled ? 'Paused' : 'Available') : '—'}
            hint={safety.data ? 'Global pause ' + (safety.data.enabled ? 'active' : 'inactive') : 'Checking global pause…'}
            href="#/settings/sending"
          />
        </FigureRow>
        {issues.map((c) => (
          <div key={c.id} className="flex items-center gap-3 border-t border-line py-3 text-sm">
            <div className="min-w-0 flex-1">
              <strong>{c.name}</strong>
              <p className="break-words text-muted">{c.detail}</p>
            </div>
            <TextButton href={c.href}>Review</TextButton>
          </div>
        ))}
        {b?.warn && <Tag tone="warning">Review your AI spending limit</Tag>}
      </Card>
      <Heading as="h2">Quick links</Heading>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          ['account', 'My account', 'Profile, security and active devices'],
          ['connections', 'Connected services', 'Review connections and add integrations'],
          ['ai', 'AI assignments', 'Choose which agent handles each task'],
          ['sending', 'Approvals and safety', 'Review limits and pause recipes'],
          ['finance', 'Finance', 'Accounting, reserves and FreeAgent'],
          ['users', 'People and access', 'Manage your team and permissions'],
        ].map(([id, name, description]) => (
          <a className="panel p-3 sm:p-4 hover:border-brand" key={id} href={'#/settings/' + id}>
            <span className="font-semibold">{name}</span>
            <span className="mt-1 block text-sm text-muted">{description}</span>
          </a>
        ))}
      </div>
    </>
  );
}
