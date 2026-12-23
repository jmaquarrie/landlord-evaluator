// Keep templates portable. Only referenced fields are copied into a run.
export const tagPattern = /\{\{([a-zA-Z0-9_-]+)\}\}/g;
export const registerDates = {
  compliance:'Certificate due', tenancy:'Tenancy term ends', loan:'Mortgage fixed rate ends', insurance:'Insurance renewal',
};
export const isSequence = recipe => recipe?.trigger?.builder === 'sequence';
export function sequenceFields(record = {}) {
  const fields = {};
  for (const [prefix, source] of [['record_', record], ['custom_', record.custom || {}]]) {
    for (const [key, value] of Object.entries(source)) {
      if (/^[\w-]+$/.test(key) && ['string', 'number', 'boolean'].includes(typeof value)
        && !/(password|secret|token|api_key|body_html)/i.test(key)) fields[prefix + key] = String(value);
    }
  }
  return fields;
}

export function sequenceRecipe(name, actions) {
  const steps = [];
  const keys = new Set();
  function template(value) {
    const result = value.trim().replace(tagPattern, (_, key) => {
      if (!/^(name|email|phone|(?:custom|record)_[\w-]+)$/.test(key)) throw Error('Unknown field ' + key);
      keys.add(key);
      return '{{inputs.' + key + '}}';
    });
    if (!result || /[{}]/.test(value.replace(tagPattern, ''))) throw Error('Complete the message and check its tags.');
    return result;
  }
  actions.forEach(({type, body, subject, days, stopOnReply, account}, i) => {
    const id = 'action' + i;
    if (type === 'wait.duration') {
      if (!Number.isInteger(+days) || +days < 1) throw Error('Choose a whole number of days.');
      if (stopOnReply && actions[i-1]?.type === 'email.send') {
        const following = actions[i+1];
        steps.push({id, type:'wait.event', config:{kind:'email.reply', matchThreadsFrom:'action'+(i-1),
          days:+days, timeoutDays:+days}, next:{onSuccess:null,
          onTimeout:following ? (following.type === 'wait.duration' ? 'action' : 'review')+(i+1) : null}});
      } else steps.push({id, type, config: {days: +days}});
      return;
    }
    const call = type === 'call.place';
    const to = template(call ? '{{phone}}' : '{{email}}');
    const content = template(body);
    const config = call ? {to, brief: content, contactName: '{{inputs.name}}'}
      : {to, subject: template(subject), body: content, ...(account ? {account} : {})};
    steps.push({id: 'review' + i, type: 'approval.ask', config: {
      title: (call ? 'Call ' : 'Email ') + to,
      summary: call ? content : config.subject + '\n\n' + content,
    }, next: {onSuccess: id, onFailure: null, onExpired: null}});
    steps.push({id, type, config});
  });
  if (!keys.size) throw Error('Add a call or email.');
  return {name: name.trim() || 'Follow up', trigger: {kind:'manual', builder:'sequence'},
    inputs: [...keys].map(key => ({key, label: key.replace(/_/g,' '), type:'text', required:true})),
    limits: {mayCommit:false, maxSpendGBP:0}, steps};
}

export function readActions(recipe) {
  const unpack = s => s?.replaceAll('{{inputs.', '{{');
  return recipe.steps.filter(s => s.type !== 'approval.ask').map(({type,config}) => ({
    type: type === 'wait.event' ? 'wait.duration' : type,
    ...(type === 'wait.event' ? {stopOnReply:true} : {}), ...(config.account ? {account:config.account} : {}), subject: unpack(config.subject), body: unpack(config.body ?? config.brief), days: config.days,
  }));
}

export function sequenceProblem(recipe, inputs) {
  if (!isSequence(recipe)) return '';
  for (const {key,label} of recipe.inputs) {
    const value = String(inputs[key] ?? '').trim();
    if (!value) return 'Enter ' + label + ' to continue.';
    if (key === 'email' && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(value)) return 'Enter one email address.';
    if (key === 'phone' && !/^\+?\d{7,15}$/.test(value.replace(/[ ()-]/g,''))) return 'Check the phone number.';
  }
  return '';
}
