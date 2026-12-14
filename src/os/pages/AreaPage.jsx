// Area data for a property or deal: EPC from the register, planning constraints and ONS rents.
// Server: server/src/routes/area.js. Sources that aren't set up or don't answer are named, never guessed.
import { useState } from 'react';
import { Button, Card, Notice, Tag } from '../../components/ui.jsx';
import { api, useLoad } from '../api.js';
import { useSession } from '../session.jsx';
import { ErrorNotice, Loading } from '../components.jsx';
import { dayMonth } from '../format.js';

const BAND_TONE = { A: 'success', B: 'success', C: 'success', D: 'warning', E: 'warning', F: 'danger', G: 'danger' };
const gbp = (n) => `£${Math.round(Number(n)).toLocaleString('en-GB')}`;
const monthName = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export function AreaReport({ data, onUseEpc, canWrite = false }) {
  const [all, setAll] = useState(false);
  const epc = data.epc;
  const certs = epc?.certificates || [];
  return (
    <div className="space-y-5">
      {data.errors?.length > 0 && (
        <Notice tone="warning">Not checked: {data.errors.map((e) => `${e.source} (${e.error})`).join('; ')}.</Notice>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Energy certificate" subtitle={`EPC register${data.postcode ? ` · ${data.postcode}` : ''}`}>
          {!epc ? <p className="text-sm text-muted">Not checked.</p> : !epc.configured ? (
            <p className="text-sm text-muted">The EPC register isn't set up. It's free: get a token at get-energy-performance-data.communities.gov.uk and set <code>EPC_API_KEY</code> on the server.</p>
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
              <button type="button" className="text-xs font-medium text-teal underline" onClick={() => setAll((x) => !x)}>{all ? 'Hide' : 'Show'} all {certs.length} at this postcode</button>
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

        <Card title="Planning" subtitle="planning.data.gov.uk · only what councils have published">
          {!data.planning ? <p className="text-sm text-muted">Not checked.</p> : data.planning.constraints.length === 0 ? (
            <p className="text-sm text-muted">Nothing recorded here (Article 4, conservation area, listed building, flood zone, tree orders). Councils don't all publish yet, so check with the council before an HMO or extension.</p>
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

      <Card title="Local rents" subtitle={data.location?.district ? `ONS private rents · ${data.location.district}` : 'ONS private rents'}>
        {!data.rents ? (
          <p className="text-sm text-muted">No ONS rents for this area yet. Import the ONS "Price index of private rents" file in <a className="underline" href="#/settings/import">Settings › Import</a>.</p>
        ) : (
          <div className="flex flex-wrap gap-6 text-sm">
            {data.rents.byBeds.map((r) => (
              <div key={r.bedrooms} className={data.rents.beds?.bedrooms === r.bedrooms ? 'font-semibold' : ''}>
                <div className="text-xs text-muted">{r.bedrooms === 'all' ? 'All homes' : r.bedrooms === '0' ? 'Studio' : `${r.bedrooms} bed`}</div>
                <div className="font-display text-xl">{gbp(r.rent)}</div>
                <div className="text-xs text-muted">{monthName(r.month)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/** Property > Area tab. */
export function PropertyArea({ p, canWrite, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const data = p.area_data;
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">{data?.checked_at ? `Checked ${new Date(data.checked_at).toLocaleDateString('en-GB')}` : 'Free government data for this postcode.'}</p>
        {canWrite && <Button variant="primary" onClick={lookUp} disabled={busy || !p.postcode}>{busy ? 'Looking up…' : data ? 'Check again' : 'Look up'}</Button>}
      </div>
      {!p.postcode && <Notice>Add the postcode on the Overview tab first.</Notice>}
      <ErrorNotice error={error} />
      {note && <Notice tone="success">{note}</Notice>}
      {data && <AreaReport data={data} onUseEpc={useEpc} canWrite={canWrite} />}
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
    <Card title="Area data" subtitle="EPC register, planning constraints and ONS rents for this postcode." actions={!go && <Button size="sm" onClick={() => setGo(true)}>Look up</Button>}>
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
    <Card title="ONS private rents" subtitle="Average rents by council and bedrooms from the ONS 'Price index of private rents' download. Save the sheet as CSV and add it here; re-import each month to add the new figures.">
      {msg && <Notice tone="success">{msg}</Notice>}
      <ErrorNotice error={error} />
      {session.isOwner && (
        <div className="space-y-3">
          <input type="file" accept=".csv,text/csv" aria-label="ONS rents CSV file" onChange={(e) => readFile(e.target.files?.[0])} className="text-sm" />
          <textarea aria-label="ONS rents CSV" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="Time period,Area code,Area name,Bedrooms,Rental price" className="w-full rounded-xl border border-line bg-white px-3 py-2 font-mono text-xs" />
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
