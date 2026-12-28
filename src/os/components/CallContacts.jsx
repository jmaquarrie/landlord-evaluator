// Who to call: type a name to find them, or a number to ring it (F-613).
import { useMemo, useState } from 'react';
import { Button, Picker, Input, Tag, TextButton, cx } from '../../components/ui.jsx';
import { matchCallContacts } from '../../lib/callContacts.js';
import { Table } from '../components.jsx';

const FIRST = 50;

/** `onPick(contact)`, or `onNumber(text)` as a number is typed. `picked` is the contact chosen. */
export default function CallContacts({ contacts, picked, onPick, number, onNumber }) {
  const [text, setText] = useState(number || '');
  const [kind, setKind] = useState('');
  const [all, setAll] = useState(false);
  const kinds = useMemo(() => [...new Set(contacts.map((c) => c.kind).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [contacts]);
  const found = useMemo(() => matchCallContacts(contacts, { text, kind }), [contacts, text, kind]);
  const type = (v) => { setText(v); setAll(false); onPick(null); onNumber(/^[\d\s()+-]+$/.test(v.trim()) ? v.trim() : ''); };

  if (picked) {
    return (
      <div className="flex items-center gap-3 rounded-lg bg-paper px-3 py-2">
        <div className="min-w-0 flex-1 text-sm">
          <div className="truncate font-medium text-ink">{picked.name}</div>
          <div className="truncate text-xs text-muted">{[picked.kind, picked.company, picked.phone].filter(Boolean).join(' · ')}</div>
        </div>
        <TextButton onClick={() => onPick(null)}>Change</TextButton>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input autoFocus type="search" className="min-w-0 flex-1" aria-label="Name or phone number" placeholder="Name or number" value={text} onChange={(e) => type(e.target.value)} />
        {kinds.length > 1 && (
          <Picker aria-label="Type of contact" className="w-36 shrink-0" value={kind} onChange={(e) => { setKind(e.target.value); setAll(false); }}>
            <option value="">All types</option>
            {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
          </Picker>
        )}
      </div>
      {found.length ? (
        <div className="max-h-[45vh] overflow-y-auto rounded-lg border border-line">
          <Table label="Contacts" rows={all ? found : found.slice(0, FIRST)} onRowClick={(c) => { if (c.phone) onPick(c); }}
            rowProps={(c) => ({ className: cx(!c.phone && '!cursor-default opacity-60') })}
            columns={[
              { key: 'name', label: 'Name', render: (c) => (
                <button type="button" disabled={!c.phone} className="block max-w-[11rem] truncate text-left font-medium text-ink sm:max-w-[13rem]" onClick={(e) => { e.stopPropagation(); onPick(c); }}>{c.name}
                  <span className="block truncate text-xs font-normal text-muted">{[c.kind, c.company].filter(Boolean).join(' · ')}</span></button>
              ) },
              { key: 'phone', label: 'Phone', render: (c) => (c.do_not_call ? <Tag tone="danger">Do not call</Tag> : c.phone ? <span className="tabular-nums">{c.phone}</span> : <span className="text-muted">No number</span>) },
            ]} />
          {found.length > FIRST && !all && <div className="p-2"><Button onClick={() => setAll(true)}>Show {found.length - FIRST} more</Button></div>}
        </div>
      ) : <p className="text-sm text-muted">{number ? 'Nobody saved has this number. Press Call to ring it.' : 'Nobody matches. Try fewer letters, or type the number.'}</p>}
    </div>
  );
}
