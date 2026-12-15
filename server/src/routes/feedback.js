// Feedback export (Settings > Enhancements). Create, edit and delete use the generic
// /api/feedback routes.
//   GET /api/feedback/export?format=md|json&status=open|done|dropped
import { requireOwner } from '../domain/access.js';
import { badRequest } from '../domain/errors.js';
import { FEEDBACK_STATUSES } from '../domain/resources.js';
import { feedbackJson, feedbackMarkdown, listFeedback } from '../domain/feedback.js';
import { accessOf } from './records.js';

export default async function feedbackRoutes(app, { db }) {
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
