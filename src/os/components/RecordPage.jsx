// The page of one record (a property, a deal, a contact, a company, a project, an owner): its name, buttons, details and people down the left; its tabs, if it
// needs any, and what matters now on the right. On a phone the name is in the top bar and the details follow the page.
import { useState } from 'react';
import { Avatar, Glyph, Heading, Row, Tabs, TextButton, cx } from '../../components/ui.jsx';
import { useRecordName } from '../components.jsx';
import InlineCell from './InlineCell.jsx';

export default function RecordPage({ name, icon = 'home', avatar, photo, tags, subtitle, actions, note, steps, tabs, active, onTab, details, children }) {
  useRecordName(name, true);
  const first = !tabs || active === tabs[0].id;
  return (
    <div className="record-page lg:-mx-5 lg:-my-4 lg:grid lg:min-h-[calc(100dvh-49px)] lg:grid-cols-[300px_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr] xl:grid-cols-[320px_minmax(0,1fr)]">
      <header className="space-y-2.5 lg:col-start-1 lg:row-start-1 lg:p-5 lg:pb-4">
        <div className="flex items-center gap-3">
          {photo ? <img src={photo} alt="" className="hidden h-10 w-10 shrink-0 rounded-lg object-cover lg:block" />
            : avatar ? <Avatar name={name} company={avatar === 'company'} size="lg" className="max-lg:!hidden" />
            : <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sky-700 lg:flex"><Glyph name={icon} className="!h-5 !w-5" /></span>}
          <div className="min-w-0 flex-1">
            <Heading as="h1" size="page" className="max-lg:sr-only">{name}</Heading>
            {subtitle && <div className="break-words text-xs text-muted">{subtitle}</div>}
          </div>
        </div>
        {tags && <div className="flex flex-wrap items-center gap-1.5 empty:hidden">{tags}</div>}
        {actions && <div className="no-print flex flex-wrap items-center gap-1.5">{actions}</div>}
        {note}
      </header>
      {steps && <div className="record-rail no-print mt-2 lg:col-start-1 lg:row-start-2 lg:mt-0 lg:px-5">{steps}</div>}
      <div className="min-w-0 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:border-l lg:border-line">
        {tabs && <div className="mt-3 lg:mt-0 lg:px-4 lg:pt-1.5"><Tabs tabs={tabs} active={active} onChange={onTab} /></div>}
        <div className="space-y-4 pt-4 lg:p-5 lg:pb-16">{children}</div>
      </div>
      <aside aria-label="Details" className={cx('record-rail no-print mt-5 lg:col-start-1 lg:row-start-3 lg:mt-0 lg:px-5 lg:pb-16', !first && 'max-lg:hidden')}>
        {details}
      </aside>
    </div>
  );
}

/** The record's facts, the first few showing. Give it `Row`s. */
export function Details({ title = 'Details', action, rows, show = 7 }) {
  const [all, setAll] = useState(false);
  const known = rows.filter(Boolean);
  return (
    <section aria-label={title} className="panel p-3 sm:p-4">
      <div className="mb-1 flex min-h-[28px] items-center justify-between gap-2"><Heading as="h2">{title}</Heading>{action}</div>
      <div className="[&>*]:border-t-0 [&>*]:py-1.5">{all ? known : known.slice(0, show)}</div>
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
