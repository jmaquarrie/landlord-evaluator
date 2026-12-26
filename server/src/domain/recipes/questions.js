// What a recipe asks the owner: "Ask me to choose", and one approval for an email that goes to everyone in a list.
import { getByPath, resolveTemplates } from './validation.js';
import { COVERS, asksEachTime, emailFingerprint, finishedEmail, mayUseSaved, messageHash, savedApproval } from './emailApprovals.js';
import { createApproval } from '../approvals.js';
import { badRequest } from '../errors.js';

const DAY = 86400000;
const MAX_OPTIONS = 60;
const stop = (message) => Object.assign(badRequest(message), { noRetry: true });
const words = (o) => String(typeof o === 'object' && o ? o.label || o.name || o.item?.name || o.company || o.title || o.email || '' : o ?? '').slice(0, 200);
const listOf = (value, ctx) => {
  const given = typeof value === 'string' && !value.includes('{{') ? getByPath(ctx, value) ?? value.split('\n').map((l) => l.trim()).filter(Boolean) : resolveTemplates(value, ctx);
  return Array.isArray(given) ? given : [];
};

/** The choices as shown, each with a short key so it fits a phone button, and the whole thing chosen kept beside it. */
export function choicesFor(raw, ctx) {
  const list = listOf(raw.options ?? [], ctx).filter((o) => o !== null && o !== undefined && o !== '');
  if (list.length > MAX_OPTIONS) throw stop(`There are ${list.length} to choose from. Use up to ${MAX_OPTIONS}.`);
  return list.map((value, i) => {
    const label = raw.optionLabel ? String(resolveTemplates(String(raw.optionLabel), { ...ctx, item: value, option: value })).trim() : '';
    return { key: String(i + 1), label: (label || words(value) || `Option ${i + 1}`).slice(0, 300), value };
  });
}

export const remindDays = (cfg) => { const n = Number(cfg.remindEveryDays ?? 7); return Number.isFinite(n) && n > 0 ? n : 0; };

/** Puts the question to the owner. It stays open until it is answered, unless it was given a time limit. */
export async function askToChoose(db, { run, stepRun, step, cfg, ctx, providers, now, baseUrl, signedLinks }) {
  const choices = choicesFor(step.config || {}, ctx);
  const allowText = cfg.allowText === true || !(step.config || {}).options;
  if (!choices.length && !allowText) throw stop('There was nothing to choose from.');
  const title = String(cfg.title || step.name || 'Choose one').slice(0, 200);
  const hours = Number(cfg.expiresInHours) || 0;
  const options = choices.map(({ key, label }) => ({ key, label }));
  const approval = await createApproval(db, {
    kind: 'recipe', title, summary: cfg.summary || '',
    payload: { runId: run.id, stepRunId: stepRun.id, stepId: stepRun.step_id, mustChoose: true, allowText, options },
    record_type: 'recipe_run', record_id: run.id, executor: 'nectaros', dedupe_key: `recipe-question:${stepRun.id}`,
    // No limit unless one is set: a question that quietly closed itself would lose the run.
    ...(hours ? { expiresAt: new Date(now.getTime() + hours * 3600000).toISOString() } : { expiresInDays: 0 }),
  }, { actor: 'engine' });
  const links = options.length ? await signedLinks(approval.id, { choices: options.slice(0, 8), hours: hours || 60 * 24 }) : [];
  const url = baseUrl ? `${baseUrl}/#/recipes/runs/${run.id}` : null;
  await providers.notify.push({ title, message: cfg.summary || 'A recipe needs your answer.', priority: 'high', actions: links, approvalId: approval.id, url, runId: run.id, stepRunId: stepRun.id });
  const days = remindDays(cfg);
  return {
    approval,
    waitingFor: { approvalId: approval.id, question: true, choices, title, summary: cfg.summary || '', ...(days ? { remindEveryDays: days, remindAt: new Date(now.getTime() + days * DAY).toISOString() } : {}) },
    aliveUntil: hours ? new Date(now.getTime() + hours * 3600000) : new Date(now.getTime() + Math.max(90, days * 2) * DAY),
  };
}

/** What the owner's answer gives to later steps. */
export function answerOf(waitingFor, payload) {
  const picked = (waitingFor.choices || []).find((c) => c.key === String(payload?.choice ?? ''));
  const text = String(payload?.text ?? '').trim();
  return { approved: true, decision: 'approve', choice: picked ? picked.value : null, label: picked?.label || text || null, text: text || null };
}

/** Questions still waiting are brought up again. The run is kept open for as long as the question is. */
export async function remindQuestions(db, { providers, now, baseUrl, keepAlive }) {
  const { rows } = await db.query(
    `SELECT s.*, r.parent_run_id, r.expires_at, r.item_label FROM recipe_step_runs s JOIN recipe_runs r ON r.id = s.run_id JOIN approvals a ON a.id = s.waiting_for->>'approvalId'
     WHERE s.status = 'waiting' AND s.waiting_for ? 'remindAt' AND r.status = 'awaiting_approval' AND NOT r.dry_run AND a.status = 'pending'
       AND (s.waiting_for->>'remindAt')::timestamptz <= $1 LIMIT 50`, [now.toISOString()]);
  for (const s of rows) {
    const wf = s.waiting_for;
    const next = new Date(now.getTime() + wf.remindEveryDays * DAY);
    const { rowCount } = await db.query("UPDATE recipe_step_runs SET waiting_for = jsonb_set(waiting_for, '{remindAt}', to_jsonb($2::text)), updated_at = $3 WHERE id = $1 AND waiting_for->>'remindAt' = $4",
      [s.id, next.toISOString(), now.toISOString(), wf.remindAt]);
    if (!rowCount) continue;
    await keepAlive({ id: s.run_id, parent_run_id: s.parent_run_id }, new Date(now.getTime() + Math.max(90, wf.remindEveryDays * 2) * DAY));
    await providers.notify.push({ title: `Still waiting: ${wf.title}`, message: wf.summary || 'A recipe needs your answer.', priority: 'high', actions: [], approvalId: wf.approvalId,
      url: baseUrl ? `${baseUrl}/#/recipes/runs/${s.run_id}` : null, runId: s.run_id, stepRunId: s.id });
  }
  return rows.length;
}

/**
 * The approval before an email step. Everyone in the list is asked about together, with each finished message there to
 * read, and an approval already given for the same wording is used rather than asked for again.
 * Returns { done }, { refused }, { approval }, or null to ask the ordinary way.
 */
export async function askAboutEmail(db, { run, stepRun, steps, ask, ctx, now, hours }) {
  const step = steps.find((s) => s.id === ask.config?.approves);
  if (!step) return null;
  const message = finishedEmail(step, ctx);
  const mine = messageHash(message);
  const saved = mayUseSaved(run, stepRun) ? await savedApproval(db, { recipeId: run.recipe_id, steps, step }) : null;
  if (saved && !run.dry_run) return { done: { approved: true, decision: 'approve', choice: null, selected: null, saved: true, email: { step: step.id, by: saved.approved_by } } };

  const why = asksEachTime(steps, step);
  const canSave = !why && !run.context?.list?.unseen && !run.dry_run;
  const standing = canSave ? { recipeId: run.recipe_id, stepId: step.id, fingerprint: emailFingerprint(steps, step) } : null;
  const entry = (r, c) => ({ key: r.id, name: r.item_label || '', ...finishedEmail(step, c) });
  let messages = [entry(run, ctx)];
  // Together only when every message can be finished now: nothing in it waits for that person's own branch.
  const alone = why || /\{\{\s*steps\./.test(JSON.stringify([step.config?.to, step.config?.subject, step.config?.body, step.config?.message]));
  const group = !alone && run.parent_step_run_id && Number(stepRun.pass || 1) === 1 ? `recipe-emails:${run.parent_step_run_id}:${ask.id}` : null;
  if (group) {
    const earlier = (await db.query('SELECT * FROM approvals WHERE dedupe_key = $1 ORDER BY created_at DESC LIMIT 1', [group])).rows[0];
    if (earlier) {
      const shown = (earlier.payload?.messages || []).find((m) => m.key === run.id);
      if (shown && messageHash(shown) === mine) {
        if (earlier.status === 'pending') return { approval: earlier, hash: mine };
        if ((earlier.payload?.skip || []).includes(run.id) || ['rejected', 'expired'].includes(earlier.status)) return { refused: earlier.status === 'expired' ? 'expired' : 'rejected' };
        return { done: { approved: true, decision: 'approve', choice: null, selected: null, email: { step: step.id, hash: mine, by: earlier.decided_by } } };
      }
    } else {
      const { rows } = await db.query('SELECT * FROM recipe_runs WHERE parent_step_run_id = $1 ORDER BY (context->\'list\'->>\'index\')::int', [run.parent_step_run_id]);
      messages = rows.map((r) => entry(r, { ...ctx, ...r.context, inputs: r.inputs || {}, item: r.context?.item, contact: r.context?.contact || r.context?.item }));
    }
  }
  const make = (list, key) => {
    const one = list.length === 1;
    const m = list[0];
    return {
      kind: 'recipe', title: one ? `Email ${m.name || m.to.join(', ')}` : `Email ${list.length} people: ${step.name || m.subject}`,
      summary: [one ? (m.name ? `To: ${m.to.join(', ')}` : null) : `To:\n${list.map((x) => `${x.name ? `${x.name}, ` : ''}${x.to.join(', ') || 'no email address'}`).join('\n')}`,
        standing ? COVERS : null, `${m.subject}\n\n${m.body}`, one ? null : 'This is the first person’s. Open it to read the others.'].filter(Boolean).join('\n\n'),
      payload: { action: 'approve_emails', runId: run.id, stepRunId: stepRun.id, stepId: ask.id, messages: list, ...(standing ? { standing } : { asksBecause: run.dry_run ? 'This is a dry run, so nothing is sent.' : why || 'These people were found online by the recipe, so you check them each time.' }) },
      record_type: 'recipe_run', record_id: key ? run.parent_run_id : run.id, executor: 'nectaros', dedupe_key: key || `recipe-approval:${stepRun.id}`,
      expiresAt: new Date(now.getTime() + hours * 3600000).toISOString(),
    };
  };
  // A very long list of very long emails is asked about one person at a time.
  const together = messages.length > 1 && JSON.stringify(messages).length < 150000;
  const approval = await createApproval(db, together ? make(messages, group) : make([entry(run, ctx)], null), { actor: 'engine' });
  return { approval, hash: mine, fresh: true };
}
