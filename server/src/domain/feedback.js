// Feedback left on screens in the app, exported as one file for an AI agent to work from.
// The Markdown groups items by screen; each item keeps a stable id (F-12) so the agent and the
// owner can refer to it, and the screen's address maps to a route in src/App.jsx.

const STATUS_ORDER = { uat: 0.5, open: 0, done: 1, dropped: 2 };

export const feedbackId = (row) => `F-${row.number}`;

export async function listFeedback(db, { status } = {}) {
  const where = status ? 'WHERE status = $1' : '';
  const { rows } = await db.query(`SELECT * FROM feedback ${where} ORDER BY number`, status ? [status] : []);
  return rows;
}

const isoDate = (v) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

/** One JSON document: what an agent needs and nothing else. */
export function feedbackJson(rows, now = new Date()) {
  return {
    app: 'NectarOS',
    exported_at: now.toISOString(),
    items: rows.map((r) => ({
      id: feedbackId(r),
      status: r.status,
      page: r.page,
      page_title: r.page_title || null,
      context: r.context || null,
      route: r.route || null,
      created: isoDate(r.created_at),
      updated: isoDate(r.updated_at),
      text: r.body, uat_result:r.uat_result, uat_comment:r.uat_comment,
    })),
  };
}

/** Markdown grouped by screen, open items first within each screen. */
export function feedbackMarkdown(rows, now = new Date()) {
  const counts = rows.reduce((c, r) => ({ ...c, [r.status]: (c[r.status] || 0) + 1 }), {});
  const lines = [
    '# NectarOS enhancements',
    '',
    `Exported ${now.toISOString().slice(0, 16).replace('T', ' ')} UTC. ${rows.length} item${rows.length === 1 ? '' : 's'}: ${['open', 'done', 'dropped', 'uat'].map((s) => `${counts[s] || 0} ${s}`).join(', ')}.`,
    '',
    'Each item is a change the owner asked for, written on the screen it is about.',
    '`Page` is the app route with record ids replaced by `:id` (routes are in `src/App.jsx`); `On` is the exact address and heading at the time.',
    'Review open items and failed UAT checks. The owner records test results in the app.',
  ];
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.page)) groups.set(r.page, []);
    groups.get(r.page).push(r);
  }
  const pages = [...groups.keys()].sort((a, b) => a.localeCompare(b));
  for (const page of pages) {
    const items = groups.get(page).sort((a, b) => (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || a.number - b.number);
    const title = items.find((r) => r.page_title)?.page_title;
    lines.push('', `## ${title ? `${title} — ` : ''}\`${page}\``);
    for (const r of items) {
      const on = [r.context, r.route && r.route !== page ? `\`${r.route}\`` : null].filter(Boolean).join(' at ');
      lines.push('', `### ${feedbackId(r)} · ${r.status} · ${isoDate(r.created_at)}${on ? ` · On: ${on}` : ''}`, '', String(r.body).trim());
      if (r.uat_result || r.uat_comment || r.status==='uat') lines.push('', 'UAT · '+(r.uat_result || 'pending'),r.uat_comment || '');
    }
  }
  if (!rows.length) lines.push('', '_No feedback yet._');
  return `${lines.join('\n')}\n`;
}
