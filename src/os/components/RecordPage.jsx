import { useComputer } from '../../lib/phone.js';
// The page of one record (a property, a deal, a contact, a company, a project, an owner): its name, buttons, details and people down the left; its tabs, if it
// needs any, and what matters now on the right. On a phone the name is in the top bar and the details follow the page.
import { useEffect, useState } from 'react';
import { Avatar, Glyph, Heading, IconButton, Row, Tabs, TextButton, cx } from '../../components/ui.jsx';
import { sequenceNeighbors } from '../../lib/recordSequence.js';
import { useKept } from '../../lib/remembered.js';
import { navigate } from '../../router.js';
import { TopActions, useRecordName } from '../components.jsx';
import InlineCell from './InlineCell.jsx';

const ROUTE_RE = /^#\/(contact|company|property|deal|project|entity)\/([^/?]+)/;

function routeRecord() {
  try {
    const m = String(window.location.hash || '').match(ROUTE_RE);
    return m ? { type: m[1], id: decodeURIComponent(m[2]) } : null;
  } catch {
    return null;
  }
}

export default function RecordPage({ name, icon = 'home', avatar, photo, tags, subtitle, actions, note, steps, tabs, active, onTab, details, sequenceType, recordId, children }) {
  useRecordName(name, true);
  const [railHidden, setRailHidden] = useKept('record:rail-hidden', false);
  const computer=useComputer();
  const current = sequenceType && recordId ? { type: sequenceType, id: recordId } : routeRecord();
  const neighbors = current ? sequenceNeighbors(current.type, current.id) : { prevId: null, nextId: null };
  const goTo = (id) => {
    if (current && id) navigate(`/${current.type}/${encodeURIComponent(id)}`);
  };

  useEffect(() => {
    const onKey = (e) => {
      const tag = String(e.target?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
      if (e.target?.closest?.('[role="dialog"], [aria-modal="true"]')) return;
      if (e.altKey && e.key === 'ArrowUp' && neighbors.prevId) {
        e.preventDefault();
        goTo(neighbors.prevId);
      } else if (e.altKey && e.key === 'ArrowDown' && neighbors.nextId) {
        e.preventDefault();
        goTo(neighbors.nextId);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === ']') {
        e.preventDefault();
        setRailHidden((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [neighbors.prevId, neighbors.nextId, current?.type]);

  const mobileDeal = !computer && current?.type === 'deal';
  const heading = <Heading as="h1" size="page" className="max-lg:sr-only">{name}</Heading>;
  const first = !tabs || active === tabs[0].id;
  const header = (
    <header className={cx('space-y-2.5', railHidden ? 'lg:px-5 lg:pt-4 lg:pb-2' : 'lg:col-start-1 lg:row-start-1 lg:p-5 lg:pb-4')}>
      <div className="flex items-center gap-3">
        {photo ? <img src={photo} alt="" className="hidden h-10 w-10 shrink-0 rounded-lg object-cover lg:block" />
          : avatar ? <Avatar name={name} company={avatar === 'company'} size="lg" className="max-lg:!hidden" />
          : <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 lg:flex"><Glyph name={icon} className="!h-5 !w-5" /></span>}
        <div className="min-w-0 flex-1">
          {!mobileDeal && heading}
          {subtitle && <div className="break-words text-xs text-muted">{subtitle}</div>}
        </div>
        {(neighbors.prevId || neighbors.nextId) && (
          <div className="no-print hidden shrink-0 items-center gap-0.5 lg:flex">
            <IconButton icon="up" label="Previous record" disabled={!neighbors.prevId} onClick={() => goTo(neighbors.prevId)} />
            <IconButton icon="down" label="Next record" disabled={!neighbors.nextId} onClick={() => goTo(neighbors.nextId)} />
          </div>
        )}
      </div>
      {tags && <div className="flex flex-wrap items-center gap-1.5 empty:hidden">{tags}</div>}
      {note}
    </header>
  );
  return (
    <div className={cx('record-page lg:-mx-5 lg:-my-4 lg:grid lg:min-h-[calc(100dvh-49px)]',
      railHidden ? 'lg:grid-cols-[minmax(0,1fr)]' : 'lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] xl:grid-cols-[320px_minmax(0,1fr)]')}>
      {mobileDeal && heading}
      {mobileDeal ? <details className="rounded-xl border border-line bg-surface p-3">
        <summary className="cursor-pointer font-medium">Details</summary>
        {header}{steps}{details}
      </details> : header}
      {actions && <TopActions className="no-print mt-2.5 flex flex-wrap items-center gap-1.5">{actions}</TopActions>}
      {!mobileDeal && !railHidden && steps && <div className="record-rail no-print mt-2 lg:col-start-1 lg:row-start-2 lg:mt-0 lg:px-5">{steps}</div>}
      <div className={cx('min-w-0', !railHidden && 'lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:border-l lg:border-line')}>
        <div className={cx('mt-3 flex items-center justify-between gap-2 lg:mt-0 lg:px-5 lg:pt-1.5', !tabs && 'max-lg:hidden border-b border-line lg:pb-2')}>
          <div className="min-w-0 flex-1">{tabs && <Tabs tabs={tabs} active={active} onChange={onTab} />}</div>
          <TextButton tone="muted" onClick={() => setRailHidden((v) => !v)} className="no-print hidden shrink-0 lg:inline-flex">
            {railHidden ? 'Show details' : 'Hide details'}
          </TextButton>
        </div>
        <div className="space-y-3 pt-3 sm:space-y-4 sm:pt-4 lg:p-5 lg:pb-16">{children}</div>
      </div>
      {!mobileDeal && !railHidden && (
        <aside aria-label="Details" className={cx('record-rail no-print mt-5 lg:col-start-1 lg:row-start-3 lg:mt-0 lg:px-5 lg:pb-16', !first && 'max-lg:hidden')}>
          {details}
        </aside>
      )}
    </div>
  );
}

/** The record's facts, the first few showing. Give it `Row`s. */
export function Details({ title = 'Details', action, rows, show = 7 }) {
  const [all, setAll] = useState(false);
  const known = rows.filter(Boolean);
  return (
    <section aria-label={title} className="panel p-3 sm:p-4">
      <div className="mb-1.5 flex min-h-[28px] items-center justify-between gap-2"><Heading as="h2">{title}</Heading>{action}</div>
      <div className="[&>*]:min-h-[34px] [&>*]:border-t-0 [&>*]:py-1.5">{all ? known : known.slice(0, show)}</div>
      {known.length > show && <TextButton aria-expanded={all} onClick={() => setAll((v) => !v)} className="mt-1.5">{all ? 'Show fewer' : `Show all ${known.length}`}</TextButton>}
    </section>
  );
}

/** A Details rail row whose value can be edited inline. */
export function InlineRow({ label, value, display, field, type = 'text', options = [], canEdit = false, onSave, emptyAsString = false }) {
  return (
    <Row
      label={label}
      value={
        <InlineCell
          value={value}
          display={display}
          field={field}
          type={type}
          options={options}
          label={label}
          canEdit={canEdit}
          onSave={onSave}
          emptyAsString={emptyAsString}
        />
      }
    />
  );
}
