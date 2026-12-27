// Area data for a property or deal: EPC from the register, planning constraints and ONS rents.
// Server: server/src/routes/area.js. Sources that aren't set up or don't answer are named, never guessed.
import { useState } from 'react';
import { Button, Card, Notice, Tag, TextButton, TextBox } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';

const BAND_TONE = { A: 'success', B: 'success', C: 'success', D: 'warning', E: 'warning', F: 'danger', G: 'danger' };
const gbp = (n) => `£${Math.round(Number(n)).toLocaleString('en-GB')}`;
const monthName = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

const bedsName = (b) => (b === 'all' ? 'All homes' : b === '0' ? 'Studio' : `${b} bed`);

/** ONS rents for one council. The size that matters is large; the others are there to compare. `missing` says why there is none. */
function LocalRents({ rents, district, missing, beds }) {
  const own = rents?.beds;
  const others = (rents?.byBeds || []).filter((r) => r !== own && r.bedrooms !== own?.bedrooms);
  const upload = <a className="text-ink underline decoration-edge underline-offset-2" href="#/settings/server">Settings › Import</a>;
  return (
    <Card title="Local rents" subtitle={district ? `ONS private rents · ${district}` : 'ONS private rents'}>
      {!rents ? (
        <p className="text-sm text-muted">{missing === 'postcode' ? 'Add the postcode to see local rents.'
          : missing === 'location' ? 'The council for this postcode could not be looked up. Try again later.'
            : <>No ONS rents for {missing === 'area' && district ? district : 'this area'} yet. Upload the ONS “Price index of private rents” file in {upload}.</>}</p>
      ) : (
        <div className="space-y-3">
          {own && <div>
            <div className="text-xs text-muted">{bedsName(own.bedrooms)} · {monthName(own.month)}</div>
            <div className="font-display text-2xl font-semibold">{gbp(own.rent)} <span className="text-sm font-normal text-muted">a month</span></div>
          </div>}
          {missing === 'beds' && <p className="text-sm text-muted">Add the number of bedrooms under Property details to see the rent for this size.</p>}
          {missing === 'size' && <p className="text-sm text-muted">The ONS file has no figure for {beds} bedroom{beds === 1 ? '' : 's'} here.</p>}
          {others.length > 0 && <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
            {others.map((r) => (
              <div key={r.bedrooms}>
                <div className="text-xs text-muted">{bedsName(r.bedrooms)}</div>
                <div className="text-muted">{gbp(r.rent)}</div>
              </div>
            ))}
          </div>}
        </div>
      )}
    </Card>
  );
}

export function AreaReport({ data, onUseEpc, canWrite = false, ownRents = false }) {
  const [all, setAll] = useState(false);
  const epc = data.epc;
  const certs = epc?.certificates || [];
  return (
    <div className="space-y-3 sm:space-y-4">
      {data.errors?.length > 0 && (
        <Notice tone="warning">Not checked: {data.errors.map((e) => `${e.source} (${e.error})`).join('; ')}.</Notice>
      )}
      <div className="grid gap-3 sm:gap-4 lg:grid-cols-2">
        <Card title="Energy certificate" subtitle={`EPC register${data.postcode ? ` · ${data.postcode}` : ''}`}>
          {!epc ? <p className="text-sm text-muted">Not checked.</p> : !epc.configured ? (
            <p className="text-sm text-muted">Not set up. Add a free key in <a className="font-medium text-ink hover:underline" href="#/settings/property-data">Settings › Property data</a>.</p>
          ) : epc.match ? (
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <span className="font-display text-4xl font-bold">{epc.match.band || '?'}</span>
                <div className="text-sm">
                  <div className="font-medium">{epc.match.address}</div>
                  <div className="text-muted">Lodged {dayMonth(epc.match.lodged)} · valid to {dayMonth(epc.match.expires)}{epc.match.floorArea ? ` · ${epc.match.floorArea} m²` : ''}</div>
                </div>
              </div>
              {epc.match.band && 'EFG'.includes(epc.match.band) && <Notice tone="warning">Band {epc.match.band}: check the minimum standard for letting before you renew a tenancy.</Notice>}
              {onUseEpc && canWrite && epc.match.certificate && <Button size="sm" onClick={() => onUseEpc(epc.match)}>Record as the EPC check</Button>}
            </div>
          ) : (
            <p className="text-sm text-muted">No certificate on the register matches this address. {certs.length ? `${certs.length} others at this postcode.` : ''}</p>
          )}
          {certs.length > 0 && (
            <div className="mt-4 border-t border-line pt-3">
              <TextButton onClick={() => setAll((x) => !x)}>{all ? 'Hide' : 'Show'} all {certs.length} at this postcode</TextButton>
              {all && (
                <ul className="mt-2 space-y-1 text-sm">
                  {certs.map((c) => (
                    <li key={c.certificate || c.address} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">{c.address}</span>
                      <span className="flex shrink-0 items-center gap-2 text-xs text-muted">{dayMonth(c.lodged)} {c.band && <Tag tone={BAND_TONE[c.band]}>{c.band}</Tag>}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>

        <Card title="Planning" info="planning.data.gov.uk · only what councils have published">
          {!data.planning ? <p className="text-sm text-muted">Not checked.</p> : data.planning.constraints.length === 0 ? (
            <p className="text-sm text-muted">No constraints recorded. Not every council publishes, so confirm before an HMO or extension.</p>
          ) : (
            <ul className="space-y-2">
              {data.planning.constraints.map((c, i) => (
                <li key={i} className="flex items-start justify-between gap-3 text-sm">
                  <div>
                    <div className="font-medium">{c.label}</div>
                    <div className="text-muted">{c.name}{c.level ? ` · level ${c.level}` : ''}</div>
                  </div>
                  {c.blocksHmo && <Tag tone="danger">Stops C3 → HMO without planning</Tag>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      {!ownRents && <LocalRents rents={data.rents} district={data.location?.district} />}
    </div>
  );
}

/** Property > Area tab. */
export function PropertyArea({ p, canWrite, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const data = p.area_data;
  const rents = useLoad(() => api.get(`/api/properties/${p.id}/local-rents`), `local-rents:${p.id}:${p.beds}:${p.postcode}`);
  const lookUp = async () => {
    setBusy(true);
    setError(null);
    try { await api.post(`/api/properties/${p.id}/area-data`, {}); reload(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  const useEpc = async (c) => {
    setError(null);
    try { await api.post(`/api/properties/${p.id}/epc-compliance`, { certificate: c.certificate }); setNote(`EPC recorded: valid to ${dayMonth(c.expires)}. See the Compliance tab.`); } catch (e) { setError(e); }
  };
  return (
    <div className="space-y-3 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{data?.checked_at ? `Checked ${dayMonth(data.checked_at)}` : 'Free government data for this postcode.'}</p>
        {canWrite && <Button variant="primary" onClick={lookUp} disabled={busy || !p.postcode}>{busy ? 'Looking up…' : data ? 'Check again' : 'Look up'}</Button>}
      </div>
      {!p.postcode && <Notice>Add the postcode on the Overview tab first.</Notice>}
      <ErrorNotice error={error} />
      {note && <Notice tone="success">{note}</Notice>}
      <ErrorNotice error={rents.error} onRetry={rents.reload} />
      {rents.data && <LocalRents {...rents.data} />}
      {data && <AreaReport data={data} onUseEpc={useEpc} canWrite={canWrite} ownRents />}
    </div>
  );
}

/** For a deal (browser-first): only shown when the server is connected. */
export function DealArea({ deal }) {
  const session = useSession();
  const [go, setGo] = useState(false);
  const report = useLoad(() => (go && deal.postcode ? api.get('/api/area', { postcode: deal.postcode, address: deal.address, beds: deal.beds }) : Promise.resolve(null)), `area-${deal.id}-${go}`);
  if (session.status !== 'ready' || !deal.postcode) return null;
  return (
    <Card title="Area data" actions={!go && <Button size="sm" onClick={() => setGo(true)}>Look up</Button>}>
      {go && (report.loading ? <Loading /> : report.error ? <ErrorNotice error={report.error} onRetry={report.reload} /> : report.data && <AreaReport data={report.data} />)}
    </Card>
  );
}

/** Settings > Import: ONS private rents. */
export function OnsRentsImport() {
  const session = useSession();
  const areas = useLoad(() => api.get('/api/area/rents'), 'ons-areas');
  const [text, setText] = useState('');
  const [preview, setPreview] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const run = async (save) => {
    setError(null);
    setMsg(null);
    try {
      const r = await api.post('/api/area/rents/import', { text, preview: !save });
      if (save) { setMsg(`Saved ${r.saved} rents${r.skipped.length ? `; skipped ${r.skipped.length} rows` : ''}.`); setPreview(null); setText(''); areas.reload(); } else setPreview(r);
    } catch (e) { setError(e); }
  };
  const readFile = async (f) => { if (f) setText(await f.text()); };
  return (
    <Card title="ONS private rents" info="ONS private rents CSV, by council and beds">
      {msg && <Notice tone="success">{msg}</Notice>}
      <ErrorNotice error={error} />
      {session.isOwner && (
        <div className="space-y-3">
          <input type="file" accept=".csv,text/csv" aria-label="ONS rents CSV file" onChange={(e) => readFile(e.target.files?.[0])} className="text-sm" />
          <TextBox aria-label="ONS rents CSV" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Time period,Area code,Area name,Bedrooms,Rental price" className="w-full font-mono" />
          <div className="flex gap-2">
            <Button onClick={() => run(false)} disabled={!text.trim()}>Preview</Button>
            {preview && <Button variant="primary" onClick={() => run(true)}>Save {preview.count} rents</Button>}
          </div>
          {preview && (
            <p className="text-sm text-muted">
              {preview.count} rows read{preview.skipped.length ? `, ${preview.skipped.length} skipped (rows ${preview.skipped.slice(0, 8).join(', ')}${preview.skipped.length > 8 ? '…' : ''})` : ''}. First: {preview.rows[0] ? `${preview.rows[0].area_name}, ${monthName(preview.rows[0].month)}, ${preview.rows[0].bedrooms === 'all' ? 'all homes' : `${preview.rows[0].bedrooms} bed`}, ${gbp(preview.rows[0].rent)}` : 'none'}.
            </p>
          )}
        </div>
      )}
      {areas.data?.length > 0 && (
        <p className="mt-4 border-t border-line pt-3 text-sm text-muted">Imported: {areas.data.slice(0, 12).map((a) => `${a.area_name} (to ${monthName(String(a.latest).slice(0, 10))})`).join(', ')}{areas.data.length > 12 ? ` and ${areas.data.length - 12} more` : ''}.</p>
      )}
    </Card>
  );
}
