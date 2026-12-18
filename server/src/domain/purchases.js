// Owner-confirmed hand-offs between the prospect list, a project and a property.
// The caller owns the transaction. Lock the deal before creating any records.
import { badRequest, conflict } from './errors.js';
import { createRecord, getRecord, updateRecord, ownerOn } from './records.js';
import { projectFromTemplate } from './projects.js';
import { today } from './ids.js';
import { buyerFor } from './investor.js';
import { analyseDeal } from '../../../src/lib/analyse.js';
import { forBuyer } from '../../../src/lib/investor.js';
import { DEFAULT_ASSUMPTIONS, DEFAULT_BUY_BOX, mergeAssumptions, nextMilestone } from '../../../src/lib/defaults.js';
import { same } from '../../../src/state/changes.js';

function isDate(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}

async function saveDeal(tx, d, changes, event, opts) {
  const settings = (await tx.query("SELECT value FROM app_state WHERE key='settings'")).rows[0]?.value;
  const stage = event ? nextMilestone(d, settings, event) : d.stage;
  const data = { ...d.data, stage };
  if (stage !== d.stage)
    data.decisions = [
      ...(data.decisions || []),
      {
        at: new Date().toISOString(),
        from: d.stage,
        to: stage,
        reason: 'Project ' + event,
      },
    ];
  if (changes.property_id) data.propertyId = changes.property_id;
  if (changes.projectId) data.projectId = changes.projectId;
  const { projectId, ...columns } = changes;
  return updateRecord(tx, 'deals', d.id, { ...columns, data, stage }, opts);
}

async function checkProperty(tx, property, entityId) {
  if (
    property.entity_id !== entityId ||
    property.status === 'sold' ||
    !isDate(property.acquired_on) ||
    property.acquired_on > today() ||
    !(property.purchase_price > 0)
  )
    throw badRequest('Confirm a completed purchase date, paid price and the same buyer on this property first.');
  if ((await ownerOn(tx, property.id, property.acquired_on)) !== entityId)
    throw badRequest('The buyer did not own the property on the purchase date.');
}

async function addLink(tx, member, type, id, opts) {
  const { contact_id, role } = member;
  const exists = await tx.query(
    `SELECT id FROM record_links WHERE contact_id=$1 AND role IS NOT DISTINCT FROM $2
    AND record_type=$3 AND record_id=$4 LIMIT 1`,
    [contact_id, role, type, id],
  );
  if (!exists.rows.length)
    await createRecord(tx, 'record-links', { contact_id, role, record_type: type, record_id: id }, opts);
}

async function finishPurchase(tx, project, property, opts) {
  if (!project) return;
  if (!project.property_id)
    await updateRecord(tx, 'projects', project.id, { property_id: property.id }, { ...opts, purchase: true });
  const team = (
    await tx.query(
      `SELECT contact_id,role FROM record_links
    WHERE record_type='project' AND record_id=$1`,
      [project.id],
    )
  ).rows;
  for (const member of team) await addLink(tx, member, 'property', property.id, opts);
  const tasks = await tx.query(
    `SELECT id FROM tasks WHERE project_id=$1
    AND data->>'key'='completion' AND done_at IS NULL`,
    [project.id],
  );
  for (const task of tasks.rows) await updateRecord(tx, 'tasks', task.id, { done_at: property.acquired_on }, opts);
}

async function snapshot(tx, d, entityId, expected) {
  const state = Object.fromEntries(
    (await tx.query("SELECT key,value FROM app_state WHERE key IN ('assumptions','buyBox')")).rows.map((r) => [
      r.key,
      r.value,
    ]),
  );
  const deal = { ...d.data, id: d.id, stage: d.stage };
  const buyer = await buyerFor(tx, entityId);
  const assumptions = mergeAssumptions(DEFAULT_ASSUMPTIONS, state.assumptions);
  const buyBox = { ...DEFAULT_BUY_BOX, ...state.buyBox };
  const { inputs, brr, monthly, maxOffer, score, A, needsAppraisal } = analyseDeal(forBuyer(deal, buyer), assumptions, buyBox);
  if (needsAppraisal) throw badRequest('Complete the deal appraisal before starting the purchase.');
  // The caller can check a preview, but cannot supply a different appraisal.
  if (expected?.deal) {
    const preview = analyseDeal(
      forBuyer(expected.deal, buyer),
      mergeAssumptions(DEFAULT_ASSUMPTIONS, expected.assumptions),
      { ...DEFAULT_BUY_BOX, ...expected.buyBox },
    );
    if (
      expected.deal.id !== deal.id ||
      !same(preview.inputs, inputs) ||
      !same(preview.A, A) ||
      !same(preview.brr, brr) ||
      (expected.buyBox && !same(expected.buyBox, buyBox))
    )
      throw conflict('The deal or assumptions changed. Reopen the purchase form to check the figures.');
  }
  if (!(inputs.purchasePrice > 0) || inputs.refurbCost < 0 || !Number.isFinite(brr.cashIn) || brr.cashIn < 0)
    throw badRequest('Check the purchase price, works estimate and funding assumptions.');
  // Never store names, other income, free-form owner notes or unrelated overrides on shared projects.
  const safe = Object.fromEntries(
    Object.entries(DEFAULT_ASSUMPTIONS).map(([group, defaults]) => [
      group,
      Object.fromEntries(
        Object.keys(defaults)
          .filter((key) => key !== 'owners')
          .map((key) => [key, A[group]?.[key]])
          .filter(([, value]) => ['boolean', 'string', 'number'].includes(typeof value)),
      ),
    ]),
  );
  const missing = ['rent', 'arv'].filter((key) => !(inputs[key] > 0));
  return {
    on: today(),
    inputs: { ...inputs, floorArea: deal.floorArea },
    brr,
    missing,
    monthly: missing.length ? null : monthly,
    maxOffer: missing.length ? null : maxOffer,
    score: missing.length ? null : score,
    assumptions: safe,
    buyBox,
  };
}

export async function purchase(tx, action, body, opts) {
  const id = body.deal_id || body.dealId;
  const entityId = body.entity_id || body.property?.entity_id;
  if (!id || !entityId || (body.property && body.property.entity_id !== entityId))
    throw badRequest('Choose one deal and one buyer.');
  const d = (await tx.query('SELECT * FROM deals WHERE id=$1 FOR UPDATE', [id])).rows[0];
  if (!d) throw badRequest('Wait for the deal to sync before continuing.');
  if (d.data.sample || d.stage === 'Dropped') throw badRequest('Choose a live deal first.');
  const entity = await getRecord(tx, 'entities', entityId, opts);
  if (entity.archived_at || (d.entity_id && d.entity_id !== entityId))
    throw badRequest('Choose the active buyer linked to this deal.');
  const projects = (await tx.query('SELECT * FROM projects WHERE deal_id=$1 FOR UPDATE', [id])).rows;
  const project = projects[0];
  if (
    projects.length > 1 ||
    (project && project.entity_id !== entityId) ||
    [body.projectId, d.data.projectId].some((p) => p && p !== project?.id)
  )
    throw badRequest('Check the project and its buyer before continuing.');
  const links = new Set([d.property_id, d.data.propertyId, project?.property_id].filter(Boolean));
  if (links.size > 1 || (links.size && !links.has(body.property_id)))
    throw conflict('This deal already has a property. Refresh to check its links.');
  let property = null;
  if (body.property_id) {
    if (body.property) throw badRequest('Choose an existing property or add one.');
    await tx.query('SELECT id FROM properties WHERE id=$1 FOR UPDATE', [body.property_id]);
    property = await getRecord(tx, 'properties', body.property_id, opts);
    await checkProperty(tx, property, entityId);
    const other = await tx.query(
      `SELECT id FROM deals WHERE id<>$1 AND (property_id=$2 OR data->>'propertyId'=$2)
      UNION SELECT deal_id FROM projects WHERE deal_id<>$1 AND property_id=$2`,
      [id, property.id],
    );
    if (other.rows.length) throw conflict('This property already has another purchase deal.');
  }
  if (action === 'start') {
    if (project) throw conflict('This deal already has a project. Refresh to open it.');
    if (!body.name?.trim() || (body.start_on !== undefined && !isDate(body.start_on)))
      throw badRequest('Give the project a name and a valid start date.');
    const baseline = await snapshot(tx, d, entityId, body.investment);
    const result = await projectFromTemplate(
      tx,
      {
        name: body.name.trim(),
        entity_id: entityId,
        deal_id: id,
        property_id: property?.id,
        template_id: body.template_id,
        start_on: body.start_on,
        data: { baseline },
      },
      { ...opts, purchase: true },
    );
    const projectId = result.project.id;
    for (const [role, contact_id] of Object.entries(body.team || {})) {
      if (!contact_id) continue;
      const tasks = result.tasks.filter((t) => t.data?.owner === role);
      if (
        !tasks.length ||
        typeof contact_id !== 'string' ||
        (await getRecord(tx, 'contacts', contact_id, opts)).deleted_at
      )
        throw badRequest('Choose an active contact for each assigned role.');
      for (const task of tasks) await updateRecord(tx, 'tasks', task.id, { owner_contact_id: contact_id }, opts);
      await addLink(tx, { contact_id, role }, 'project', projectId, opts);
      await addLink(tx, { contact_id, role }, 'deal', id, opts);
    }
    if (baseline.inputs.refurbCost > 0)
      await createRecord(
        tx,
        'project-budget',
        {
          project_id: projectId,
          category: 'Works',
          description: 'Original refurb estimate',
          amount: baseline.inputs.refurbCost,
        },
        opts,
      );
    if (property) await finishPurchase(tx, result.project, property, opts);
    await saveDeal(
      tx,
      d,
      { entity_id: entityId, property_id: property?.id || null, projectId },
      property && 'completion',
      opts,
    );
    result.tasks = (await tx.query('SELECT * FROM tasks WHERE project_id=$1 ORDER BY due_on,id', [projectId])).rows;
    return result;
  }
  if (links.size && (!project || project.property_id)) throw conflict('This purchase is already linked.');
  if (!property) {
    const values = body.property;
    if (
      !values?.name?.trim() ||
      !isDate(values.acquired_on) ||
      values.acquired_on > today() ||
      !Number.isFinite(values.purchase_price) ||
      values.purchase_price <= 0 ||
      values.status === 'sold'
    )
      throw badRequest('Enter the name, actual completion date and paid price. Future purchases stay in Projects.');
    property = await createRecord(tx, 'properties', values, opts);
  }
  await finishPurchase(tx, project, property, opts);
  await saveDeal(tx, d, { entity_id: entityId, property_id: property.id, projectId: project?.id }, 'completion', opts);
  return property;
}

// Only an owner's explicit task completion advances the linked deal. Reopening
// a task never silently rewinds a later purchase milestone.
export async function updateProjectTask(tx, id, patch, opts) {
  const before = await getRecord(tx, 'tasks', id, opts);
  const key = before.data?.key;
  const event = key === 'completion' ? 'completion' : ['refi-complete', 'refi'].includes(key) ? 'refinance' : null;
  if (!opts.access.isOwner || opts.access.automation || !event || before.done_at || !patch.done_at)
    return updateRecord(tx, 'tasks', id, patch, opts);
  const d = (
    await tx.query(
      `SELECT d.* FROM deals d JOIN projects p ON p.deal_id=d.id
    WHERE p.id=$1 AND p.entity_id=d.entity_id FOR UPDATE OF d`,
      [before.project_id],
    )
  ).rows[0];
  const task = await updateRecord(tx, 'tasks', id, patch, opts);
  if (d && task.project_id === before.project_id && String(patch.done_at).slice(0, 10) <= today())
    await saveDeal(tx, d, {}, event, opts);
  return task;
}
