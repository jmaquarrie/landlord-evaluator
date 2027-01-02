import { Suspense, lazy, useEffect, useState } from 'react';
import { ukToday } from '../lib/ukDate.js';
import { safeUrl } from '../lib/safeUrl.js';
import { SearchWorkspace } from "../os/pages/ResearchSettings.jsx";
import { Button, Tabs, Card, Chip, DataTable, EmptyState, Modal, Notice, Tag, cx, IconButton, TextButton, Heading } from '../components/ui.jsx';
import { gbp } from '../lib/format.js';
import { buyBoxScoreOf } from '../lib/candidateScore.js';
import { filterName, listingAge, listingAgeLabel, summariseRules } from '../lib/research.js';
import { api, useLoad } from '../os/api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../os/components.jsx';
import ListBar, { ListFrame } from '../os/components/ListBar.jsx';
import { useResearch, whenResearch } from '../os/research.js';
import { OwnerOnly, useSession } from '../os/session.jsx';
import { hashQuery, navigate } from '../router.js';
import { isAuction } from '../lib/signals.js';
import AuctionTag from '../components/AuctionTag.jsx';
import { useStore } from '../state/store.jsx';
import { apiBase, getServerConfig } from '../state/sync.js';

const DealInboxMap = lazy(() => import('./DealInboxMap.jsx'));

const tabs = [
  ['new', 'New'],
  ['shortlisted', 'Shortlisted'],
  ['dismissed', 'Dismissed'],
  ['converted', 'Converted'],
];
const link = 'font-medium text-ink underline decoration-edge underline-offset-2';
const miles = (m) =>
  m == null ? 'Unknown distance' : m === 0 ? 'Same postcode' : (m < 0.1 ? '<0.1' : m.toFixed(1)) + ' mi';
const postcodePrefix = (pc) => String(pc || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

const SCORE_RING_C = 2 * Math.PI * 15;
function BuyBoxScoreRing({ score, reason, source }) {
  const tone = score >= 75 ? 'text-emerald-600' : score >= 45 ? 'text-amber-500' : 'text-rose-600';
  return (
    <span
      role="img"
      aria-label={`${source || 'Buy box'} score ${score} out of 100`}
      title={reason ? `${source || 'Buy box'} score ${score}/100 · ${reason}` : `${source || 'Buy box'} score ${score}/100`}
      className="relative inline-flex h-11 w-11 shrink-0 items-center justify-center"
    >
      <svg viewBox="0 0 36 36" className={cx('absolute inset-0 -rotate-90', tone)} fill="none" strokeWidth="3.5" aria-hidden="true">
        <circle cx="18" cy="18" r="15" stroke="currentColor" opacity="0.2" />
        <circle cx="18" cy="18" r="15" stroke="currentColor" strokeLinecap="round" strokeDasharray={`${(SCORE_RING_C * score) / 100} ${SCORE_RING_C}`} />
      </svg>
      <span className="text-xs font-semibold tabular-nums text-ink">{score}</span>
    </span>
  );
}

/** How old the listing is, wherever one shows (F-581). */
const ageOf = (item) => listingAgeLabel(listingAge(item.listing || {}, { first: item.first_seen_at, last: item.last_seen_at }, ukToday()));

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
    return <div className={cx('animate-pulse rounded-md border border-line bg-paper', className)} aria-hidden="true" />;
  }
  if (onClick) {
    return (
      <button type="button" onClick={() => onClick(url)} className="shrink-0 overflow-hidden rounded-md border border-line transition hover:border-brand">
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
  const converted = created || item.deal_id;
  const reduction = item.price_history.at(-1);
  const prefix = postcodePrefix(l.postcode);
  const matchScore = buyBoxScoreOf(item, buyBox);
  const overBox = l.askingPrice - buyBox.maxPrice;
  const priceNote = matchScore?.reason || (l.askingPrice > 0 && buyBox.maxPrice > 0 ? (overBox > 0 ? `${gbp(overBox)} above buy box` : 'Within buy box price') : null);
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
      {/* On a phone the price sits under the score, so the address gets the rest of the width (F-555). */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-xs text-muted">
            {l.website} · <span className="font-medium text-ink">{ageOf(item)}</span> · Found {whenResearch(item.first_seen_at)}
          </div>
          <Heading size="title" className="mt-1">{l.address}</Heading>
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
        <div className="flex max-w-[45%] shrink-0 flex-col items-end gap-1 text-right sm:max-w-[50%] sm:flex-row sm:items-start sm:gap-2.5">
          {matchScore && (
            <BuyBoxScoreRing score={matchScore.score} source={matchScore.source} reason={matchScore.reason} />
          )}
          <div>
            <strong className="font-display text-xl tabular-nums">
              {l.askingPrice ? gbp(l.askingPrice) : 'Price unknown'}
            </strong>
            {reduction && <div className="text-xs text-muted">Previously {gbp(reduction.was)}</div>}
            {priceNote && <div className="hidden text-xs text-muted sm:block">{priceNote}</div>}
          </div>
        </div>
      </div>
      {priceNote && <p className="mt-1.5 text-xs text-muted sm:hidden">{priceNote}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <AuctionTag listing={l} />
        <Tag tone="accent">
          {miles(m.distance)} · {m.postcode}
        </Tag>
        {matches.length > 1 && <Tag>{matches.length} searches</Tag>}
        {m.ignored.map((k) => (
          <Tag key={k} tone="warning">
            {filterName(k)} missing
          </Tag>
        ))}
      </div>
      <details className="mt-3 text-sm">
        <summary>Why this matched · {m.name}</summary>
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
              {safeUrl(x.url) && (
                <a className={link} href={safeUrl(x.url)} target="_blank" rel="noreferrer">
                  Check listing ↗
                </a>
              )}
            </div>
          ))}
          <p className="text-xs text-muted">Reported excerpt · check against the original listing</p>
          <blockquote className="border-l-2 border-brand pl-3">“{l.quote}”</blockquote>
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
            Open deal
          </a>
        ) : item.status === 'converted' ? (
          <span className="text-muted">Deal no longer available</span>
        ) : item.status === 'dismissed' ? (
          <Button disabled={busy} onClick={() => move('new')}>
            Restore to opportunities
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => move('converted')}>
              Add to deals
            </Button>
            <Button disabled={busy} onClick={() => move(item.status === 'new' ? 'shortlisted' : 'new')}>
              {item.status === 'new' ? 'Shortlist' : 'Move to new'}
            </Button>
            <Button disabled={busy} onClick={() => move('dismissed')}>
              Dismiss
            </Button>
            {prefix.length >= 2 && (
              <Button disabled={busy} onClick={blacklist} title={`Blacklist postcode prefix ${prefix}`}>
                Blacklist postcode ({prefix})
              </Button>
            )}
          </>
        )}
        {safeUrl(l.url) && (
          <a href={safeUrl(l.url)} target="_blank" rel="noreferrer" className={cx(link, 'sm:ml-auto')}>
            View listing ↗
          </a>
        )}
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

function Inbox({ item: itemProp }) {
  const searches = useResearch();
  const [creating,setCreating] = useState(false);
  const query = hashQuery();
  const section = ['saved','templates'].includes(query.section) ? query.section : 'opportunities';
  const switchTab = id => navigate('/deal-inbox'+(id==='opportunities'?'':'?section='+id));
  const item = itemProp || query.item || undefined;
  const search = query.search || '';
  const run = query.run || ''; // only what one run of a search found (F-490)
  const status = tabs.some(([k]) => k === query.status) ? query.status : 'new';
  const offset = /^\d{1,7}$/.test(query.offset) ? Number(query.offset) : 0;
  const go = (changes) => navigate('/deal-inbox?' + new URLSearchParams({ search, status, offset: 0, ...(run && { run }), ...changes }));
  const jobs = searches.data?.jobs || [];
  const stamp = jobs.map((j) => j.id + ':' + j.runs[0]?.finished_at).join(',');
  const items = useLoad(
    () => api.get('/api/research/inbox', { search, status, offset, item, run: run || undefined }),
    JSON.stringify([run, search, status, offset, stamp, item]),
  );
  const [busyAction, setBusyAction] = useState(false);
  const [actionError, setActionError] = useState(null);
  const [undoBanner, setUndoBanner] = useState(null);
  const [blacklistNote, setBlacklistNote] = useState('');
  const [view, setView] = useState(() => {
    try {
      const saved = localStorage.getItem('nectaros:deal-inbox-view');
      return saved === 'map' ? 'map' : 'list';
    } catch {
      return 'list';
    }
  });
  const setLayoutView = (next) => {
    setView(next);
    try {
      localStorage.setItem('nectaros:deal-inbox-view', next);
    } catch {
      // Private browsing may limit storage.
    }
  };
  const [excludeAuctions, setExcludeAuctions] = useState(() => {
    try {
      return localStorage.getItem('nectaros:deal-inbox-exclude-auctions') === '1';
    } catch {
      return false;
    }
  });
  const setAuctionFilter = (next) => {
    setExcludeAuctions(next);
    try {
      localStorage.setItem('nectaros:deal-inbox-exclude-auctions', next ? '1' : '0');
    } catch {
      // Private browsing may limit storage.
    }
  };
  const { buyBox } = useStore();
  const visibleCandidates = items.data?.items
    ? [...(excludeAuctions && !item ? items.data.items.filter((c) => !isAuction(c.listing || {})) : items.data.items)]
      .sort((a, b) => (buyBoxScoreOf(b, buyBox) ?? -1) - (buyBoxScoreOf(a, buyBox) ?? -1))
    : [];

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
      const res = await api.post('/api/research/inbox/dismiss-all', { search: search || null, run: run || null });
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

  const sharedQuery = hashQuery();
  const clipUrl = sharedQuery.clipUrl || '';
  const clipTitle = sharedQuery.clipTitle || '';
  const [sharedDismissed, setSharedDismissed] = useState(false);

  return (
    <div className="space-y-3 sm:space-y-4">
      {clipUrl && !sharedDismissed && (
        <Notice tone="info">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1 break-all text-xs">
              Shared link: <strong>{clipTitle || clipUrl}</strong>
            </span>
            <div className="ml-auto flex shrink-0 flex-nowrap items-center gap-1.5">
              <Button onClick={() => setSharedDismissed(true)}>Close</Button>
              <Button onClick={() => { window.open(clipUrl, '_blank', 'noreferrer'); }}>Open</Button>
              <Button variant="primary" onClick={() => { navigate(`/deals?newUrl=${encodeURIComponent(clipUrl)}`); setSharedDismissed(true); }}>
                Add to deals
              </Button>
            </div>
          </div>
        </Notice>
      )}
      <PageHeader
        title="Opportunities"
        info="Review Hermes findings before adding a Lead. Check the listing for changes and missing details."
        refresh={{ busy: items.loading, onClick: reload }}
        main={{label:'New search',disabled:!searches.data,onClick:()=>setCreating(true)}}
        menu={[section==='opportunities' && !item && status === 'new' && (counts.new || 0) > 0 && { label: 'Dismiss all', danger: true, disabled: busyAction || items.loading, onClick: dismissAll }]}
      />
      <Tabs label="Opportunity tools" active={section} onChange={switchTab} tabs={[
        {id:'opportunities',label:'Opportunities'},{id:'saved',label:'Saved searches'},{id:'templates',label:'Search templates'}
      ]}/>
      {(section !== 'opportunities' || creating) && (
        <SearchWorkspace searches={searches} section={section} creating={creating} close={()=>setCreating(false)} saved={()=>switchTab('saved')}/>
      )}
      {section==='opportunities' && <>
      <ListFrame className="mb-3 sm:mb-4">
        <ListBar
          view={!item ? {
            title: 'Layout',
            label: view === 'map' ? 'Map' : view === 'table' ? 'Table' : 'List',
            icon: view === 'map' ? 'map' : view === 'table' ? 'table' : 'list',
            items: [
              { label: 'List', icon: 'list', selected: view === 'list', onClick: () => setLayoutView('list') },
              { label: 'Table', icon: 'table', selected: view === 'table', onClick: () => setLayoutView('table') },
              { label: 'Map', icon: 'map', selected: view === 'map', onClick: () => setLayoutView('map') },
            ],
          } : undefined}
          filters={[
            {
              key: 'status',
              label: 'Status',
              value: item ? (items.data?.items[0]?.status || status) : status,
              off: 'new',
              options: tabs.map(([key, name]) => ({ value: key, label: `${name} (${counts[key] || 0})` })),
              onChange: (key) => go({ status: key }),
            },
            {
              key: 'search',
              label: 'Search',
              value: search,
              off: '',
              options: [
                { value: '', label: 'All searches' },
                ...jobs.map((j) => ({
                  value: j.id,
                  label: j.config.name + ' · ' + j.config.postcode + (j.archived ? ' (archived)' : ''),
                })),
              ],
              onChange: (next) => go({ search: next }),
            },
            !item && {
              key: 'auctions',
              label: 'Auctions',
              value: excludeAuctions ? 'exclude' : '',
              off: '',
              options: [
                { value: '', label: 'Include auctions' },
                { value: 'exclude', label: 'Exclude auctions' },
              ],
              onChange: (next) => setAuctionFilter(next === 'exclude'),
            },
          ].filter(Boolean)}
          onClear={search || status !== 'new' || excludeAuctions ? () => { setAuctionFilter(false); go({ status: 'new', search: '' }); } : undefined}
          facts={items.data?.found == null ? undefined : `${(excludeAuctions && !item ? visibleCandidates.length : items.data.found).toLocaleString('en-GB')} opportunities`}
        >
          {!item && (
            <div className="flex shrink-0 items-center gap-1 max-lg:hidden" role="group" aria-label="Status">
              {tabs.map(([key, name]) => (
                <Chip key={key} active={status === key} onClick={() => go({ status: key })}>
                  {name} ({counts[key] || 0})
                </Chip>
              ))}
            </div>
          )}
        </ListBar>
        {(blacklisted.length > 0 || (run && !item) || item || running.length > 0) && (
          <div className="space-y-2 border-b border-line bg-paper/40 px-3 py-2 text-xs sm:px-5">
            {blacklisted.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-muted">Blacklisted postcodes:</span>
                {blacklisted.map((prefix) => (
                  <span key={prefix} className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 font-medium text-ink">
                    {prefix}
                    <IconButton icon="close" label={`Remove blacklisted postcode ${prefix}`} tone="danger" disabled={busyAction} onClick={() => removeBlacklist(prefix)} className="ml-0.5" />
                  </span>
                ))}
              </div>
            )}
            {run && !item && (
              <p className="text-sm leading-snug">
                Found by {items.data?.run ? `${items.data.run.name}, ${whenResearch(items.data.run.started_at)}` : 'one search'}.{' '}
                <a className={link} href="#/deal-inbox">
                  Show every search
                </a>
              </p>
            )}
            {item && (
              <p className="text-sm leading-snug">
                Viewing one listing.{' '}
                <a className={link} href="#/deal-inbox">
                  Return to all new listings
                </a>
              </p>
            )}
            {!!running.length && (
              <p role="status" className="text-xs leading-snug text-muted">
                Searching · {running.map((j) => j.config.name).join(', ')}
              </p>
            )}
          </div>
        )}
      </ListFrame>
      {showUndo && (
        <Notice tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Dismissed {activeUndo.count} {activeUndo.count === 1 ? 'deal' : 'deals'} · Undo available for 30 minutes
            </span>
            <Button disabled={busyAction} onClick={undoDismiss}>
              Undo
            </Button>
          </div>
        </Notice>
      )}
      {blacklistNote && <Notice tone="neutral">{blacklistNote}</Notice>}
      <ErrorNotice error={actionError || items.error || searches.error} onRetry={reload} />
      {!items.data && items.loading ? (
        <Loading />
      ) : items.data?.items.length > 0 && visibleCandidates.length === 0 ? (
        <div className="panel p-3 sm:p-4 text-center text-sm text-muted">
          No non-auction listings on this page.{' '}
          <TextButton onClick={() => setAuctionFilter(false)}>Include auctions</TextButton>
        </div>
      ) : visibleCandidates.length > 0 ? (
        !item && view === 'map' ? (
          <Suspense fallback={<Card><Loading /></Card>}>
            <DealInboxMap items={visibleCandidates} search={search} reload={reload} />
          </Suspense>
        ) : !item && view === 'table' ? (
          <Card padded={false}>
            <DataTable>
              <thead>
                <tr>
                  <th>Score</th>
                  <th>Property</th>
                  <th>Postcode</th>
                  <th className="text-right">Price</th>
                  <th className="text-right">Beds</th>
                  <th>Age</th>
                  <th>Listing</th>
                </tr>
              </thead>
              <tbody>
                {visibleCandidates.map((c) => {
                  const l = c.listing || {};
                  const score = buyBoxScoreOf(c, buyBox);
                  const url = safeUrl(l.url);
                  return (
                    <tr key={c.id} className="cursor-pointer hover:bg-paper/60" onClick={() => go({ item: c.id })}>
                      <td>{score != null ? <BuyBoxScoreRing score={score} /> : '—'}</td>
                      <td className="font-medium text-ink">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate">{l.address || l.title || 'Listing'}</span>
                          {isAuction(l) && <AuctionTag />}
                        </div>
                      </td>
                      <td className="text-muted">{l.postcode || '—'}</td>
                      <td className="text-right tabular-nums">{l.price ? gbp(l.price) : '—'}</td>
                      <td className="text-right tabular-nums">{l.beds ?? '—'}</td>
                      <td className="text-muted">{ageOf(c) || '—'}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        {url ? <a className={link} href={url} target="_blank" rel="noreferrer">Open</a> : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </Card>
        ) : (
          <div className="grid items-start gap-3 xl:grid-cols-2">
            {visibleCandidates.map((candidate) => (
              <Candidate
                key={candidate.id}
                item={candidate}
                search={search}
                reload={reload}
                onBlacklisted={(res) =>
                  setBlacklistNote(`Blacklisted ${res.prefix}${res.dismissedCount ? ` and dismissed ${res.dismissedCount} matching deal(s)` : ''}.`)
                }
              />
            ))}
          </div>
        )
      ) : (
        !items.error &&
        !searches.error && (
          <Card>
            <EmptyState
              title={!jobs.length ? 'Find properties by postcode' : 'No listings here yet'}
              body={
                !jobs.length
                  ? 'Choose websites, property criteria and a Hermes agent to start your first search.'
                  : 'Change the search or review the latest site reports in Saved searches.'
              }
              action={
                <OwnerOnly>
                  <Button onClick={() => jobs.length ? switchTab('saved') : setCreating(true)}>
                    {!jobs.length ? 'Create first search' : 'View searches'}
                  </Button>
                </OwnerOnly>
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
      </>}
    </div>
  );
}

export default function DealInbox({ item }) {
  const session = useSession();
  return (
    <RequireServer title="Opportunities">
      {session.isOwner ? <Inbox item={item} /> : <Notice>Only the owner can review new listings.</Notice>}
    </RequireServer>
  );
}
