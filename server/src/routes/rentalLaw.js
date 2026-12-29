// Rental rules (domain/rentalLaw.js). England only.
//   GET   /api/rental-rules?entity_id&property_id        register, tenancies, requests, grounds and sources
//   PUT   /api/rental-rules/register/:propertyId         { number, registered_on, details_on, region, not_needed }
//   PUT   /api/rental-rules/landlord/:entityId           { number, renews_on }
//   POST  /api/rental-rules/terms                        { tenancy_ids, given_on }
//   POST  /api/rental-rules/requests                     { kind: 'pet' | 'rent', tenancy_id, ... }
//   PATCH /api/rental-rules/requests/:id                 change it; a pet answer with its date finishes it
//   POST  /api/rental-rules/requests/:id/start|cancel    put the new rent on the tenancy, or stop
//   POST  /api/rental-rules/requests/:id/draft           email to the agent, for approval (owner)
import { requireOwner } from '../domain/access.js';
import { attentionScope } from '../domain/attention.js';
import { getRecord } from '../domain/records.js';
import { cancelRequest, createRequest, draftToAgent, rentalRules, saveLandlord, saveRegistration, saveTermsGiven, startRent, updateRequest, warmRegions } from '../domain/rentalLaw.js';
import { sentBy } from '../domain/sendGate.js';
import { accessOf } from './records.js';

const HOUR = 3600000;

export default async function rentalLawRoutes(app, { db, fetchImpl, notify = null, timer = false }) {
  if (timer) {
    const run = () => warmRegions(db, { fetchImpl }).catch((err) => app.log.error(err));
    const every = setInterval(run, 6 * HOUR);
    every.unref();
    run();
    app.addHook('onClose', () => clearInterval(every));
  }
  const as = (req) => ({ access: accessOf(req) });

  app.get('/api/rental-rules', async (req) => {
    const { entity_id: entityId, property_id: propertyId } = req.query;
    if (propertyId) await getRecord(db, 'properties', propertyId, as(req));
    await warmRegions(db, { fetchImpl });
    return rentalRules(db, { ids: attentionScope(accessOf(req), entityId || null), propertyId: propertyId || null });
  });
  app.put('/api/rental-rules/register/:propertyId', (req) => saveRegistration(db, req.params.propertyId, req.body || {}, as(req)));
  app.put('/api/rental-rules/landlord/:entityId', (req) => saveLandlord(db, req.params.entityId, req.body || {}, as(req)));
  app.post('/api/rental-rules/terms', (req) => saveTermsGiven(db, req.body?.tenancy_ids, req.body?.given_on, as(req)));
  app.post('/api/rental-rules/requests', async (req, reply) => {
    reply.code(201);
    return createRequest(db, req.body || {}, as(req));
  });
  app.patch('/api/rental-rules/requests/:id', (req) => updateRequest(db, req.params.id, req.body || {}, as(req)));
  app.post('/api/rental-rules/requests/:id/start', (req) => startRent(db, req.params.id, as(req)));
  app.post('/api/rental-rules/requests/:id/cancel', (req) => cancelRequest(db, req.params.id, as(req)));
  app.post('/api/rental-rules/requests/:id/draft', async (req) => {
    requireOwner(accessOf(req));
    return draftToAgent(db, req.params.id, { ...as(req), notify, by: sentBy(accessOf(req), 'direct_rent') });
  });
}
