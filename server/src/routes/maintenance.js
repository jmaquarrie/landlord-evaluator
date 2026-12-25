// Maintenance jobs (domain/maintenance.js): follow a repair from report to paid invoice.
//   GET   /api/maintenance/:projectId   where the job is (anyone who can read the project)
//   POST  /api/maintenance/:projectId   start following a maintenance project (owner)
//   PATCH /api/maintenance/:projectId   { quote, plusVat, invoice, acceptInvoice, paused } (owner, in person)
//   POST  /api/maintenance/run          check every open job now (owner or automation)
import { forbidden, requireOwner } from '../domain/access.js';
import { advanceJobs, editJob, jobStatus, startJob } from '../domain/maintenance.js';
import { newId } from '../domain/ids.js';
import { getRecord } from '../domain/records.js';
import { accessOf, actorOf } from './records.js';

const HOUR = 3600000;

export default async function maintenanceRoutes(app, { db, notify = null, timer = false }) {
  if (timer) {
    // Catches what no request announces: silence worth chasing, and payments arriving in the books.
    const check = () => advanceJobs(db, { notify }).catch((err) => app.log.error(err));
    const every = setInterval(check, HOUR);
    every.unref();
    app.addHook('onClose', () => clearInterval(every));
  }

  const status = async (req) => {
    await getRecord(db, 'projects', req.params.projectId, { access: accessOf(req) });
    const job = await jobStatus(db, req.params.projectId);
    if (accessOf(req).isOwner || !job.following) return job;
    // The inbox and approvals are the owner's: a member sees progress and money, not the emails behind them.
    const plain = (x) => { if (!x) return x; const { emailId: _e, attachmentId: _a, filename: _f, from: _s, approvalId: _p, ...rest } = x; return rest; };
    return { ...job, pending: [], unclear: null, quote: plain(job.quote), accepted: plain(job.accepted), completion: plain(job.completion), invoice: plain(job.invoice) };
  };
  const person = (req) => {
    requireOwner(accessOf(req));
    if (accessOf(req).automation) throw forbidden('A person needs to do this');
  };
  app.get('/api/maintenance/:projectId', status);
  app.post('/api/maintenance/run', async (req) => {
    requireOwner(accessOf(req));
    return advanceJobs(db, { notify });
  });
  app.post('/api/maintenance/:projectId', async (req) => {
    requireOwner(accessOf(req));
    await startJob(db, req.params.projectId, { actor: actorOf(req) });
    await advanceJobs(db, { projectId: req.params.projectId, notify });
    return status(req);
  });
  app.post('/api/maintenance/:projectId/note', async (req) => {
    person(req);
    const project = await getRecord(db, 'projects', req.params.projectId, { access: accessOf(req) });
    const note = String(req.body?.note || '').trim().slice(0, 2000);
    if (note && project.property_id) {
      await db.query(
        "INSERT INTO property_log_entries (id, property_id, entry_type, text, created_by) VALUES ($1,$2,'maintenance',$3,$4)",
        [newId(), project.property_id, `${project.name}: ${note}`.slice(0, 2000), actorOf(req)],
      );
    }
    return { ok: true };
  });
  app.patch('/api/maintenance/:projectId', async (req) => {
    person(req);
    await editJob(db, req.params.projectId, req.body || {}, { actor: actorOf(req) });
    await advanceJobs(db, { projectId: req.params.projectId, notify });
    return status(req);
  });
}
