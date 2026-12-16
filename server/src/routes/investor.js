import { requireOwner } from '../domain/access.js';
import { createRecord, getRecord, updateRecord } from '../domain/records.js';
import { projectFromTemplate } from '../domain/projects.js';
import { badRequest } from '../domain/errors.js';
import { analyseDeal } from '../../../src/lib/analyse.js';
import { forBuyer, simulate, scenario } from '../../../src/lib/investor.js';
import { readState } from '../domain/state.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions } from '../../../src/lib/defaults.js';
import { today } from '../domain/ids.js';
import { buyerFor, business, investorSearch, propertyHistory } from '../domain/investor.js';

export function investorRoutes(app, db) {
  // Deal sync and correspondence belong to the owner. Never expose them via a shared project.
  const owner = (req) => {
    requireOwner(req.access);
    return { access: req.access };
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
      const opts = owner(req);
      const b = req.body;
      const id = b.deal_id || b.dealId;
      return db.transaction(async (tx) => {
        const d = (await tx.query('SELECT * FROM deals WHERE id=$1 FOR UPDATE', [id])).rows[0];
        if (!d) throw badRequest('Wait for the deal to sync before continuing.');
        const entity = b.property?.entity_id || b.entity_id;
        if (!entity || (d.entity_id && d.entity_id !== entity))
          throw badRequest('Choose the buyer already linked to this deal.');
        const existing = (await tx.query('SELECT * FROM projects WHERE deal_id=$1', [id])).rows;
        const linked = d.property_id || d.data.propertyId || existing.find((p) => p.property_id)?.property_id;
        const save = (propertyId, projectId) =>
          updateRecord(
            tx,
            'deals',
            id,
            {
              entity_id: entity,
              property_id: propertyId || null,
              data: { ...d.data, propertyId: propertyId || null, projectId: projectId || null },
            },
            opts,
          );
        if (action === 'start') {
          if (existing.length || d.data.projectId)
            throw badRequest('This deal already has a project. Refresh to open it.');
          if (linked && linked !== b.property_id) throw badRequest('Select the linked property.');
          const { deal, assumptions, buyBox } = b.investment;
          if (deal.id !== id) throw badRequest('Check the appraisal.');
          const { inputs, brr, monthly, maxOffer, score, A } = analyseDeal(
            forBuyer(deal, await buyerFor(tx, entity)),
            assumptions,
            buyBox,
          );
          const baseline = {
            on: today(),
            inputs: { ...inputs, floorArea: deal.floorArea },
            brr,
            monthly,
            maxOffer,
            score,
            assumptions: { ...A, buyer: { ...A.buyer, owners: undefined } },
            buyBox,
          };
          const result = await projectFromTemplate(tx, { ...b, data: { baseline } }, opts);
          for (const role of new Set(result.tasks.map((t) => t.data?.owner).filter(Boolean))) {
            const contact = b.team?.[role];
            if (!contact || typeof contact !== 'string') continue;
            for (const task of result.tasks.filter((t) => t.data?.owner === role)) {
              await updateRecord(tx, 'tasks', task.id, { owner_contact_id: contact }, opts);
            }
            for (const [record_type, record_id] of [
              ['project', result.project.id],
              ['deal', id],
            ]) {
              await createRecord(tx, 'record-links', { contact_id: contact, role, record_type, record_id }, opts);
            }
          }
          if (inputs.refurbCost > 0)
            await createRecord(
              tx,
              'project-budget',
              {
                project_id: result.project.id,
                category: 'Works',
                description: 'Original refurb estimate',
                amount: inputs.refurbCost,
              },
              opts,
            );
          await save(b.property_id, result.project.id);
          return result;
        }
        if (linked) throw badRequest('This deal already has a property.');
        if (
          existing.length > 1 ||
          existing.some((p) => p.entity_id !== entity) ||
          ((b.projectId || d.data.projectId) && existing[0]?.id !== (b.projectId || d.data.projectId))
        )
          throw badRequest('Check the project and its buyer before completing.');
        const property = await createRecord(tx, 'properties', b.property, opts);
        const project = existing[0];
        if (project) {
          await updateRecord(tx, 'projects', project.id, { property_id: property.id }, opts);
          const team = (
            await tx.query("SELECT contact_id,role FROM record_links WHERE record_type='project' AND record_id=$1", [
              project.id,
            ])
          ).rows;
          for (const member of team)
            await createRecord(
              tx,
              'record-links',
              { ...member, record_type: 'property', record_id: property.id },
              opts,
            );
          if (property.acquired_on && property.acquired_on <= today()) {
            const task = (
              await tx.query(
                "SELECT id FROM tasks WHERE project_id=$1 AND data->>'key'='completion' AND done_at IS NULL",
                [project.id],
              )
            ).rows[0];
            if (task) await updateRecord(tx, 'tasks', task.id, { done_at: property.acquired_on }, opts);
          }
        }
        await save(property.id, project?.id);
        return property;
      });
    });
  }
  app.post('/api/investor/allocate', (req) => {
    const opts = owner(req);
    return db.transaction(async (tx) => {
      const { line, project, remove } = req.body;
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
      return updateRecord(tx, 'ledger', line, { project_id: remove ? null : project }, opts);
    });
  });
}
