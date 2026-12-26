// What protects your data, and what doesn't yet (GET /api/protection).
import { Card, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading } from '../components.jsx';

const STATES = { good: ['success', 'Protected'], warn: ['warning', 'Could be better'], bad: ['danger', 'Not protected'], unknown: ['neutral', 'Can’t tell'] };
const ORDER = ['bad', 'warn', 'unknown', 'good'];

export default function ProtectionCard() {
  const load = useLoad(() => api.get('/api/protection'), 'protection');
  const checks = [...(load.data?.checks || [])].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  return (
    <Card title="Is my data protected?" info="Checked each time you open this page. It only says Protected for what NectarOS can see for itself.">
      <ErrorNotice error={load.error} onRetry={load.reload} />
      {!load.data && !load.error ? <Loading /> : (
        <ul className="divide-y divide-line text-sm">
          {checks.map((c) => (
            <li key={c.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-0 flex-1 basis-60">
                <div className="font-semibold text-ink">{c.label}</div>
                <div className="text-xs text-muted">{c.detail}</div>
                {c.href && c.state !== 'good' && c.href !== '#/settings/server' && <a className="text-xs text-brand hover:underline" href={c.href}>Open settings</a>}
              </div>
              <Tag tone={STATES[c.state][0]}>{STATES[c.state][1]}</Tag>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
