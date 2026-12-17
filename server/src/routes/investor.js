import { forbidden, requireOwner } from '../domain/access.js';
import { getRecord, updateRecord } from '../domain/records.js';
import { purchase } from '../domain/purchases.js';
import { badRequest } from '../domain/errors.js';
import { simulate, scenario } from '../../../src/lib/investor.js';
import { readState } from '../domain/state.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { business, investorSearch, propertyHistory } from '../domain/investor.js';

export function investorRoutes(app, db) {
  // Deal sync and correspondence belong to the owner. Never expose them via a shared project.
  const owner = (req) => {
    requireOwner(req.access);
    return { access: req.access };
  };
  const person = (req) => {
    const opts = owner(req);
    if (req.access.automation) throw forbidden('Sign in to confirm this change.');
    return opts;
  };
  app.get('/api/investor', (req) => {
    owner(req);
    return business(db, req.query.entity_id || null);
  });
  app.post('/api/investor/scenario', async (req) => {
    owner(req);
    const { entity_id, ids, stress = {} } = req.body;
    if (!entity_id || !Array.isArray(ids) || new Set(ids).size !== ids.length)
      throw badRequest('Choose one buyer and distinct deals.');
    for (const [k, v] of Object.entries(stress)) {
      if (k === 'portfolio' && typeof v === 'boolean') continue;
      if (
        !['delay', 'void', 'rate', 'works', 'value'].includes(k) ||
        !Number.isFinite(v) ||
        v < 0 ||
        (k === 'value' && v > 100)
      )
        throw badRequest('Invalid scenario assumption.');
    }
    const state = await readState(db);
    const overview = await business(db, entity_id);
    const f = overview.forecasts[0];
    const selected = ids.map((id) => {
      const d = state.deals.find((x) => x.id === id);
      if (!d || d.sample || d.projectId || d.propertyId || overview.projects.some((p) => p.deal_id === id))
        throw badRequest('Choose uncommitted deals.');
      const s = scenario(
        d,
        mergeAssumptions(DEFAULT_ASSUMPTIONS, state.assumptions || {}),
        { ...DEFAULT_BUY_BOX, ...state.buyBox },
        stress,
        f.buyer,
      );
      if (s.missing.length) throw badRequest('Complete price, valuation and rent first.');
      return s;
    });
    return {
      entity_id,
      ids,
      stress,
      source: f.cashSource,
      reserve: f.reserveTarget,
      committed: f.committed,
      missing: [...f.missing, ...f.incomplete.map((name) => 'Check costs for ' + name)],
      basis:
        'Selected entity and saved financing per deal. All purchases now. Costs reserved upfront. Estimated proceeds at refinance.',
      ...simulate(f, selected, stress),
    };
  });
  app.get('/api/investor/search', (req) => {
    owner(req);
    return investorSearch(db, req.query.q);
  });
  app.get('/api/investor/history/:id', (req) => {
    owner(req);
    return propertyHistory(db, req.params.id);
  });
  for (const action of ['start', 'complete']) {
    app.post('/api/investor/' + action, async (req) => {
      const opts = person(req);
      return db.transaction((tx) => purchase(tx, action, req.body || {}, opts));
    });
  }
  app.post('/api/investor/allocate', (req) => {
    const opts = person(req);
    return db.transaction(async (tx) => {
      const { line, project, remove, refund } = req.body || {};
      if (!line || !project || (remove !== undefined && typeof remove !== 'boolean'))
        throw badRequest('Choose the project and transaction.');
      const p = await getRecord(tx, 'projects', project, opts);
      const l = (await tx.query('SELECT * FROM ledger_lines WHERE id=$1 FOR UPDATE', [line])).rows[0];
      if (
        !l ||
        l.source !== 'freeagent' ||
        !p.property_id ||
        p.property_id !== l.property_id ||
        p.entity_id !== l.entity_id ||
        (remove ? l.project_id !== project : l.project_id)
      )
        throw badRequest('Check the property, buyer and existing allocation.');
      if (!remove && l.amount >= 0 && !(l.amount > 0 && refund === true))
        throw badRequest('Only allocate income if you confirm it is a refund for this project.');
      return updateRecord(tx, 'ledger', line, { project_id: remove ? null : project }, { ...opts, allocation: true });
    });
  });
}
