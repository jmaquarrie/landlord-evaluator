import { useEffect, useState } from 'react';
import { Button, Card, EmptyState, Modal, Notice, Select, Tag, cx } from '../components/ui.jsx';
import { gbp } from '../lib/format.js';
import { filterName, marketAge, summariseRules } from '../lib/research.js';
import { api, useLoad } from '../os/api.js';
import { ErrorNotice, Loading, RequireServer } from '../os/components.jsx';
import { useResearch, whenResearch } from '../os/research.js';
import { useSession } from '../os/session.jsx';
import { hashQuery, navigate } from '../router.js';
import { useStore } from '../state/store.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';

const tabs = [
  ['new', 'New'],
  ['shortlisted', 'Shortlisted'],
  ['dismissed', 'Dismissed'],
  ['converted', 'Converted'],
];
const link = 'font-medium text-teal underline';
const miles = (m) =>
  m == null ? 'Unknown distance' : m === 0 ? 'Same postcode' : (m < 0.1 ? '<0.1' : m.toFixed(1)) + ' mi';
const postcodePrefix = (pc) => String(pc || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

function CandidatePhoto({ candidateId, photo, className, onClick }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let live = true;
    let objectUrl = null;
    const cfg = getServerConfig();
    fetch(`${apiBase(cfg.url)}/api/research/inbox/${candidateId}/photo/${encodeURIComponent(photo.filename)}`, {
      headers: cfg.token ? { authorization: `Bearer ${cfg.token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (blob && live) {
          objectUrl = URL.createObjectURL(blob);
          setUrl(objectUrl);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [candidateId, photo.filename]);

  if (!url) {
    return <div className={cx('animate-pulse rounded-md bg-paper ring-1 ring-line', className)} aria-hidden="true" />;
  }
  if (onClick) {
    return (
      <button type="button" onClick={() => onClick(url)} className="shrink-0 overflow-hidden rounded-md ring-1 ring-line transition hover:ring-teal">
        <img src={url} alt="" className={cx('object-cover', className)} />
      </button>
    );
  }
  return <img src={url} alt="" className={cx('rounded-md object-contain', className)} />;
}

function Candidate({ item, search, reload, onBlacklisted }) {
  const { buyBox, syncNow } = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [created, setCreated] = useState(null);
  const [galleryIndex, setGalleryIndex] = useState(null);
  const l = item.listing;
  const photos = Array.isArray(item.photos) ? item.photos : [];
  const matches = Object.values(item.matches).sort((a, b) => b.at.localeCompare(a.at));
  const m = item.matches[search] || matches[0];
  const move = async (status) => {
    setBusy(true);
    setError(null);
    try {
      if (status === 'converted') await syncNow(false);
      const result = await api.patch('/api/research/inbox/' + item.id, { updated_at: item.updated_at, status });
      window.dispatchEvent(new Event('nectar:inbox'));
      if (result.deal_id) {
        setCreated(result.deal_id);
        await syncNow();
        navigate('/deal/' + result.deal_id);
      } else await reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const blacklist = async () => {
    const prefix = postcodePrefix(l.postcode);
    if (prefix.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post('/api/research/blacklist', { postcode: l.postcode, prefix, candidateId: item.id });
      window.dispatchEvent(new Event('nectar:inbox'));
      onBlacklisted?.(res);
      await reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const age = marketAge(l.listedOn, new Date().toISOString().slice(0, 10)) ?? l.daysOnMarket;
  const converted = created || item.deal_id;
  const reduction = item.price_history.at(-1);
  const prefix = postcodePrefix(l.postcode);
  return (
    <Card className="min-w-0 break-words">
      {photos.length > 0 && (
        <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
          {photos.map((p, idx) => (
            <CandidatePhoto
              key={p.filename}
              candidateId={item.id}
              photo={p}
              className="h-20 w-28"
              onClick={() => setGalleryIndex(idx)}
            />
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted">
            {l.website} · Found {whenResearch(item.first_seen_at)}
          </div>
          <h3 className="mt-1 font-display text-lg font-semibold">{l.address}</h3>
          <p className="text-sm text-muted">
            {[
              l.postcode,
              l.propertyType,
              l.beds == null ? 'Beds unknown' : l.beds + ' bed',
              l.baths == null ? 'Baths unknown' : l.baths + ' bath',
              'EPC ' + (l.epc || 'unknown'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        <div className="sm:text-right">
          <strong className="font-display text-xl tabular-nums">
            {l.askingPrice ? gbp(l.askingPrice) : 'Price unknown'}
          </strong>
          {reduction && <div className="text-xs text-muted">Previously {gbp(reduction.was)}</div>}
          {l.askingPrice > 0 && buyBox.maxPrice > 0 && (
            <div className="text-xs text-muted">
              {l.askingPrice > buyBox.maxPrice
                ? gbp(l.askingPrice - buyBox.maxPrice) + ' above buy box'
                : 'Within buy box price'}
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Tag tone="accent">
          {miles(m.distance)} · {m.postcode}
        </Tag>
        <Tag>
          {age == null ? 'Time on market unknown' : age === 0 ? 'Listed today' : age + ' days on market'}
          {!l.listedOn && age != null ? ' at last check' : ''}
        </Tag>
        {matches.length > 1 && <Tag>{matches.length} searches</Tag>}
        {m.ignored.map((k) => (
          <Tag key={k} tone="warning">
            {filterName(k)} missing
          </Tag>
        ))}
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium text-teal">Why this matched · {m.name}</summary>
        <div className="mt-2 space-y-2 rounded-lg bg-paper p-3">
          {matches.map((x) => (
            <div key={x.searchId} className="text-xs">
              <strong>{x.name}</strong> · {x.radius} mi from {x.postcode} · {whenResearch(x.at)}
              <p>
                {miles(x.distance)}{' '}
                {x.distanceSource === 'website'
                  ? 'as reported by the site'
                  : x.distanceSource === 'postcode'
                    ? 'between postcode centres'
                    : 'allowed by this search'}
              </p>
              {x.rules && <p className="my-1 text-muted">{summariseRules(x.rules).slice(1).join(' · ')}</p>}
              {x.distanceText && <p>“{x.distanceText}”</p>}
              {x.ignored.length > 0 && (
                <p>Included without {x.ignored.map((k) => filterName(k).toLowerCase()).join(', ')}.</p>
              )}
              <a className={link} href={x.url} target="_blank" rel="noreferrer">
                Check listing ↗
              </a>
            </div>
          ))}
          <p className="text-xs text-muted">Reported excerpt · check against the original listing</p>
          <blockquote className="border-l-2 border-teal pl-3">“{l.quote}”</blockquote>
          {l.agent && <p>{l.agent}</p>}
          {item.price_history.map((p, i) => (
            <p key={i} className="text-xs">
              {p.on} · {gbp(p.was)} → {gbp(p.price)}
            </p>
          ))}
        </div>
      </details>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
        {converted ? (
          <a className={link} href={'#/deal/' + converted}>
            Open deal →
          </a>
        ) : item.status === 'converted' ? (
          <span className="text-muted">Deal no longer available</span>
        ) : item.status === 'dismissed' ? (
          <Button disabled={busy} onClick={() => move('new')}>
            Restore to inbox
          </Button>
        ) : (
          <>
            <Button variant="primary" disabled={busy} onClick={() => move('converted')}>
              Convert to deal
            </Button>
            <Button disabled={busy} onClick={() => move(item.status === 'new' ? 'shortlisted' : 'new')}>
              {item.status === 'new' ? 'Shortlist' : 'Move to new'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => move('dismissed')}>
              Dismiss
            </Button>
            {prefix.length >= 2 && (
              <Button variant="ghost" disabled={busy} onClick={blacklist} title={`Blacklist postcode prefix ${prefix}`}>
                Blacklist postcode ({prefix})
              </Button>
            )}
          </>
        )}
        <a href={l.url} target="_blank" rel="noreferrer" className={cx(link, 'sm:ml-auto')}>
          View listing ↗
        </a>
      </div>
      <ErrorNotice error={error} onRetry={reload} />
      {galleryIndex !== null && photos[galleryIndex] && (
        <Modal
          open
          wide
          title={`${l.address} · Photo ${galleryIndex + 1} of ${photos.length}`}
          onClose={() => setGalleryIndex(null)}
          footer={
            photos.length > 1 && (
              <>
                <Button onClick={() => setGalleryIndex((galleryIndex - 1 + photos.length) % photos.length)}>Previous</Button>
                <Button onClick={() => setGalleryIndex((galleryIndex + 1) % photos.length)}>Next</Button>
              </>
            )
          }
        >
          <div className="flex justify-center bg-paper p-2 rounded-lg">
            <CandidatePhoto candidateId={item.id} photo={photos[galleryIndex]} className="max-h-[70vh] w-full" />
          </div>
        </Modal>
      )}
    </Card>
  );
}

function Inbox({ item }) {
  const searches = useResearch();
  const query = hashQuery();
  const search = query.search || '';
  const status = tabs.some(([k]) => k === query.status) ? query.status : 'new';
  const offset = /^\d{1,7}$/.test(query.offset) ? Number(query.offset) : 0;
  const go = (changes) => navigate('/deal-inbox?' + new URLSearchParams({ search, status, offset: 0, ...changes }));
  const jobs = searches.data?.jobs || [];
  const stamp = jobs.map((j) => j.id + ':' + j.runs[0]?.finished_at).join(',');
  const items = useLoad(
    () => api.get('/api/research/inbox', { search, status, offset, item }),
    JSON.stringify([search, status, offset, stamp, item]),
  );
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [undoBanner, setUndoBanner] = useState(null);
  const [blacklistNote, setBlacklistNote] = useState('');

  const counts = items.data?.counts || {};
  const total = counts[status] || 0;
  const reload = () => Promise.all([items.reload(), searches.reload()]);
  const running = jobs.filter((j) => j.running_id);
  const blacklisted = searches.data?.defaults?.blacklistedPostcodes || [];

  const activeUndo = undoBanner || items.data?.recentDismissBatch;
  const showUndo =
    activeUndo &&
    activeUndo.count > 0 &&
    activeUndo.batchId &&
    (!activeUndo.expiresAt || Date.parse(activeUndo.expiresAt) > Date.now());

  const dismissAll = async () => {
    setBusyAction(true);
    setActionError(null);
    try {
      const res = await api.post('/api/research/inbox/dismiss-all', { search: search || null });
      window.dispatchEvent(new Event('nectar:inbox'));
      if (res.dismissedCount > 0) {
        setUndoBanner({ batchId: res.batchId, count: res.dismissedCount, expiresAt: res.expiresAt });
      }
      await reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyAction(false);
    }
  };

  const undoDismiss = async () => {
    if (!activeUndo?.batchId) return;
    setBusyAction(true);
    setActionError(null);
    try {
      await api.post('/api/research/inbox/undo-dismiss', { batchId: activeUndo.batchId });
      setUndoBanner(null);
      window.dispatchEvent(new Event('nectar:inbox'));
      await reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyAction(false);
    }
  };

  const removeBlacklist = async (prefix) => {
    setBusyAction(true);
    setActionError(null);
    try {
      await api.del('/api/research/blacklist/' + encodeURIComponent(prefix));
      setBlacklistNote(`Removed ${prefix} from postcode blacklist.`);
      await searches.reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card
        title="Deal inbox"
        subtitle="Review Hermes findings before adding a Lead. Check the listing for changes and missing details."
        actions={
          <>
            {!item && status === 'new' && (counts.new || 0) > 0 && (
              <Button size="sm" variant="danger" disabled={busyAction || items.loading} onClick={dismissAll}>
                Dismiss all
              </Button>
            )}
            <Button size="sm" disabled={items.loading} onClick={reload}>
              Refresh
            </Button>
            <a className={cx(link, 'text-sm')} href="#/settings/research">
              Manage searches →
            </a>
          </>
        }
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Review status">
            {tabs.map(([key, name]) => (
              <button
                type="button"
                key={key}
                aria-pressed={key === (item ? items.data?.items[0]?.status : status)}
                onClick={() => go({ status: key })}
                className={cx(
                  'rounded-md px-2.5 py-1.5 text-sm font-medium transition',
                  (item ? items.data?.items[0]?.status : status) === key
                    ? 'bg-ink text-white'
                    : 'text-muted hover:bg-paper',
                )}
              >
                {name} <span className="ml-1 text-xs tabular-nums">{counts[key] || 0}</span>
              </button>
            ))}
          </div>
          <Select
            label="Postcode search"
            className="w-full min-w-0 sm:w-72"
            value={search}
            options={[
              { value: '', label: 'All searches' },
              ...jobs.map((j) => ({
                value: j.id,
                label: j.config.name + ' · ' + j.config.postcode + (j.archived ? ' (archived)' : ''),
              })),
            ]}
            onChange={(search) => go({ search })}
          />
        </div>
        {blacklisted.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3 text-xs">
            <span className="font-medium text-muted">Blacklisted postcodes:</span>
            {blacklisted.map((prefix) => (
              <span key={prefix} className="inline-flex items-center gap-1 rounded-md border border-line bg-paper px-2 py-0.5 font-medium text-ink">
                {prefix}
                <button
                  type="button"
                  disabled={busyAction}
                  aria-label={`Remove blacklisted postcode ${prefix}`}
                  onClick={() => removeBlacklist(prefix)}
                  className="ml-0.5 text-muted hover:text-rose-700"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {item && (
          <p className="mt-2 text-sm">
            Viewing one listing.{' '}
            <a className={link} href="#/deal-inbox">
              Return to all new listings
            </a>
          </p>
        )}
        {!!running.length && (
          <p role="status" className="mt-2 text-xs text-muted">
            Searching · {running.map((j) => j.config.name).join(', ')}
          </p>
        )}
      </Card>
      {showUndo && (
        <Notice tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Dismissed {activeUndo.count} {activeUndo.count === 1 ? 'deal' : 'deals'} · Undo available for 30 minutes
            </span>
            <Button size="sm" disabled={busyAction} onClick={undoDismiss}>
              Undo
            </Button>
          </div>
        </Notice>
      )}
      {blacklistNote && <Notice tone="neutral">{blacklistNote}</Notice>}
      <ErrorNotice error={actionError || items.error || searches.error} onRetry={reload} />
      {!items.data && items.loading ? (
        <Loading />
      ) : items.data?.items.length > 0 ? (
        <div className="grid items-start gap-3 xl:grid-cols-2">
          {items.data.items.map((item) => (
            <Candidate
              key={item.id}
              item={item}
              search={search}
              reload={reload}
              onBlacklisted={(res) =>
                setBlacklistNote(`Blacklisted ${res.prefix}${res.dismissedCount ? ` and dismissed ${res.dismissedCount} matching deal(s)` : ''}.`)
              }
            />
          ))}
        </div>
      ) : (
        !items.error &&
        !searches.error && (
          <Card>
            <EmptyState
              title={!jobs.length ? 'Find properties by postcode' : 'No listings here yet'}
              body={
                !jobs.length
                  ? 'Choose websites, property criteria and a Hermes agent to start your first search.'
                  : 'Change the search or review the latest site reports in Deal research.'
              }
              action={
                <Button onClick={() => navigate('/settings/research')}>
                  {!jobs.length ? 'Set up deal research' : 'View searches'}
                </Button>
              }
            />
          </Card>
        )
      )}
      {!item && (offset > 0 || total > 40) && (
        <div className="flex items-center justify-between text-sm">
          <Button disabled={!offset} onClick={() => go({ offset: Math.max(0, offset - 40) })}>
            Previous
          </Button>
          {offset + 1}–{Math.min(offset + 40, total)} of {total}
          <Button disabled={offset + 40 >= total} onClick={() => go({ offset: offset + 40 })}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

export default function DealInbox({ item }) {
  const session = useSession();
  return (
    <RequireServer title="Deal inbox">
      {session.isOwner ? <Inbox item={item} /> : <Notice>Only the owner can review new listings.</Notice>}
    </RequireServer>
  );
}
