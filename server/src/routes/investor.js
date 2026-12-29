import { operations } from '../domain/operations.js';
import { operatingFields } from '../../../src/lib/propertyOperations.js';
import { audit } from '../domain/audit.js';
import { modelPurchases } from '../domain/purchaseModel.js';
import { forbidden, requireOwner } from '../domain/access.js';
import { getRecord, updateRecord } from '../domain/records.js';
import { purchase } from '../domain/purchases.js';
import { badRequest } from '../domain/errors.js';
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
    return modelPurchases(db,req.body);
  });
  app.get('/api/investor/search', (req) => {
    owner(req);
    return investorSearch(db, req.query.q);
  });
  app.get('/api/investor/operations/:id', (req) => {
    owner(req);
    return operations(db, req.params.id);
  });
  app.put('/api/investor/operations/:id', async (req) => {
    person(req);
    const { scope, fields, previous } = req.body || {};
    const home = await getRecord(db, 'properties', req.params.id);
    if (!['account','entity','property'].includes(scope) || !fields) throw badRequest('Choose a profile.');
    const key = scope === 'account' ? scope : scope + ':' + (scope === 'entity' ? home.entity_id : home.id);
    const clean = {};
    for (const [name,label,min=0,max=100000000] of operatingFields) {
      const n = fields[name];
      if (n == null || n === '') continue;
      if (!Number.isFinite(n) || n<min || n>max || (min===1 && !Number.isInteger(n))) throw badRequest('Check '+label);
      clean[name] = n;
    }
    if (typeof fields.track === 'boolean') clean.track = fields.track;
    if (fields.agent) clean.agent = (await getRecord(db,'contacts',fields.agent)).id;
    return db.transaction(async tx => {
      const row = (await tx.query("SELECT value FROM settings WHERE key='property_operations' AND effective_from='1900-01-01' FOR UPDATE")).rows[0];
      const before = row.value[key] || {};
      if (JSON.stringify(before)!==JSON.stringify(previous)) throw badRequest('Profile changed. Refresh and try again.');
      await tx.query("UPDATE settings SET value=$1,updated_at=now() WHERE key='property_operations' AND effective_from='1900-01-01'",[JSON.stringify({...row.value,[key]:clean})]);
      await audit(tx,{actor:req.access.actor,action:'update',recordType:'settings',recordId:'property_operations:'+key,before,after:clean});
      return clean;
    });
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
