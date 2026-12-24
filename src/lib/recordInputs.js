// Fills a recipe's own questions from the record it runs on (F-504). A recipe asks for "Agent email
// address" or "listing_link" in whatever words its author, or the AI, chose; the deal already holds
// agentEmail and listingUrl. A question is only filled when every word in it is understood, so
// "Tenant email" or "Offer price" is left for a person rather than given the wrong value.

const FILLER = ['a', 'an', 'the', 'of', 'for', 'to', 'this', 'their', 'its', 'please', 'enter', 'full', 'current', 'record', 'attached'];
const AGENT = ['agent', 'agents', 'estate', 'letting', 'lettings', 'selling', 'sales', 'listing', 'contact'];
const HOME = ['property', 'deal', 'listing', 'home', 'house'];
const EMAIL = ['email', 'mail', 'emailaddress'];
const PHONE = ['phone', 'telephone', 'tel', 'mobile', 'number', 'no'];
const LINK = ['url', 'link', 'href'];

// need: a word from each list must be there. may: other words that don't change the meaning.
const MEANINGS = [
  { field: 'agentEmail', need: [['agent', 'agents'], EMAIL], may: [...AGENT, 'address'] },
  { field: 'agentPhone', need: [['agent', 'agents'], PHONE], may: AGENT },
  { field: 'agentWebsite', need: [['agent', 'agents'], ['website', 'site']], may: [...AGENT, 'address', ...LINK] },
  { field: 'agentAddress', need: [['agent', 'agents'], ['address']], may: [...AGENT, 'office', 'postal'] },
  { field: 'agentName', need: [['agent', 'agents']], may: [...AGENT, 'name'] },
  { field: 'listingUrl', need: [LINK], may: [...HOME, 'advert', 'ad', 'web', 'page', 'address', 'rightmove', 'zoopla', 'onthemarket', 'portal', 'online', 'to'] },
  { field: 'listingUrl', need: [['listing', 'advert']], may: ['property', 'online', 'page', 'web'] },
  { field: 'postcode', need: [['postcode']], may: HOME },
  { field: 'postcode', need: [['post'], ['code']], may: HOME },
  { field: 'price', need: [['price']], may: [...HOME, 'asking', 'guide', 'list'] },
  { field: 'beds', need: [['beds', 'bedrooms', 'bedroom']], may: [...HOME, 'number', 'no'] },
  { field: 'baths', need: [['baths', 'bathrooms', 'bathroom']], may: [...HOME, 'number', 'no'] },
  { field: 'propertyType', need: [['type']], may: HOME },
  { field: 'address', need: [['address']], may: [...HOME, 'street', 'postal'] },
  { field: 'email', need: [EMAIL], may: ['contact', 'recipient', 'address'] },
  { field: 'phone', need: [PHONE.slice(0, 4)], may: ['contact', 'recipient', 'number', 'no'] },
  { field: 'name', need: [['name']], may: ['contact', 'recipient'] },
];

// Where each kind of answer is kept on the records that have one.
const SOURCES = {
  listingUrl: ['listingUrl', 'listing_url', 'url', 'link'],
  price: ['askingPrice', 'asking_price', 'price', 'purchasePrice'],
  beds: ['beds', 'bedrooms'],
  baths: ['baths', 'bathrooms'],
  propertyType: ['propertyType', 'property_type'],
};

const words = (s) => String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/e-mail/g, 'email').replace(/['’]s\b/g, '')
  .split(/[^a-z0-9]+/).filter((w) => w && !FILLER.includes(w));

function meaningOf(text) {
  const said = words(text);
  if (!said.length) return null;
  return MEANINGS.find(({ need, may }) => need.every((list) => said.some((w) => list.includes(w)))
    && said.every((w) => may.includes(w) || need.some((list) => list.includes(w))))?.field || null;
}

const filled = (v) => (typeof v === 'string' ? v.trim() !== '' : typeof v === 'number' && Number.isFinite(v));
const suits = (type, v) => (type === 'url' ? /^https?:\/\//i.test(String(v)) : type === 'number' ? v !== '' && Number.isFinite(Number(v)) : type === 'email' ? /@/.test(String(v)) : true);
const TYPED = ['property', 'contact', 'contacts', 'timeslots', 'date', 'boolean', 'select'];

/**
 * Answers the record already has, as { inputKey: value }.
 * @param {Array<{key: string, label?: string, type?: string}>} questions the recipe's inputs
 * @param {object} record the attached record's values, by field name
 */
export function inputsFromRecord(questions, record) {
  const out = {};
  if (!record) return out;
  for (const q of Array.isArray(questions) ? questions : []) {
    if (!q?.key || TYPED.includes(q.type)) continue;
    const asked = [q.key, meaningOf(q.key), meaningOf(q.label)].filter(Boolean);
    for (const field of asked) {
      const from = (SOURCES[field] || [field]).find((k) => filled(record[k]) && suits(q.type, record[k]) && (field !== 'listingUrl' || /^https?:\/\//i.test(String(record[k]))));
      if (from) { out[q.key] = q.type === 'number' ? Number(record[from]) : record[from]; break; }
    }
  }
  return out;
}

/** Steps and a question in an AI draft that only repeat what the record holds use its tag instead. */
export function useRecordTags(recipe, recordType, known) {
  const type = recordType ? String(recordType).replaceAll('-', '_') : null;
  if (!type || !Array.isArray(recipe?.inputs)) return recipe;
  const swap = new Map();
  for (const q of recipe.inputs) {
    if (!q?.key || TYPED.includes(q.type)) continue;
    const field = [meaningOf(q.key), meaningOf(q.label), q.key].find((f) => f && known.includes(f));
    if (field) swap.set(q.key, `{{${type}.${field}}}`);
  }
  if (!swap.size) return recipe;
  const walk = (v) => (typeof v === 'string' ? v.replace(/\{\{\s*inputs\.([\w-]+)\s*\}\}/g, (all, key) => swap.get(key) || all)
    : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  return { ...recipe, inputs: recipe.inputs.filter((q) => !swap.has(q?.key)), steps: walk(recipe.steps) };
}
