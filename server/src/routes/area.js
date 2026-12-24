// Free area data: EPC register, planning constraints, ONS rents.
//   GET  /api/area?postcode=&address=&beds=        everything for one place (cached)
//   GET  /api/area/status                          which sources are set up
//   GET  /api/area/rent-analysis?postcode=&beds=&type=&property_id=  what homes nearby let for (owner, reads only)
//   GET  /api/area/epc-key                         is a key set, and where from. Never the key (owner)
//   PUT  /api/area/epc-key                         { key } save it from Settings, '' removes it (owner, signed in)
//   POST /api/area/epc-key/check                   try it on the register (owner)
//   POST /api/properties/:id/area-data             look up and keep on the property (owner, or a member who can edit it)
//   GET  /api/properties/:id/local-rents           imported ONS rents for the property's own bedrooms
//   POST /api/properties/:id/epc-compliance        { certificate } record a register EPC as the property's EPC check
//   GET  /api/area/rents                           ONS areas imported
//   POST /api/area/rents/import                    { text, preview? } ONS rents CSV (owner)
import { assertCan, forbidden, requireOwner } from '../domain/access.js';
import { badRequest } from '../domain/errors.js';
import { createRecord, getRecord, resource } from '../domain/records.js';
import { areaReport, checkEpcKey, epcStatus, importOnsRents, propertyRents, onsAreas, rentAnalysis, rentLookup, saveEpcKey } from '../domain/areaData.js';
import { accessOf } from './records.js';

export default async function areaRoutes(app, { db, fetchImpl = fetch, env = process.env }) {
  app.get('/api/area/status', async () => ({ epc: (await epcStatus(db, env)).configured, planning: true, postcodes: true, onsAreas: (await onsAreas(db)).length }));

  app.get('/api/area/epc-key', async (req) => {
    requireOwner(accessOf(req));
    return epcStatus(db, env);
  });
  app.put('/api/area/epc-key', async (req) => {
    const access = accessOf(req);
    requireOwner(access);
    if (access.automation) throw forbidden('Sign in to change keys.');
    if (typeof req.body?.key !== 'string') throw badRequest('Paste the key.');
    return saveEpcKey(db, req.body.key, { actor: access.actor, env });
  });
  app.post('/api/area/epc-key/check', async (req) => {
    requireOwner(accessOf(req));
    return checkEpcKey(db, { fetchImpl, env });
  });

  app.get('/api/area', async (req) => {
    accessOf(req);
    const { postcode, address, beds } = req.query;
    if (!postcode) throw badRequest('postcode is required');
    return areaReport(db, { postcode, address: address || null, beds: beds === undefined || beds === '' ? null : Number(beds) }, { fetchImpl, env });
  });

  app.get('/api/area/rent-analysis', async (req) => {
    requireOwner(accessOf(req));
    const { postcode, beds, type, property_id } = req.query;
    return rentAnalysis(db, { postcode, beds: beds === undefined || beds === '' ? null : Number(beds), propertyType: type || null, excludePropertyId: property_id || null }, { fetchImpl });
  });

  const handleRentLookup = async (req) => {
    const access = accessOf(req);
    requireOwner(access);
    const src = req.method === 'GET' ? req.query : req.body || {};
    const { postcode, beds, propertyType } = src;
    if (!postcode) throw badRequest('postcode is required');
    const bedsNum = beds === undefined || beds === null || beds === '' ? null : Number(beds);
    if (bedsNum !== null && (!Number.isFinite(bedsNum) || bedsNum < 0 || bedsNum > 20)) {
      throw badRequest('beds must be a number between 0 and 20');
    }
    return rentLookup(db, { postcode, beds: bedsNum, propertyType: propertyType || null }, { fetchImpl, actor: access.actor });
  };
  app.get('/api/area/rent-lookup', handleRentLookup);
  app.post('/api/area/rent-lookup', handleRentLookup);

  app.post('/api/properties/:id/area-data', async (req) => {
    const access = accessOf(req);
    const p = await getRecord(db, 'properties', req.params.id, { access });
    await assertCan(db, resource('properties'), access, p, 'write');
    if (!p.postcode) throw badRequest('Add the postcode to the property first');
    const beds = req.body?.beds ?? p.beds ?? null;
    const report = await areaReport(db, { postcode: p.postcode, address: p.address || p.name, beds: beds == null ? null : Number(beds) }, { fetchImpl, env });
    await db.query('UPDATE properties SET area_data = $2, updated_at = now() WHERE id = $1', [p.id, JSON.stringify(report)]);
    return report;
  });

  // The imported ONS rents as they are now, for the bedrooms on the property now (F-519).
  app.get('/api/properties/:id/local-rents', async (req) => {
    const p = await getRecord(db, 'properties', req.params.id, { access: accessOf(req) });
    return propertyRents(db, p, { fetchImpl });
  });

  app.post('/api/properties/:id/epc-compliance', async (req, reply) => {
    const access = accessOf(req);
    const p = await getRecord(db, 'properties', req.params.id, { access });
    const certs = p.area_data?.epc?.certificates || [];
    const c = certs.find((x) => x.certificate && x.certificate === req.body?.certificate);
    if (!c) throw badRequest('Look the area data up again, then pick a certificate from the list');
    reply.code(201);
    return createRecord(db, 'compliance', {
      property_id: p.id, rule_key: 'epc', last_done: c.lodged, next_due: c.expires, status: 'ok',
      notes: `EPC ${c.band || ''}${c.score ? ` (${c.score})` : ''} from the register, certificate ${c.certificate}`.replace(/\s+/g, ' '),
    }, { access });
  });

  app.get('/api/area/rents', async () => onsAreas(db));

  app.post('/api/area/rents/import', async (req) => {
    requireOwner(accessOf(req));
    if (!req.body?.text) throw badRequest('Paste or upload the CSV');
    return importOnsRents(db, String(req.body.text), { preview: req.body.preview !== false });
  });
}
