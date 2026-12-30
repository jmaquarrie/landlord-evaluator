// Reports (#/reports): one list of every report. Your own, the ones the app comes with, and templates to
// start from. Any of them can go on Today or on a dashboard from its ⋯ menu.
import { useMemo, useState } from 'react';
import { Button, EmptyState, Heading, Tag, cx } from '../../components/ui.jsx';
import { READY_MADE, byGroup } from '../../lib/reportLibrary.js';
import { navigate } from '../../router.js';
import { api, useLoad } from '../api.js';
import { confirmDialog } from '../ConfirmDialog.jsx';
import { ActionsMenu, ErrorNotice, Loading, PageHeader } from '../components.jsx';
import ListBar, { ListFrame } from './ListBar.jsx';
import { useSession } from '../session.jsx';
import { useTodayCards } from '../useTodayCards.js';
import { ChartIcon, chartMeta } from './chartKinds.jsx';
import { AddToDashboardModal } from './CustomDashboardModals.jsx';

const READY_ICON = 'M4 19h16M7 16v-5M12 16V6M17 16v-8';
const SHOW = [{ value: 'all', label: 'All' }, { value: 'mine', label: 'Yours' }, { value: 'ready', label: 'Ready made' }, { value: 'templates', label: 'Templates' }];

/** One report: its picture, name and kind, where it shows, and its menu. The whole line opens it. */
function Row({ name, about, kind, icon, href, onClick, on = [], menu }) {
  const Name = href ? 'a' : 'button';
  return (
    <li className="group/row relative flex min-h-[48px] items-center gap-3 px-3 py-2 hover:bg-paper/60 sm:px-4">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-paper text-ink/70"><ChartIcon path={icon} className="h-4 w-4" /></span>
      <span className="min-w-0 flex-1">
        <Name {...(href ? { href } : { type: 'button', onClick })} className="block max-w-full truncate text-left text-sm font-medium leading-snug text-ink before:absolute before:inset-0">{name}</Name>
        {about && <span className={cx('truncate text-xs leading-snug text-muted', on.length ? 'hidden sm:block' : 'block')}>{about}</span>}
        {on.length > 0 && <span className="block truncate text-xs leading-snug text-muted sm:hidden">On {on.map((d) => d.name).join(', ')}</span>}
      </span>
      {on.length > 0 && (
        <span className="hidden max-w-[45%] shrink-0 flex-wrap justify-end gap-1 sm:flex">
          {on.map((d) => <a key={d.href} href={d.href} className="chip relative z-10 bg-sky-50 text-sky-800 hover:bg-sky-100">{d.name}</a>)}
        </span>
      )}
      {kind && <span className="hidden shrink-0 sm:block"><Tag tone="neutral">{kind}</Tag></span>}
      {menu?.length > 0 && <span className="relative z-10 -mr-1.5 shrink-0"><ActionsMenu icon="more" label={`Actions for ${name}`} items={menu} /></span>}
    </li>
  );
}

function Group({ title, children }) {
  return (
    <section className="min-w-0 break-inside-avoid space-y-2">
      <Heading as="h2" size="label">{title}</Heading>
      <ul className="panel divide-y divide-line overflow-hidden">{children}</ul>
    </section>
  );
}

export default function ReportLibrary({ schema, dashboards, reloadDashboards, onUseTemplate, onStartBlank }) {
  const session = useSession();
  const today = useTodayCards();
  const load = useLoad(() => api.get('/api/report-builder/reports'), 'rb-reports');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState('all');
  const [kind, setKind] = useState(''); // the kind of record
  const [dash, setDash] = useState('');
  const [assign, setAssign] = useState(null); // the report whose dashboards are being picked
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);

  const objById = useMemo(() => Object.fromEntries(schema.objects.map((o) => [o.id, o])), [schema.objects]);
  const q = search.trim().toLowerCase();
  const said = (...words) => !q || words.filter(Boolean).join(' ').toLowerCase().includes(q);
  const onDash = (list) => !dash || (dash === '__none__' ? !list.length : dash === '__today__' ? false : list.some((d) => d.id === dash));
  const placed = (id, list) => (dash === '__today__' ? today.reports.includes(id) : onDash(list));

  const showing = (what) => show === 'all' || show === what;
  const mine = !showing('mine') ? [] : (load.data || []).filter((r) => (!kind || r.object_type === kind) && placed(`custom:${r.id}`, r.dashboards || [])
    && said(r.name, r.description, objById[r.object_type]?.label));
  const ready = !showing('ready') || kind || !session.can('finance') ? [] : READY_MADE
    .map((r) => ({ ...r, ready_made: true, dashboards: dashboards.filter((d) => d.report_ids?.includes(r.id)).map(({ id, name }) => ({ id, name })) }))
    .filter((r) => placed(r.id, r.dashboards) && said(r.name, r.group));
  const templates = !showing('templates') || dash ? [] : (schema.templates || []).filter((t) => (!kind || t.object_type === kind) && said(t.name, t.description, objById[t.object_type]?.label));

  const act = (id, work) => async () => {
    setBusyId(id);
    setError(null);
    try { await work(); } catch (e) { setError(e); } finally { setBusyId(null); }
  };
  const duplicate = (r) => act(r.id, async () => {
    const copy = await api.post(`/api/report-builder/reports/${encodeURIComponent(r.id)}/duplicate`, {});
    load.reload();
    navigate(`/reports/${copy.id}`);
  });
  const remove = (r) => act(r.id, async () => {
    const ok = await confirmDialog({
      title: `Delete "${r.name}"?`,
      message: 'This permanently deletes the saved report and removes it from any custom dashboards.',
      confirmLabel: 'Delete report',
      tone: 'danger',
    });
    if (!ok) return;
    await api.del(`/api/report-builder/reports/${encodeURIComponent(r.id)}`);
    load.reload();
    reloadDashboards?.();
  });

  const onToday = (id) => (today.reports.includes(id)
    ? { label: 'Remove from Today', onClick: () => today.dropReport(id) }
    : { label: 'Show on Today', onClick: () => today.addReport(id) });
  const shownOn = (id, list) => [...(today.reports.includes(id) ? [{ name: 'Today', href: '#/' }] : []), ...list.map((d) => ({ name: d.name, href: `#/dashboards/${encodeURIComponent(d.id)}` }))];
  const menuFor = (r, id, more = []) => [
    ...(session.can('finance') ? [onToday(id)] : []),
    ...(session.isOwner ? [{ label: 'Dashboards', onClick: () => setAssign(r) }, ...more] : []),
  ];
  const count = [kind, dash].filter(Boolean).length;
  const total = mine.length + ready.length + templates.length;
  const activeShow = SHOW.find((s) => s.value === show) || SHOW[0];
  const nothing = !load.loading && !total;

  return (
    <div className="space-y-4">
      <PageHeader title="Report Marketplace" info="Yours, the ones the app comes with, and templates to start from. Put any of them on Today or a dashboard from its menu."
        main={session.isOwner && { label: 'New report', onClick: onStartBlank }} />
      <ErrorNotice error={error || load.error || today.error} />

      <ListFrame>
        <ListBar
          first={false}
          view={{
            title: 'Show',
            label: activeShow.label,
            icon: 'list',
            items: SHOW.map((s) => ({ label: s.label, selected: s.value === show, onClick: () => setShow(s.value) })),
          }}
          filters={[
            {
              key: 'kind',
              label: 'Kind of record',
              value: kind,
              off: '',
              options: [{ value: '', label: 'Any' }, ...schema.objects.map((o) => ({ value: o.id, label: o.label, group: o.group }))],
              onChange: setKind,
            },
            {
              key: 'dash',
              label: 'Shown on',
              value: dash,
              off: '',
              options: [
                { value: '', label: 'Anywhere' },
                { value: '__none__', label: 'Not on a dashboard' },
                { value: '__today__', label: 'Today' },
                ...dashboards.map((d) => ({ value: d.id, label: d.name, group: 'Dashboards' })),
              ],
              onChange: setDash,
            },
          ]}
          search={{ label: 'Search reports', placeholder: 'Search reports', value: search, onChange: setSearch }}
          onClear={count || q ? () => { setSearch(''); setKind(''); setDash(''); } : undefined}
          facts={`${total} ${total === 1 ? 'report' : 'reports'}`}
        />
        <div className="space-y-4 p-3 sm:p-5">
          {load.loading && !load.data && <Loading />}
          {mine.length > 0 && (
            <Group title="Yours">
              {mine.map((r) => (
                <Row key={r.id} name={r.name} about={r.description} kind={objById[r.object_type]?.label || r.object_type} icon={chartMeta(r.config?.chartType).icon}
                  href={`#/reports/${encodeURIComponent(r.id)}`} on={shownOn(`custom:${r.id}`, r.dashboards || [])}
                  menu={busyId === r.id ? [] : menuFor(r, `custom:${r.id}`, [{ label: 'Duplicate', onClick: duplicate(r) }, { label: 'Delete', danger: true, onClick: remove(r) }])} />
              ))}
            </Group>
          )}
          {showing('mine') && load.data && !load.data.length && !q && !count && (
            <div className="panel flex flex-wrap items-center justify-between gap-3 p-3 sm:p-4">
              <p className="text-sm text-muted">No reports of your own yet.</p>
              {session.isOwner && <Button onClick={onStartBlank}>Make one</Button>}
            </div>
          )}
          {ready.length > 0 && (
            <div className="columns-1 gap-4 space-y-4 xl:columns-2">
              {byGroup(ready).map(([group, rows]) => (
                <Group key={group} title={group}>
                  {rows.map((r) => <Row key={r.id} name={r.name} icon={READY_ICON} href={r.href} on={shownOn(r.id, r.dashboards)} menu={menuFor(r, r.id)} />)}
                </Group>
              ))}
            </div>
          )}
          {templates.length > 0 && (
            <Group title="Start from a template">
              {templates.map((t) => <Row key={t.id} name={t.name} about={t.description} kind={objById[t.object_type]?.label || t.object_type} icon={chartMeta(t.config?.chartType).icon} onClick={() => onUseTemplate(t)} />)}
            </Group>
          )}
          {nothing && (q || count > 0) && <EmptyState title="No matching reports" body="Try different words or clear the filters." />}
        </div>
      </ListFrame>

      <AddToDashboardModal open={Boolean(assign)} report={assign} dashboards={dashboards} isSaved onClose={() => setAssign(null)}
        onDashboardsReload={reloadDashboards} onSaved={() => { load.reload(); reloadDashboards?.(); }} />
    </div>
  );
}
