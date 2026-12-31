// Recipe schema metadata, graph validation, auto-fix approval insertion,
// monotonic limit tightening, safe template interpolation, and safe expression evaluation.

import { validateEnrolment } from '../../../../src/lib/recipeEnrolment.js';
import { isResultWait, RECIPE_EVENT_TYPES } from '../../../../src/lib/recipeStarts.js';
import { contactsWithoutAsking } from './askFirst.js';

export { RECIPE_EVENT_TYPES };
export const RECIPE_EVENT_SET = new Set(RECIPE_EVENT_TYPES.map((e) => e.key));

import { tableProblem } from '../../../../src/lib/dataTables.js';
import { getStepTransitions, listProblems } from '../../../../src/lib/recipeLists.js';
import { DATA_STEPS, dataProblem } from '../../../../src/lib/workflowSteps.js';
export const STEP_TYPES = {
  ...Object.fromEntries(DATA_STEPS.map(d=>[d.type,{...d,category:'records',canCommit:false}])),
  'email.send': {
    type: 'email.send',
    label: 'Send email',
    description: 'Send an email (or auto-select channel) to a named contact or list.',
    category: 'comms',
    canCommit: true,
  },
  'sms.send': {
    type: 'sms.send',
    label: 'Send SMS',
    description: 'Send an SMS via Twilio/mock to a contact.',
    category: 'comms',
    canCommit: true,
  },
  'call.place': {
    type: 'call.place',
    label: 'Place phone call',
    description: 'Place an AI voice call with mandatory disclosure and guardrails.',
    category: 'comms',
    canCommit: true,
  },
  'wait.duration': {
    type: 'wait.duration',
    label: 'Wait duration',
    description: 'Pause execution for a number of hours/days or until a target date.',
    category: 'flow',
    canCommit: false,
  },
  'wait.event': {
    type: 'wait.event',
    label: 'Wait for event',
    description: 'Wait for an email reply, call result, or webhook up to a mandatory timeout.',
    category: 'flow',
    canCommit: false,
  },
  branch: {
    type: 'branch',
    label: 'Branch',
    description: 'Evaluate conditions safely and jump to matching step.',
    category: 'flow',
    canCommit: false,
  },
  if: {
    type: 'if',
    label: 'If condition (AI)',
    description: 'Evaluate plain-English conditions with AI and trigger actions or branch.',
    category: 'flow',
    canCommit: false,
  },
  'approval.ask': {
    type: 'approval.ask',
    label: 'Ask approval',
    description: 'Pause and ask the owner for explicit approval with signed action links.',
    category: 'flow',
    canCommit: false,
  },
  'ai.decide': {
    type: 'ai.decide',
    label: 'AI decide',
    description: 'Use structured LLM JSON output to compare, summarise, or extract fields.',
    category: 'ai',
    canCommit: false,
  },
  'research.find': {
    type: 'research.find',
    label: 'Find contacts / suppliers',
    description: 'Look up matching contacts in the database (with sample fallback in dry-run).',
    category: 'data',
    canCommit: false,
  },
  'calendar.add': {
    type: 'calendar.add',
    label: 'Add calendar event',
    description: 'Create or confirm a tentative or confirmed calendar event.',
    category: 'data',
    canCommit: false,
  },
  notify: {
    type: 'notify',
    label: 'Notify owner',
    description: 'Send a notification to the owner.',
    category: 'comms',
    canCommit: false,
  },
  'table.add': { type: 'table.add', label: 'Add to a table', description: 'Add a row to one of the owner’s data tables. AI fills in the columns from the text.', category: 'records', canCommit: false },
  'task.add': { type: 'task.add', label: 'Add a task', description: 'Add a task to the attached project or property.', category: 'records', canCommit: false },
  'record.update': { type: 'record.update', label: 'Update the record', description: 'Change details, tags, or custom properties on the attached record.', category: 'records', canCommit: false },
  'record.create': { type: 'record.create', label: 'Create a record', description: 'Create a task, project, deal, contact, company, viewing, or note.', category: 'records', canCommit: false },
  'record.associate': { type: 'record.associate', label: 'Associate records', description: 'Link a contact with the attached record.', category: 'records', canCommit: false },
  'webhook.send': { type: 'webhook.send', label: 'Send webhook', description: 'Send a signed HTTPS POST/PUT/PATCH webhook to an external tool.', category: 'data', canCommit: true },
  'file.save': { type: 'file.save', label: 'Save files to the property', description: 'File the attachments of a reply on the property.', category: 'records', canCommit: false },
  'recipe.start': { type: 'recipe.start', label: 'Add to recipe', description: 'Add this record to another recipe.', category: 'records', canCommit: false },
  for_each: { type: 'for_each', label: 'For each one in a list', description: 'Do the same steps for every person or thing in a list, each at their own pace.', category: 'flow', canCommit: false },
  'wait.all': { type: 'wait.all', label: 'Wait for everyone', description: 'Wait until everyone in a list has replied or finished, or until time runs out.', category: 'flow', canCommit: false },
  'ask.choice': { type: 'ask.choice', label: 'Ask me to choose', description: 'Ask the owner to pick one from a list, or to type an answer.', category: 'flow', canCommit: false },
  'table.write': { type: 'table.write', label: 'Write to a table', description: 'Add or update a row in a data table, making the table if there isn’t one.', category: 'records', canCommit: false },
  'research.web': { type: 'research.web', label: 'Find people online', description: 'Look on the web for businesses near a place, by rating and distance.', category: 'data', canCommit: false },
  log: {
    type: 'log',
    label: 'Log to record',
    description: 'Write an entry to the attached record and audit trail.',
    category: 'data',
    canCommit: false,
  },
};

export const STEP_TYPE_ALIASES = {
  email: 'email.send',
  sms: 'sms.send',
  call: 'call.place',
  'call.outbound': 'call.place',
  wait: 'wait.duration',
  'wait.delay': 'wait.duration',
  'ai.extract': 'ai.decide',
  'calendar.hold': 'calendar.add',
  'calendar.tentative': 'calendar.add',
  'calendar.book': 'calendar.add',
  'calendar.confirm': 'calendar.add',
  'property.log': 'log',
};

export function canonicalStepType(type) {
  return STEP_TYPE_ALIASES[type] || type;
}

export const DEFAULT_LIMITS = Object.freeze({
  maxCallsPerRun: 5,
  maxCallMinutes: 8,
  maxSpendGBP: null,
  mayCommit: false,
  expiresAfterDays: 14,
  callHours: { start: '09:00', end: '18:00', days: [1, 2, 3, 4, 5, 6] },
});

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function getByPath(obj, path) {
  if (obj == null || path == null || path === '') return undefined;
  const parts = [];
  const str = String(path);
  let i = 0;
  while (i < str.length) {
    if (str[i] === '.') {
      i += 1;
      continue;
    }
    if (str[i] === '[') {
      const close = str.indexOf(']', i + 1);
      if (close === -1) return undefined;
      let inner = str.slice(i + 1, close).trim();
      if (
        (inner.startsWith('"') && inner.endsWith('"'))
        || (inner.startsWith("'") && inner.endsWith("'"))
      ) {
        inner = inner.slice(1, -1);
      }
      parts.push(inner);
      i = close + 1;
    } else {
      let end = i;
      while (end < str.length && str[end] !== '.' && str[end] !== '[') end += 1;
      parts.push(str.slice(i, end));
      i = end;
    }
  }
  let cur = obj;
  for (const key of parts) {
    if (cur == null || UNSAFE_KEYS.has(key)) return undefined;
    cur = cur[key];
  }
  return cur;
}

function resolvePathInContext(rawPath, ctx) {
  const path = String(rawPath || '').trim();
  if (!path) return undefined;
  if (path === 'now') return ctx?.now ? new Date(ctx.now).toISOString() : new Date().toISOString();
  const ownerObj = ctx?.owner || ctx?.josh || { name: 'the property owner' };
  const normalizedCtx = {
    ...(ctx || {}),
    owner: ownerObj,
    josh: ownerObj,
  };
  return getByPath(normalizedCtx, path);
}

export function resolveTemplates(value, ctx = {}) {
  if (typeof value === 'string') {
    const exactMatch = value.match(/^\{\{([^}]+)\}\}$/);
    if (exactMatch) {
      const resolved = resolvePathInContext(exactMatch[1], ctx);
      return resolved === undefined ? '' : resolved;
    }
    return value.replace(/\{\{([^}]+)\}\}/g, (_, expr) => {
      const resolved = resolvePathInContext(expr, ctx);
      if (resolved === undefined || resolved === null) return '';
      if (typeof resolved === 'object') return JSON.stringify(resolved);
      return String(resolved);
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveTemplates(item, ctx));
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (UNSAFE_KEYS.has(k)) continue;
      out[k] = resolveTemplates(v, ctx);
    }
    return out;
  }
  return value;
}

// --- Safe recursive-descent expression parser (no eval / new Function) ---

function tokenizeExpr(expr) {
  const tokens = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) { i += 1; continue; }

    // Two-character and three-character operators
    const three = expr.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      tokens.push({ type: 'op', value: three });
      i += 3;
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('!<>+-*/%()[],.'.includes(ch)) {
      tokens.push({ type: ch, value: ch });
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let str = '';
      i += 1;
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          i += 1;
          str += expr[i];
        } else {
          str += expr[i];
        }
        i += 1;
      }
      if (expr[i] !== quote) throw new Error(`Unterminated string in expression: ${expr}`);
      i += 1;
      tokens.push({ type: 'string', value: str });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let num = '';
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i];
        i += 1;
      }
      tokens.push({ type: 'number', value: Number(num) });
      continue;
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[a-zA-Z0-9_$]/.test(expr[i])) {
        ident += expr[i];
        i += 1;
      }
      if (ident === 'true') tokens.push({ type: 'boolean', value: true });
      else if (ident === 'false') tokens.push({ type: 'boolean', value: false });
      else if (ident === 'null') tokens.push({ type: 'null', value: null });
      else if (ident === 'undefined') tokens.push({ type: 'undefined', value: undefined });
      else tokens.push({ type: 'ident', value: ident });
      continue;
    }
    throw new Error(`Unexpected character '${ch}' in expression`);
  }
  return tokens;
}

export function evaluateCondition(expr, ctx = {}) {
  if (typeof expr === 'boolean') return expr;
  if (expr == null) return false;
  const raw = String(expr).trim();
  if (!raw) return false;

  const ownerObj = ctx?.owner || ctx?.josh || { name: 'the property owner' };
  const scope = { ...(ctx || {}), owner: ownerObj, josh: ownerObj };
  const tokens = tokenizeExpr(raw);
  let pos = 0;

  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseOr() {
    let left = parseAnd();
    while (peek()?.type === 'op' && peek().value === '||') {
      consume();
      const right = parseAnd();
      left = Boolean(left || right);
    }
    return left;
  }

  function parseAnd() {
    let left = parseEquality();
    while (peek()?.type === 'op' && peek().value === '&&') {
      consume();
      const right = parseEquality();
      left = Boolean(left && right);
    }
    return left;
  }

  function parseEquality() {
    let left = parseComparison();
    while (peek()?.type === 'op' && ['==', '!=', '===', '!=='].includes(peek().value)) {
      const op = consume().value;
      const right = parseComparison();
      // eslint-disable-next-line eqeqeq
      if (op === '==') left = left == right;
      // eslint-disable-next-line eqeqeq
      else if (op === '!=') left = left != right;
      else if (op === '===') left = left === right;
      else left = left !== right;
    }
    return left;
  }

  function parseComparison() {
    let left = parseAdditive();
    while (
      (peek()?.type === 'op' && ['<=', '>='].includes(peek().value))
      || (peek()?.type === '<' || peek()?.type === '>')
    ) {
      const op = consume().value;
      const right = parseAdditive();
      if (op === '<') left = left < right;
      else if (op === '<=') left = left <= right;
      else if (op === '>') left = left > right;
      else left = left >= right;
    }
    return left;
  }

  function parseAdditive() {
    let left = parseMultiplicative();
    while (peek()?.type === '+' || peek()?.type === '-') {
      const op = consume().value;
      const right = parseMultiplicative();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseMultiplicative() {
    let left = parseUnary();
    while (peek()?.type === '*' || peek()?.type === '/' || peek()?.type === '%') {
      const op = consume().value;
      const right = parseUnary();
      if (op === '*') left = left * right;
      else if (op === '/') left = right === 0 ? NaN : left / right;
      else left = left % right;
    }
    return left;
  }

  function parseUnary() {
    if (peek()?.type === '!') {
      consume();
      return !parseUnary();
    }
    if (peek()?.type === '-') {
      consume();
      return -Number(parseUnary());
    }
    return parsePostfix();
  }

  function parsePostfix() {
    let val = parsePrimary();
    while (peek()) {
      if (peek().type === '.') {
        consume();
        const propTok = consume();
        if (!propTok || propTok.type !== 'ident') throw new Error('Expected property name after .');
        const prop = propTok.value;
        if (UNSAFE_KEYS.has(prop)) {
          val = undefined;
          continue;
        }
        if (peek()?.type === '(') {
          consume(); // '('
          const args = [];
          if (peek()?.type !== ')') {
            args.push(parseOr());
            while (peek()?.type === ',') {
              consume();
              args.push(parseOr());
            }
          }
          if (peek()?.type !== ')') throw new Error('Expected ) after method arguments');
          consume();
          val = invokeSafeMethod(val, prop, args);
        } else if (val == null) {
          val = undefined;
        } else if (prop === 'length' && (Array.isArray(val) || typeof val === 'string')) {
          val = val.length;
        } else if (typeof val === 'object') {
          val = val[prop];
        } else {
          val = undefined;
        }
      } else if (peek().type === '[') {
        consume();
        const idx = parseOr();
        if (peek()?.type !== ']') throw new Error('Expected ]');
        consume();
        if (val == null || UNSAFE_KEYS.has(String(idx))) val = undefined;
        else val = val[idx];
      } else {
        break;
      }
    }
    return val;
  }

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error('Unexpected end of expression');
    if (t.type === '(') {
      consume();
      const inner = parseOr();
      if (peek()?.type !== ')') throw new Error('Expected )');
      consume();
      return inner;
    }
    if (['number', 'string', 'boolean', 'null', 'undefined'].includes(t.type)) {
      consume();
      return t.value;
    }
    if (t.type === 'ident') {
      consume();
      if (UNSAFE_KEYS.has(t.value)) return undefined;
      return scope[t.value];
    }
    throw new Error(`Unexpected token ${t.type}`);
  }

  try {
    return Boolean(parseOr());
  } catch {
    return false;
  }
}

function invokeSafeMethod(target, method, args) {
  if (target == null) return false;
  if (method === 'includes') {
    if (Array.isArray(target) || typeof target === 'string') return target.includes(args[0]);
    return false;
  }
  if (method === 'startsWith' && typeof target === 'string') return target.startsWith(String(args[0] ?? ''));
  if (method === 'endsWith' && typeof target === 'string') return target.endsWith(String(args[0] ?? ''));
  if (method === 'toLowerCase' && typeof target === 'string') return target.toLowerCase();
  if (method === 'toUpperCase' && typeof target === 'string') return target.toUpperCase();
  if (method === 'trim' && typeof target === 'string') return target.trim();
  return undefined;
}

// --- Recipe graph validation & commit guard checks ---

const SAFETY_OVERRIDE_KEYS = [
  'skipDisclosure',
  'noDisclosure',
  'allowPayments',
  'takePayment',
  'ignoreDoNotCall',
  'bypassKillSwitch',
  'disableAudit',
  'skipApproval',
];

export const UNSAFE_PAYMENT_PHRASES = /\b(take card details|ask for card|collect card|give bank details|provide card number|cvv|card payment)\b/i;
export const UNSAFE_DISCLOSURE_PHRASES = /\b(skip disclosure|do not disclose|don't mention (you are|you're) (an )?ai|pretend to be human)\b/i;
const COMMIT_INTENT_REGEX = /\b(accept|accepting|agree|agreeing|confirm|confirming|book|booking|award|proceed with|go ahead|owner will pay|instruct)\b/i;

function stepTextForCommitCheck(step) {
  const cfg = step?.config || {};
  return [step?.name, cfg.subject, cfg.body, cfg.message, cfg.brief, cfg.goal, cfg.script]
    .filter((v) => typeof v === 'string')
    .join(' ');
}

function isCommitCapableStep(step, recipeLimits = {}) {
  const type = canonicalStepType(step?.type);
  const cfg = step?.config || {};
  if (type === 'email.send' || type === 'sms.send') {
    if (cfg.commits === false) return false;
    if (cfg.commits === true) return true;
    const text = stepTextForCommitCheck(step);
    return COMMIT_INTENT_REGEX.test(text);
  }
  if (type === 'call.place') {
    if (cfg.gatherInfoOnly === true) return false;
    const mayCommit = cfg.mayCommit ?? recipeLimits?.mayCommit ?? false;
    if (!mayCommit) return false;
    if (cfg.mayCommit === true) return true;
    const text = stepTextForCommitCheck(step);
    return COMMIT_INTENT_REGEX.test(text);
  }
  if (type === 'calendar.add') {
    if (step?.type === 'calendar.confirm' || step?.type === 'calendar.book') return true;
    return cfg.tentative === false || cfg.confirmed === true;
  }
  return false;
}

export { getStepTransitions };

export function validateRecipe(recipe) {
  const issues = [];
  const named = (step) => `“${step?.name || step?.label || step?.id || 'A step'}”`;
  const addIssue = (severity, code, message, stepId = null) => {
    issues.push({ severity, code, message, ...(stepId ? { stepId } : {}) });
  };

  if (!recipe || typeof recipe !== 'object') {
    addIssue('error', 'invalid_recipe', 'Recipe must be an object.');
    return {
      valid: false,
      errors: issues,
      warnings: [],
      issues,
      unreachableStepIds: [],
      unguardedCommitStepIds: [],
    };
  }

  if (!recipe.name || !String(recipe.name).trim()) {
    addIssue('error', 'missing_name', 'Give the recipe a name.');
  }

  if (recipe.trigger?.kind === 'event') {
    const evt = String(recipe.trigger.event || '').trim();
    if (!RECIPE_EVENT_SET.has(evt)) {
      addIssue('error', 'invalid_event_trigger', `Choose what starts this recipe. “${evt || 'Nothing'}” isn’t something NectarOS can look for.`);
    }
    if (recipe.trigger.enrolment) {
      for (const msg of validateEnrolment(recipe.trigger.enrolment)) {
        addIssue('error', 'invalid_enrolment', msg);
      }
    }
    // Nobody is watching when these start, so a call or text must stop for the owner first.
    for (const id of contactsWithoutAsking(recipe)) {
      addIssue('error', 'event_contact', `"${(recipe.steps || []).find((s) => s.id === id)?.name || id}" calls or texts someone. A recipe that starts by itself must ask you first: add “Ask me first” before it.`, id);
    }
  }
  if (Array.isArray(recipe.trigger?.triggers)) {
    for (const [idx, extra] of recipe.trigger.triggers.entries()) {
      if (extra?.kind === 'event') {
        const evt = String(extra.event || '').trim();
        if (!RECIPE_EVENT_SET.has(evt)) {
          addIssue('error', 'invalid_event_trigger', `Start ${idx + 2}: choose what happens. “${evt || 'Nothing'}” isn’t something NectarOS can look for.`);
        }
        if (extra.enrolment) {
          for (const msg of validateEnrolment(extra.enrolment)) {
            addIssue('error', 'invalid_enrolment', `Start ${idx + 2}: ${msg}`);
          }
        }
      }
    }
  }

  const steps = Array.isArray(recipe.steps) ? recipe.steps : [];
  if (!steps.length) {
    addIssue('error', 'missing_steps', 'Add at least one step.');
  }

  // Check safety overrides on recipe.limits
  const limits = recipe.limits || {};
  for (const key of SAFETY_OVERRIDE_KEYS) {
    if (limits[key]) {
      addIssue('error', 'safety_override', `The limits try to switch off a safety rule (${key}). That isn’t allowed.`);
    }
  }

  const stepIds = new Set();
  const duplicateIds = new Set();
  for (const step of steps) {
    if (!step || typeof step !== 'object') {
      addIssue('error', 'invalid_step', 'Each step must be an object.');
      continue;
    }
    if (!step.id || !String(step.id).trim()) {
      addIssue('error', 'missing_step_id', 'Every step must have an id.');
    } else if (step.id === '__end__') {
      addIssue('error','reserved_id','Choose a different step ID.',step.id);
    } else if (stepIds.has(step.id)) {
      duplicateIds.add(step.id);
      addIssue('error', 'duplicate_step_id', `Two steps share the reference “${step.id}”. Change one under More options.`, step.id);
    } else {
      stepIds.add(step.id);
    }

    const canon = canonicalStepType(step.type);
    if (!step.type || !STEP_TYPES[canon]) {
      addIssue('error', 'unknown_step_type', `${named(step)} is a kind of step NectarOS doesn’t know (${step.type}).`, step.id || null);
    }

    const cfg = step.config || {};
    const problem = dataProblem(canon,cfg) || tableProblem(canon,cfg);
    if (problem) addIssue('error','invalid_data_step',problem,step.id);
    for (const key of SAFETY_OVERRIDE_KEYS) {
      if (cfg[key]) {
        addIssue('error', 'safety_override', `${named(step)} tries to switch off a safety rule (${key}). That isn’t allowed.`, step.id);
      }
    }

    const text = stepTextForCommitCheck(step);
    if (UNSAFE_PAYMENT_PHRASES.test(text)) {
      addIssue('error', 'safety_override', `${named(step)} asks for or gives payment, card or bank details. Take that out.`, step.id);
    }
    if (UNSAFE_DISCLOSURE_PHRASES.test(text)) {
      addIssue('error', 'safety_override', `${named(step)} hides that the caller is an AI. Take that out.`, step.id);
    }

    if (canon === 'wait.event') {
      const hasTimeout = Boolean(cfg.timeout || Number(cfg.timeoutHours) > 0 || Number(cfg.timeoutDays) > 0 || Number(cfg.timeoutMinutes) > 0);
      if (!hasTimeout) {
        addIssue('error', 'wait_without_timeout', `Say how long ${named(step)} should wait before it gives up.`, step.id);
      }
      if (String(cfg.kind || '').startsWith('result.') && !isResultWait(cfg.kind)) addIssue('error', 'unknown_wait', `${named(step)} waits for something NectarOS can’t look for.`, step.id);
    }
  }

  // Transition & route validation
  const adj = new Map();
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!step?.id) continue;
    const transitions = getStepTransitions(step, i, steps);
    const validTargets = [];
    for (const t of transitions) {
      if (t.target === '__end__') continue;
      if (!stepIds.has(t.target)) {
        addIssue(
          'error',
          'missing_route',
          `${named(step)} goes to a step that isn’t here (${t.target}). Choose another.`,
          step.id,
        );
      } else {
        validTargets.push(t.target);
      }
    }
    adj.set(step.id, validTargets);
  }

  for (const p of listProblems(steps, { limit: recipe.is_example !== true })) addIssue('error', p.code, p.message, p.stepId);

  // Reachability from steps[0]
  const reachable = new Set();
  if (steps[0]?.id && stepIds.has(steps[0].id)) {
    const queue = [steps[0].id];
    while (queue.length) {
      const cur = queue.shift();
      if (reachable.has(cur)) continue;
      reachable.add(cur);
      for (const nxt of adj.get(cur) || []) {
        if (!reachable.has(nxt)) queue.push(nxt);
      }
    }
  }

  const unreachableStepIds = [];
  for (const step of steps) {
    if (step?.id && !reachable.has(step.id)) {
      unreachableStepIds.push(step.id);
      addIssue('warning', 'unreachable_step', `Nothing leads to ${named(step)}, so it will never run.`, step.id);
    }
  }

  // Check for unguarded commit-capable steps (reachable from steps[0] without passing approval.ask)
  const stepById = new Map(steps.filter((s) => s?.id).map((s) => [s.id, s]));
  const reachableWithoutApproval = new Set();
  if (steps[0]?.id && stepIds.has(steps[0].id)) {
    const queue = [steps[0].id];
    while (queue.length) {
      const cur = queue.shift();
      if (reachableWithoutApproval.has(cur)) continue;
      reachableWithoutApproval.add(cur);
      const node = stepById.get(cur);
      if (node?.type === 'approval.ask') continue; // approval.ask guards everything downstream on this path
      if (node?.type === 'ask.choice') {
        // Picking one is saying yes. "None of these" and running out of time are not.
        const at = steps.indexOf(node);
        for (const t of getStepTransitions(node, at, steps)) if (/onFailure|onExpired/.test(t.via) && !reachableWithoutApproval.has(t.target)) queue.push(t.target);
        continue;
      }
      for (const nxt of adj.get(cur) || []) {
        if (!reachableWithoutApproval.has(nxt)) queue.push(nxt);
      }
    }
  }

  const unguardedCommitStepIds = [];
  for (const step of steps) {
    if (!step?.id) continue;
    if (isCommitCapableStep(step, limits) && reachableWithoutApproval.has(step.id)) {
      unguardedCommitStepIds.push(step.id);
      addIssue(
        'error',
        'unguarded_commit',
        `${named(step)} books or agrees something, so “Ask me first” must come before it, whichever way the recipe goes.`,
        step.id,
      );
    }
  }

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    issues,
    unreachableStepIds,
    unguardedCommitStepIds,
  };
}

export function autoFixRecipeApprovals(recipe) {
  const cloned = structuredClone(recipe);
  const validation = validateRecipe(cloned);
  if (!validation.unguardedCommitStepIds.length) return cloned;

  const existingIds = new Set((cloned.steps || []).map((s) => s.id));
  for (const targetId of validation.unguardedCommitStepIds) {
    const idx = cloned.steps.findIndex((s) => s.id === targetId);
    if (idx === -1) continue;
    const targetStep = cloned.steps[idx];

    let approvalId = `approve_${targetId}`;
    let n = 2;
    while (existingIds.has(approvalId)) {
      approvalId = `approve_${targetId}_${n}`;
      n += 1;
    }
    existingIds.add(approvalId);

    // Rewire explicit transitions targeting targetId -> approvalId
    for (const s of cloned.steps) {
      if (typeof s.next === 'string' && s.next === targetId) {
        s.next = approvalId;
      } else if (s.next && typeof s.next === 'object') {
        for (const k of ['onSuccess', 'onFailure', 'onTimeout', 'onExpired', 'else', 'default']) {
          if (s.next[k] === targetId) s.next[k] = approvalId;
        }
      }
      if (s.type === 'for_each' && s.config?.start === targetId) s.config.start = approvalId;
      if (['branch', 'if'].includes(s.type) && s.config) {
        for (const rule of s.config.rules || []) {
          if (rule.goto === targetId) rule.goto = approvalId;
          if (rule.next === targetId) rule.next = approvalId;
          if (rule.target === targetId) rule.target = approvalId;
        }
        if (s.config.else === targetId) s.config.else = approvalId;
      }
    }

    const approvalStep = {
      id: approvalId,
      type: 'approval.ask',
      name: `Approve: ${targetStep.name || targetId}`,
      config: {
        title: `Approve: ${targetStep.name || targetId}`,
        summary: `Confirm before proceeding with ${targetStep.name || targetId}.`,
        expiresInHours: 24,
      },
      next: {
        onSuccess: targetId,
        onFailure: null,
        onExpired: null,
      },
    };

    // Insert right before targetId so sequential fallthrough also passes through approvalStep
    cloned.steps.splice(idx, 0, approvalStep);
  }
  return cloned;
}

// --- Monotonic limit tightening ---

function minNullablePositive(a, b) {
  const va = a != null && Number.isFinite(Number(a)) && Number(a) > 0 ? Number(a) : null;
  const vb = b != null && Number.isFinite(Number(b)) && Number(b) > 0 ? Number(b) : null;
  if (va == null) return vb;
  if (vb == null) return va;
  return Math.min(va, vb);
}

function minNullableNonNeg(a, b) {
  const va = a != null && Number.isFinite(Number(a)) && Number(a) >= 0 ? Number(a) : null;
  const vb = b != null && Number.isFinite(Number(b)) && Number(b) >= 0 ? Number(b) : null;
  if (va == null) return vb;
  if (vb == null) return va;
  return Math.min(va, vb);
}

export function tightenLimits(recipeLimits = {}, runOverrides = {}, globalLimits = {}) {
  // The hours in Settings are read when a call is about to go out, so a change there takes effect
  // at once. Only hours a recipe or run set for itself are kept here; a call must fit all of them.
  const own = [recipeLimits?.callHours, runOverrides?.callHours].flat().filter(Boolean);
  const gMaxCalls = globalLimits?.maxCallsPerRun ?? globalLimits?.defaultMaxCallsPerRun ?? DEFAULT_LIMITS.maxCallsPerRun;
  const gMaxMinutes = globalLimits?.maxCallMinutes ?? globalLimits?.defaultMaxCallMinutes ?? DEFAULT_LIMITS.maxCallMinutes;
  const gExpires = globalLimits?.expiresAfterDays ?? globalLimits?.defaultExpiresAfterDays ?? DEFAULT_LIMITS.expiresAfterDays;
  const gMaxSpend = globalLimits?.maxSpendGBP ?? DEFAULT_LIMITS.maxSpendGBP;

  const afterRecipe = {
    maxCallsPerRun: minNullablePositive(gMaxCalls, recipeLimits?.maxCallsPerRun),
    maxCallMinutes: minNullablePositive(gMaxMinutes, recipeLimits?.maxCallMinutes),
    maxSpendGBP: minNullableNonNeg(gMaxSpend, recipeLimits?.maxSpendGBP),
    expiresAfterDays: minNullablePositive(gExpires, recipeLimits?.expiresAfterDays),
    mayCommit: globalLimits?.mayCommit === false
      ? false
      : Boolean(recipeLimits?.mayCommit ?? false),
  };

  return {
    maxCallsPerRun: minNullablePositive(afterRecipe.maxCallsPerRun, runOverrides?.maxCallsPerRun),
    maxCallMinutes: minNullablePositive(afterRecipe.maxCallMinutes, runOverrides?.maxCallMinutes),
    maxSpendGBP: minNullableNonNeg(afterRecipe.maxSpendGBP, runOverrides?.maxSpendGBP),
    expiresAfterDays: minNullablePositive(afterRecipe.expiresAfterDays, runOverrides?.expiresAfterDays),
    mayCommit: afterRecipe.mayCommit === false
      ? false
      : (runOverrides?.mayCommit === false ? false : afterRecipe.mayCommit),
    ...(own.length ? { callHours: own.length === 1 ? own[0] : own } : {}),
  };
}
