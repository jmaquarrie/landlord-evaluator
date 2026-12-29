// Which WhatsApp conversations show under the bar. The page holds them all, so a filter answers at once and the counts are right.

/** They wrote last and it isn't put away, so the next move is yours. */
export const needsReply = (t) => t.last_direction === 'in' && t.status !== 'archived';

const SHOW = {
  active: (t) => t.status !== 'archived',
  unread: (t) => t.unread_count > 0,
  replied: (t) => t.status === 'replied',
  archived: (t) => t.status === 'archived',
  all: () => true,
};

export function filterThreads(threads, { show = 'active', replyOnly = false, who = '', property = '', q = '' } = {}) {
  const term = q.trim().toLowerCase();
  return threads.filter((t) => SHOW[show](t)
    && (!replyOnly || needsReply(t))
    && (!who || (who === 'known') === Boolean(t.contact_id))
    && (!property || (property === 'none' ? !t.property_id : t.property_id === property))
    && (!term || [t.thread_phone, t.contact_name, t.sender_name, t.property_name, t.last_message].some((v) => String(v || '').toLowerCase().includes(term))));
}
