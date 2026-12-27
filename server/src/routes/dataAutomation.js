import { accessOf, actorOf } from './records.js';
import { badRequest } from '../domain/errors.js';
import { calendarDay } from '../../../src/lib/calendar.js';
import { resolveAiForFunction } from '../domain/hermes.js';
import { chatJson } from '../domain/ai.js';
import { fieldsFor, belongs } from '../../../src/lib/dataAutomation.js';
import { ENROL_RECORD_BY_KEY, ENROL_OPERATORS, getFieldValue } from '../../../src/lib/recipeEnrolment.js';
import { profiles } from '../domain/dataProfiles.js';
import { setting } from '../domain/settings.js';
import { listRows, refreshLists, rulesOf, saveRule, removeRule, runPlaybook, validateRule } from '../domain/dataRules.js';
import { mergeDuplicates, configureChecks, quality, applyQuality, undoChange } from '../domain/dataQuality.js';

const base = '/api/data-automation';
const supported = (type) => {
  if (!Object.hasOwn(ENROL_RECORD_BY_KEY, type)) throw badRequest('Choose a record type.');
  return type;
};

export function dataRoutes(app, { db, personOnly, env, askAi, fetchImpl }) {
  app.get(base, async (req) => {
    personOnly(req);
    const rules = await rulesOf(db);
    const recipes = (
      await db.query(`SELECT r.id,r.name,r.enabled,r.agent_key_id IS NULL AND r.enabled AS available,
      count(x.id)::int AS runs, count(x.id) FILTER(WHERE x.status='completed')::int AS completed,
      count(x.id) FILTER(WHERE x.status IN ('expired','failed'))::int AS failed,
      count(x.id) FILTER(WHERE x.status='awaiting_approval')::int AS pending
      FROM recipes r LEFT JOIN recipe_runs x ON x.recipe_id=r.id AND NOT x.dry_run AND x.parent_run_id IS NULL
      WHERE NOT r.is_example AND NOT r.is_one_shot GROUP BY r.id ORDER BY r.name`)
    ).rows;
    const templates = (
      await db.query("SELECT id,name,version FROM templates WHERE kind='project' ORDER BY name,version DESC")
    ).rows;
    const history = (await db.query('SELECT * FROM data_changes ORDER BY changed_at DESC LIMIT 100')).rows;
    const totals = (
      await db.query(`SELECT (SELECT count(*)::int FROM bank_transactions WHERE coalesce(unexplained_amount,0)<>0) AS unmatched,
      (SELECT count(*)::int FROM compliance_items WHERE next_due<current_date) AS overdue,
      (SELECT count(*)::int FROM data_changes WHERE changed_at >= now()-interval '24 hours') AS changes`)
    ).rows[0];
    return { rules, templates, recipes, history, totals };
  });
  app.get(base + '/quality', async (req) => {
    personOnly(req);
    return quality(db);
  });
  app.get(base + '/records', async (req) => {
    personOnly(req);
    const type = supported(req.query.type),
      id = req.query.id;
    const rules = await rulesOf(db);
    const records = await profiles(db, type, rules, calendarDay(new Date()));
    const lists = rules.filter((r) => r.kind === 'list' && r.record_type === type);
    const rows = [];
    for (const r of records.values()) {
      if (id && id !== r.id) continue;
      rows.push({
        id: r.id,
        label: r.label,
        metrics: r.metrics,
        reasons: r.reasons,
        lists: lists.filter((l) => belongs(l.spec, r)).map((l) => l.id),
      });
    }
    const runs = id
      ? (
          await db.query(
            `SELECT x.id,r.name,x.status,x.started_at,min(s.wake_at) AS next_at FROM recipe_runs x
       JOIN recipes r ON r.id=x.recipe_id LEFT JOIN recipe_step_runs s ON s.run_id=x.id AND s.status IN ('pending','waiting')
       WHERE x.record_type=$1 AND x.record_id=$2 AND NOT x.dry_run GROUP BY x.id,r.name ORDER BY x.started_at DESC LIMIT 30`,
            [type, id],
          )
        ).rows
      : [];
    const history = id
      ? (
          await db.query(
            'SELECT * FROM data_changes WHERE record_type=$1 AND record_id=$2 ORDER BY changed_at DESC LIMIT 100',
            [type, id],
          )
        ).rows
      : [];
    return { rows, runs, history };
  });
  app.post(base + '/preview', async (req) => {
    personOnly(req);
    const rules = await rulesOf(db);
    const def = await validateRule(db, req.body, rules);
    const records = await profiles(db, def.record_type, rules, calendarDay(new Date()));
    const matched = [...records.values()].filter((r) => belongs(def.spec, r));
    return {
      count: matched.length,
      sample: matched
        .slice(0, 20)
        .map((r) => ({ id: r.id, name: r.label, values: def.spec.conditions.map((c) => getFieldValue(r, c.field)) })),
    };
  });
  app.post(base + '/draft', async (req) => {
    personOnly(req);
    const type = supported(req.body?.type);
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt || prompt.length > 1200) throw badRequest('Describe a list in up to 1,200 characters.');
    const ai = await resolveAiForFunction(db, 'recipes_builder', { fallbackAi: askAi, env });
    if (!ai?.url || !ai?.model) throw badRequest('Choose a recipe builder agent in Settings › AI and Hermes.');
    const rules = await rulesOf(db);
    const draft = await chatJson({
      db,
      ai,
      actor: actorOf(req),
      fetchImpl,
      job: 'recipe_draft',
      maxTokens: 650,
      system:
        'Draft a list for ' +
        type +
        '. Return JSON {name,match:"all"|"any",conditions:[{field,op,value}],exclusions:[]}. Use only supplied fields and comparisons. Use percentage points and days. Return {} if unavailable.',
      user: JSON.stringify({
        prompt,
        fields: fieldsFor(type, rules).map((f) => [f.key, f.label]),
        operators: ENROL_OPERATORS.filter((o) => !o.changeOnly).map((o) => o.key),
      }),
    });
    return validateRule(
      db,
      {
        kind: 'list',
        record_type: type,
        name: draft?.name,
        spec: { conditions: draft?.conditions, match: draft?.match, exclusions: draft?.exclusions },
      },
      rules,
    );
  });
  app.post(base + '/rules', (req) => {
    personOnly(req);
    return db.transaction((tx) => saveRule(tx, req.body, actorOf(req)));
  });
  app.get(base + '/lists/:id', (req) => {
    personOnly(req);
    return listRows(db, req.params.id);
  });
  // The same check that runs every minute, so a list that starts recipes starts them now.
  app.post(base + '/refresh', async (req) => {
    personOnly(req);
    if ((await setting(db, 'recipe_kill_switch'))?.enabled) throw badRequest('Recipes are paused, so lists are not being checked. Turn recipes back on first.');
    return { started: await refreshLists(db, new Date(), { force: true }) };
  });
  app.delete(base + '/rules/:id', (req) => {
    personOnly(req);
    return db.transaction((tx) => removeRule(tx, req.params.id, actorOf(req)));
  });
  app.post(base + '/start', (req) => {
    personOnly(req);
    return db.transaction((tx) => runPlaybook(tx, req.body?.id, req.body?.record, accessOf(req)));
  });
  app.post(base + '/checks', (req) => {
    personOnly(req);
    return db.transaction((tx) => configureChecks(tx, req.body, actorOf(req)));
  });
  app.post(base + '/merge', (req) => {
    personOnly(req);
    return db.transaction((tx) => mergeDuplicates(tx, req.body || {}, accessOf(req)));
  });
  app.post(base + '/apply', (req) => {
    personOnly(req);
    return db.transaction((tx) => applyQuality(tx, req.body?.items, accessOf(req), req.body?.safeOnly === true));
  });
  app.post(base + '/undo', (req) => {
    personOnly(req);
    return db.transaction((tx) => undoChange(tx, req.body?.id, accessOf(req)));
  });
}
