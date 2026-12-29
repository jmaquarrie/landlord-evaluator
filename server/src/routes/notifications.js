// Notification center routes:
//   GET    /api/notifications                time-ordered items needing attention (top = most recent)
//   POST   /api/notifications/dismiss        hide one or more items (does not alter underlying records)
//   POST   /api/notifications/snooze         hide one item until a future date/time; project: true does its whole project
//   POST   /api/notifications/restore        { item_keys } show several again
//   DELETE /api/notifications/dismiss/:key   restore one dismissed item
//   DELETE /api/notifications/dismiss        restore all dismissed items
//   GET    /api/notifications/settings       current user's enabled/disabled item types
//   PUT    /api/notifications/settings       save disabled item types for current user
import { badRequest } from '../domain/errors.js';
import {
  dismissNotifications,
  getNotificationSettings,
  listNotifications,
  restoreNotifications,
  saveNotificationSettings,
  setNotificationUrgent,
  snoozeNotification,
} from '../domain/notifications.js';
import { accessOf } from './records.js';

export default async function notificationRoutes(app, { db }) {
  app.get('/api/notifications', async (req) => {
    const access = accessOf(req);
    return listNotifications(db, {
      access,
      user: req.user || null,
      entityId: req.query.entity_id || null,
      includeDismissed: req.query.include_dismissed === 'true',
      limit: req.query.limit,
    });
  });

  app.post('/api/notifications/dismiss', async (req) => {
    const access = accessOf(req);
    const body = req.body || {};
    const keys = body.item_keys !== undefined ? body.item_keys : body.item_key;
    return dismissNotifications(db, keys, { access, user: req.user || null });
  });

  app.post('/api/notifications/snooze', async (req) => {
    const access = accessOf(req);
    const body = req.body || {};
    return snoozeNotification(db, body.item_key, body.until, {
      access,
      user: req.user || null,
      project: body.project === true,
      itemKeys: Array.isArray(body.item_keys) ? body.item_keys : null,
    });
  });

  app.post('/api/notifications/urgent', async (req) => {
    const access = accessOf(req);
    const body = req.body || {};
    return setNotificationUrgent(db, body.item_key, body.urgent !== false, { access, user: req.user || null });
  });

  app.post('/api/notifications/restore', async (req) => {
    if (!Array.isArray(req.body?.item_keys) || !req.body.item_keys.length) throw badRequest('item_keys is required');
    return restoreNotifications(db, req.body.item_keys.slice(0, 500), { access: accessOf(req), user: req.user || null });
  });

  app.delete('/api/notifications/dismiss', async (req) => {
    const access = accessOf(req);
    return restoreNotifications(db, null, { access, user: req.user || null });
  });

  app.delete('/api/notifications/dismiss/:key', async (req) => {
    const access = accessOf(req);
    return restoreNotifications(db, req.params.key, { access, user: req.user || null });
  });

  app.get('/api/notifications/settings', async (req) => {
    const access = accessOf(req);
    return getNotificationSettings(db, { access, user: req.user || null });
  });

  app.put('/api/notifications/settings', async (req) => {
    const access = accessOf(req);
    return saveNotificationSettings(db, req.body || {}, { access, user: req.user || null });
  });
}
