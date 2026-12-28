// The small picture on each column name. The words decide it, so a new column gets one without being told.
const RULES = [
  [/^(property|address|home)\b/, 'home'],
  [/owner|person|people|contact|who|guarantor|agent|assignee|director/, 'people'],
  [/company|entity|lender|supplier|bank|account/, 'folder'],
  [/email|sent/, 'mail'],
  [/phone|mobile/, 'phone'],
  [/website|link|address/, 'link'],
  [/verdict|score|rating|priority|strength/, 'flag'],
  [/status|stage|state|check|matched/, 'check'],
  [/date|^due|when|bought|year|added|updated|edited|checked|expires|ends|starts|^from$|^to$|^month|period/, 'calendar'],
  [/yield|return|cash on|ltv|loan to|rate|%|share/, 'percent'],
  [/rent|price|profit|equity|value|amount|cost|money|cash|balance|total|tax|net|gross|asking|offer|paid|owed|income|payment|left in|index|spent|budget|worth|debt/, 'money'],
  [/type|kind|category|tag|trade|strategy|tenure|nation/, 'tag'],
  [/count|number|contacts|beds|rooms|^on the list$|rows/, 'number'],
  [/recipe/, 'play'],
];

/** The glyph for a column name, or a plain page when nothing fits. */
export function columnIcon(label) {
  const said = String(label || '').trim().toLowerCase();
  return RULES.find(([words]) => words.test(said))?.[1] || 'note';
}
