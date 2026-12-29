// Deals > Rents: asking rents from to-let alert emails (or typed in), and the estimate the
// digest uses for each postcode sector and bed count. Server: server/src/domain/listings.js.
import { useState } from 'react';
import { safeUrl } from '../../lib/safeUrl.js';
import { Button, Card, EmptyState, Input, Picker, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { ErrorNotice, Loading, PageHeader, RequireServer } from '../components.jsx';
import ListBar, { ListFrame } from '../components/ListBar.jsx';
import ListTable from '../components/ListTable.jsx';
import { RecordModal } from '../records.jsx';
import { money } from '../fields.js';
import { dayMonth } from '../format.js';
import { useNewLink } from '../../router.js';

const FIELDS = [
  { key: 'address', full: true, label: 'Address' },
  { key: 'postcode', label: 'Postcode' },
  { key: 'beds', label: 'Bedrooms', type: 'number' },
  { key: 'rent_monthly', full: true, required: true, need: 'the rent', label: 'Rent a month (£)', type: 'money' },
  { key: 'property_type', more: true, label: 'Type', type: 'select', options: [{ value: '', label: 'Not set' }, ...['terraced', 'semi-detached', 'detached', 'flat', 'bungalow'].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))] },
  { key: 'seen_on', more: true, label: 'Seen on', type: 'date' },
  { key: 'url', more: true, label: 'Link' },
  { key: 'notes', more: true, label: 'Notes', type: 'textarea' },
];

export default function RentsPage() {
  const [editing, setEditing] = useState(null);
  const [start, setStart] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  useNewLink('rent', (query) => {
    setStart(Object.fromEntries(Object.entries(query).filter(([k]) => FIELDS.some((f) => f.key === k))));
    setEditing({});
  });
  return (
    <RequireServer title="Rents">
      <PageHeader
        title="Rents"
        info="Asking rents from to-let emails or added by hand, grouped by postcode sector."
        main={{ label: 'Add a rent', onClick: () => { setStart(null); setEditing({}); } }}
      />
      <Rents editing={editing} setEditing={setEditing} start={start} setStart={setStart} refreshKey={refreshKey} onRefresh={() => setRefreshKey((k) => k + 1)} />
    </RequireServer>
  );
}

function parsePostcodePrefix(input) {
  const raw = String(input || '').toUpperCase().trim().replace(/\s+/g, ' ');
  const compact = raw.replace(/[^A-Z0-9]/g, '');
  if (!compact) return null;
  const full = /^([A-Z]{1,2}\d[A-Z\d]?)(\d)([A-Z]{2})$/.exec(compact);
  if (full) return { kind: 'full', normalized: `${full[1]} ${full[2]}${full[3]}`, outcode: full[1], sectorDigit: full[2], area: /^[A-Z]{1,2}/.exec(full[1])[0] };
  const sec = /^([A-Z]{1,2}\d[A-Z\d]?)\s+(\d)$/.exec(raw) || /^([A-Z]{1,2}\d[A-Z\d]?)(\d)$/.exec(compact);
  if (sec) return { kind: 'sector', normalized: `${sec[1]} ${sec[2]}`, outcode: sec[1], sectorDigit: sec[2], area: /^[A-Z]{1,2}/.exec(sec[1])[0] };
  const dist = /^([A-Z]{1,2}\d[A-Z\d]?)$/.exec(compact);
  if (dist) return { kind: 'district', normalized: dist[1], outcode: dist[1], area: /^[A-Z]{1,2}/.exec(dist[1])[0] };
  const area = /^([A-Z]{1,2})$/.exec(compact);
  if (area) return { kind: 'area', normalized: area[1], outcode: null, area: area[1] };
  return null;
}

function matchesPrefix(postcode, parsed) {
  if (!parsed) return false;
  const compact = String(postcode || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!compact) return false;
  if (parsed.kind === 'full') return compact === parsed.normalized.replace(/\s+/g, '');
  if (parsed.kind === 'sector') return new RegExp(`^${parsed.outcode}${parsed.sectorDigit}(?:[A-Z]{0,2})?$`).test(compact);
  if (parsed.kind === 'district') return new RegExp(`^${parsed.outcode}(?:\\d[A-Z]{0,2})?$`).test(compact);
  if (parsed.kind === 'area') return new RegExp(`^${parsed.area}(?:\\d|$)`).test(compact);
  return false;
}

function medianOf(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
}

function Rents({ editing, setEditing, start, setStart, refreshKey, onRefresh }) {
  const [q, setQ] = useState({ postcode: '', beds: '', propertyType: '' });
  const [est, setEst] = useState(null);
  const [pub, setPub] = useState(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [bedsFilter, setBedsFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const list = useLoad(() => api.get('/api/rent-comparables', { sort: 'seen_on', dir: 'desc', limit: 500 }), `rent-comparables:${refreshKey}`);

  const look = async () => {
    if (!q.postcode.trim()) return;
    const parsed = parsePostcodePrefix(q.postcode);
    if (!parsed) {
      setEst({ error: 'Enter a UK postcode, sector (FY3 7), district (FY3), or area (FY).' });
      return;
    }
    try {
      const [comps, props, tenancies] = await Promise.all([
        api.get('/api/rent-comparables', { limit: 5000 }).catch(() => []),
        api.get('/api/properties', { limit: 1000 }).catch(() => []),
        api.get('/api/tenancies', { status: 'current', limit: 1000 }).catch(() => []),
      ]);
      const bedsFilter = q.beds === '' ? null : Number(q.beds);
      const ptFilter = q.propertyType || '';
      const matchedComps = (comps || []).filter(
        (c) =>
          matchesPrefix(c.postcode, parsed) &&
          (bedsFilter === null || Number(c.beds) === bedsFilter) &&
          (!ptFilter || String(c.property_type || '').toLowerCase() === ptFilter),
      );
      const matchedProps = (props || []).filter((p) => matchesPrefix(p.postcode, parsed));
      const matchedPropIds = new Set(matchedProps.map((p) => p.id));
      const propRents = (tenancies || [])
        .filter((t) => matchedPropIds.has(t.property_id) && Number(t.rent) > 0)
        .map((t) => {
          const amt = Number(t.rent);
          if (t.rent_frequency === 'weekly') return Math.round((amt * 52) / 12);
          if (t.rent_frequency === 'fortnightly') return Math.round((amt * 26) / 12);
          if (t.rent_frequency === 'annual' || t.rent_frequency === 'yearly') return Math.round(amt / 12);
          return Math.round(amt);
        });
      const rents = matchedComps.map((c) => Number(c.rent_monthly)).filter((n) => n > 0).sort((a, b) => a - b);
      const sectors = [...new Set(matchedComps.map((c) => c.sector).filter(Boolean))].sort();
      if (parsed.kind === 'full' && !q.propertyType) {
        const serverEst = await api.get('/api/rent-estimate', { postcode: parsed.normalized, beds: q.beds }).catch(() => null);
        if (serverEst && (serverEst.median || !rents.length)) {
          setEst({ ...serverEst, sectors, matchingProperties: matchedProps.length, portfolioMedian: medianOf(propRents) });
          return;
        }
      }
      setEst({
        sector: parsed.normalized,
        count: rents.length,
        median: medianOf(rents),
        low: rents[0] ?? null,
        high: rents[rents.length - 1] ?? null,
        sectors,
        matchingProperties: matchedProps.length,
        portfolioMedian: medianOf(propRents),
      });
    } catch (e) {
      setEst({ error: e.message });
    }
  };

  const lookupPublic = async () => {
    if (!q.postcode.trim()) return;
    setBusy(true);
    setPub(null);
    try {
      const res = await api.post('/api/area/rent-lookup', {
        postcode: q.postcode,
        beds: q.beds === '' ? null : Number(q.beds),
        propertyType: q.propertyType || null,
      });
      setPub(res);
      onRefresh();
      await look();
    } catch (e) {
      setPub({ error: e.message });
    } finally {
      setBusy(false);
    }
  };

  const all = list.data || [];
  const sources = [...new Set(all.map((r) => r.source).filter(Boolean))];
  const bedsOpts = [...new Set(all.map((r) => r.beds).filter((v) => v != null))].sort((a, b) => a - b);
  const rows = all.filter((r) => {
    if (bedsFilter && String(r.beds) !== bedsFilter) return false;
    if (sourceFilter && r.source !== sourceFilter) return false;
    if (search.trim()) {
      const term = search.trim().toLowerCase();
      if (![r.address, r.postcode, r.source, r.notes].join(' ').toLowerCase().includes(term)) return false;
    }
    return true;
  });
  const hasFilters = Boolean(search.trim() || bedsFilter || sourceFilter);

  return (
    <>
      <Card fold title="Check a postcode rent estimate" subtitle="Compare saved rents or look up public ONS/VOA benchmarks">
        <div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs text-muted">
              Postcode or prefix
              <Input
                className="mt-1 block w-48 uppercase"
                placeholder="FY3, FY3 7, or FY3 7AA"
                value={q.postcode}
                onChange={(e) => setQ({ ...q, postcode: e.target.value })}
              />
            </label>
            <label className="text-xs text-muted">
              Bedrooms
              <Input
                inputMode="numeric"
                placeholder="Any"
                className="mt-1 block w-24"
                value={q.beds}
                onChange={(e) => setQ({ ...q, beds: e.target.value.replace(/[^0-9]/g, '') })}
              />
            </label>
            <label className="text-xs text-muted">
              Property type
              <Picker
                className="mt-1 block"
                value={q.propertyType}
                onChange={(e) => setQ({ ...q, propertyType: e.target.value })}
              >
                <option value="">Any</option>
                <option value="terraced">Terraced</option>
                <option value="semi-detached">Semi-detached</option>
                <option value="detached">Detached</option>
                <option value="flat">Flat</option>
                <option value="bungalow">Bungalow</option>
              </Picker>
            </label>
            <Button onClick={look} disabled={!q.postcode.trim()}>
              Check saved rents
            </Button>
            <Button onClick={lookupPublic} disabled={busy || !q.postcode.trim()}>
              {busy ? 'Looking up…' : 'Look up public rent'}
            </Button>
          </div>

          {est && !est.error && (
            <div className="mt-3 space-y-1 text-sm">
              {est.median ? (
                <p>
                  Saved comparables median: <strong className="text-xl tabular-nums">{money(est.median)}</strong> a month from{' '}
                  {est.count} rent{est.count === 1 ? '' : 's'} matching {est.sector} ({money(est.low)} to {money(est.high)})
                </p>
              ) : (
                <p className="text-muted">
                  {est.count || 0} saved comparable{est.count === 1 ? '' : 's'} matching {est.sector || 'that prefix'}.
                </p>
              )}
              {(est.sectors?.length > 1 || est.matchingProperties > 0) && (
                <p className="text-xs leading-snug text-muted">
                  {est.sectors?.length > 1 && `Sectors included: ${est.sectors.join(', ')}`}
                  {est.sectors?.length > 1 && est.matchingProperties > 0 && ' · '}
                  {est.matchingProperties > 0 &&
                    `${est.matchingProperties} portfolio ${est.matchingProperties === 1 ? 'property' : 'properties'}${est.portfolioMedian ? ` (current rent median ${money(est.portfolioMedian)}/mo)` : ''}`}
                </p>
              )}
            </div>
          )}
          {est?.error && <p className="mt-2 text-sm text-rose-700">{est.error}</p>}

          {pub && !pub.error && (
            <div className="mt-3 rounded-lg border border-line bg-surface p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-xl text-ink tabular-nums">{money(pub.estimatedRent)}/mo</strong>
                <Tag tone="warning">Public ONS/VOA benchmark estimate</Tag>
                <Tag tone="success">Saved to comparables</Tag>
                {pub.queryKind && pub.queryKind !== 'full' && (
                  <Tag tone="info">Aggregated {pub.queryKind}: {pub.postcode}</Tag>
                )}
              </div>
              <p className="mt-1 text-xs leading-snug text-muted">
                Area: {[pub.location?.district, pub.location?.region, pub.location?.country].filter(Boolean).join(', ') || pub.postcode} ·{' '}
                {pub.benchmarkSource} ({pub.period}).{' '}
                <a className="text-ink underline decoration-edge underline-offset-2" href={pub.referenceUrl} target="_blank" rel="noreferrer">
                  ONS bulletin ↗
                </a>
              </p>
              {pub.comparablesSummary?.count > 0 && (
                <p className="mt-1 text-xs leading-snug text-ink/80">
                  Local comparables in {pub.postcode}: {pub.comparablesSummary.count} matching · median {money(pub.comparablesSummary.median)}/mo
                  ({money(pub.comparablesSummary.low)}–{money(pub.comparablesSummary.high)}).
                </p>
              )}
            </div>
          )}
          {pub?.error && <p className="mt-2 text-sm text-rose-700">{pub.error}</p>}
        </div>
      </Card>

      <ListFrame className="mt-3 sm:mt-4">
        <ListBar
          filters={[
            bedsOpts.length > 0 && {
              key: 'beds',
              label: 'Beds',
              value: bedsFilter,
              off: '',
              options: [{ value: '', label: 'Any' }, ...bedsOpts.map((b) => ({ value: String(b), label: `${b} bed` }))],
              onChange: setBedsFilter,
            },
            sources.length > 0 && {
              key: 'source',
              label: 'From',
              value: sourceFilter,
              off: '',
              options: [{ value: '', label: 'All sources' }, ...sources.map((s) => ({ value: s, label: s }))],
              onChange: setSourceFilter,
            },
          ]}
          search={{ label: 'Search rents', placeholder: 'Search address or postcode', value: search, onChange: setSearch }}
          onClear={hasFilters ? () => { setSearch(''); setBedsFilter(''); setSourceFilter(''); } : undefined}
          facts={`${rows.length} ${rows.length === 1 ? 'rent' : 'rents'}`}
        />

        {list.error && <div className="border-b border-line px-3 py-2 sm:px-5"><ErrorNotice error={list.error} onRetry={list.reload} /></div>}
        {list.loading && !list.data ? <div className="p-4"><Loading /></div> : (
          <ListTable
            name="rent-comparables"
            label="Rent comparables"
            rows={rows}
            onRowClick={(r) => { setStart(null); setEditing(r); }}
            quickAdd={{ label: 'Add a rent', onClick: () => { setStart(null); setEditing({}); } }}
            empty={
              <div className="px-3 py-6 sm:px-5">
                <EmptyState
                  title="No rent comparables yet"
                  body="Filled from forwarded to-rent alerts and public ONS/VOA lookups. You can add your own."
                  action={<Button onClick={() => { setStart(null); setEditing({}); }}>Add a rent</Button>}
                />
              </div>
            }
            phone={(r) => ({
              title: r.address || r.postcode || 'Rent comparable',
              sub: [r.postcode, r.beds != null ? `${r.beds} bed` : null, r.source].filter(Boolean).join(' · '),
              right: money(r.rent_monthly),
            })}
            columns={[
              {
                key: 'address',
                label: 'Address',
                render: (r) => {
                  const href = safeUrl(r.url);
                  return href ? (
                    <a
                      className="text-ink underline decoration-edge underline-offset-2"
                      href={href}
                      target="_blank"
                      rel="noreferrer noopener"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {r.address || r.url}
                    </a>
                  ) : (r.address || r.url || '—');
                },
              },
              { key: 'postcode', label: 'Postcode' },
              { key: 'beds', label: 'Beds', align: 'right' },
              { key: 'rent_monthly', label: 'Rent pcm', align: 'right', format: 'money', total: 'avg', value: (r) => r.rent_monthly, render: (r) => money(r.rent_monthly) },
              { key: 'seen_on', label: 'Seen', render: (r) => dayMonth(r.seen_on) },
              { key: 'source', label: 'From', render: (r) => (r.let_agreed ? `${r.source}, let agreed` : r.source) },
            ]}
          />
        )}
      </ListFrame>

      {editing && (
        <RecordModal
          title={editing.id ? 'Edit rent' : 'Add a rent'}
          path="rent-comparables"
          record={editing.id ? editing : null}
          fields={FIELDS}
          defaults={{ source: 'manual', ...start }}
          onClose={() => { setStart(null); setEditing(null); }}
          onSaved={() => { setStart(null); setEditing(null); onRefresh(); }}
          onDelete={() => { setStart(null); setEditing(null); onRefresh(); }}
        />
      )}
    </>
  );
}
