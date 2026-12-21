import { useState } from 'react';
import { Button } from '../../components/ui.jsx';
import { localInputValue, remindLabel, remindOptions } from '../../lib/remind.js';
import ObjectActions from './ObjectActions.jsx';

/** "Remind me later" with quick times and a date picker. onPick gets an ISO time. */
export default function RemindMenu({ onPick, remindAt, label = 'Remind me later', disabled, children }) {
  const options = remindOptions(new Date(), remindAt);
  const [custom, setCustom] = useState('');
  const valid = custom && new Date(custom) > new Date();
  return (
    <ObjectActions label={label} size="sm" disabled={disabled}>
      {options.map((o) => (
        <button key={o.id} type="button" onClick={() => onPick(o.at.toISOString())}>
          <span className="flex-1">{o.label}</span>
          <span className="text-xs font-normal text-muted">{remindLabel(o.at)}</span>
        </button>
      ))}
      <div className="mt-1 flex items-center gap-1.5 border-t border-line px-1 pt-2">
        <input type="datetime-local" aria-label="Pick a date and time" value={custom} min={localInputValue(new Date())}
          onChange={(e) => setCustom(e.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-white px-1.5 text-xs" />
        <Button size="sm" variant="primary" disabled={!valid} onClick={() => onPick(new Date(custom).toISOString())}>Set</Button>
      </div>
      {children}
    </ObjectActions>
  );
}
