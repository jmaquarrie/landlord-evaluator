// Feedback export (Settings > Enhancements). Create, edit and delete use the generic
// /api/feedback routes.
//   GET /api/feedback/export?format=md|json&status=open|done|dropped
import { requireOwner } from '../domain/access.js';
import { badRequest } from '../domain/errors.js';
import { FEEDBACK_STATUSES } from '../domain/resources.js';
import { feedbackJson, feedbackMarkdown, listFeedback } from '../domain/feedback.js';
import { audit } from '../domain/audit.js';
import { accessOf, actorOf } from './records.js';

import {feedbackRefs} from '../../../src/lib/feedbackRefs.js';

export default async function feedbackRoutes(app, { db }) {
  // Read only PR metadata from this repository. No feedback content leaves the installation.
  let cached;
  app.get('/api/feedback/releases/open', async req=>{
    requireOwner(accessOf(req));
    const token=process.env.FEEDBACK_GITHUB_TOKEN;
    if(process.env.FEEDBACK_RELEASE_SYNC!=='true'||!token)return {pulls:[]};
    if(cached && cached.until>Date.now())return cached.result;
    try{
      const response=await fetch('https://api.github.com/repos/jmaquarrie/landlord-evaluator/pulls?state=open&per_page=100&sort=updated',{
        headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(6000)
      });
      if(!response.ok)return {unavailable:true};
      const pulls=(await response.json()).flatMap(pr=>{
        try{
          const feedback=feedbackRefs(pr);
          return feedback.length?[{number:pr.number,revision:pr.head.sha.slice(0,7),feedback}]:[];
        }catch{return [];}
      });
      cached={result:{pulls},until:Date.now()+55000};
      return cached.result;
    }catch{return {unavailable:true};}
  });
  // Close only the open rows the owner saw. A later note or a concurrent
  // dismissal must not be overwritten by an older confirmation.
  app.post('/api/feedback/complete', async (req) => {
    requireOwner(accessOf(req));
    const { ids, stage } = req.body || {};
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => typeof id !== 'string' || !id)) {
      throw badRequest('Choose the open enhancements to mark as done.');
    }
    return db.transaction(async (tx) => {
      if (stage==='uat' || stage==='finish') {
        const ready = stage==='uat';
        if (!ready) {
          const batch = (await tx.query("SELECT id,uat_result FROM feedback WHERE status='uat' FOR UPDATE")).rows;
          if (!batch.length || batch.some(r=>r.uat_result!=='pass' || !ids.includes(r.id))) throw badRequest('Pass all UAT items first, then refresh.');
        }
        const {rows}=await tx.query(ready
          ? "UPDATE feedback SET status='uat',uat_result=NULL,updated_at=now() WHERE id=ANY($1::text[]) AND status='open' RETURNING id"
          : "UPDATE feedback SET status='done',updated_at=now() WHERE id=ANY($1::text[]) AND status='uat' AND uat_result='pass' RETURNING id",[ids]);
        await audit(tx,{actor:actorOf(req),action:'update',recordType:'feedback',recordId:'bulk',after:{stage,ids:rows.map(r=>r.id)}});
        return {completed:rows.length};
      }
      const { rows } = await tx.query(
        "UPDATE feedback SET status = 'done', updated_at = now() WHERE id = ANY($1::text[]) AND status = 'open' RETURNING id",
        [ids],
      );
      if (rows.length) await audit(tx, {
        actor: actorOf(req), action: 'update', recordType: 'feedback', recordId: 'bulk',
        before: { status: 'open' }, after: { status: 'done', ids: rows.map((r) => r.id) },
      });
      return { completed: rows.length };
    });
  });

  app.get('/api/feedback/export', async (req, reply) => {
    requireOwner(accessOf(req));
    const { format = 'md', status } = req.query;
    if (status && !FEEDBACK_STATUSES.includes(status)) throw badRequest(`status must be one of ${FEEDBACK_STATUSES.join(', ')}`);
    if (!['md', 'json'].includes(format)) throw badRequest('format must be md or json');
    const rows = await listFeedback(db, { status });
    if (format === 'json') return feedbackJson(rows);
    reply.header('content-type', 'text/markdown; charset=utf-8');
    return feedbackMarkdown(rows);
  });
}
