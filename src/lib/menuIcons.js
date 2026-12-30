// The picture beside every menu choice (F-514). The words decide it, so a new choice gets one without being
// told, and the same action looks the same in every menu. First match wins; `icon` on an item overrides it.
const RULES = [
  [/core team/, 'star'],
  [/^(delete|remove)\b/, 'bin'],
  [/^(ignore|not useful|not a problem|mark do not call|turn off|sign out)\b/, 'ban'],
  [/^activity\b|^history\b|^log\b/, 'clock'],
  [/^cancel\b/, 'close'],
  [/^(ask ai|hide chat|ai next step|review with ai)\b/, 'ai'],
  [/^(remind|later|this (evening|afternoon|week)|tomorrow|next|in \d|on )/, 'clock'],
  [/conversations? to to do|^(move to to do|reopen|restore|read again|sync|run again|switch)\b/, 'refresh'],
  [/^(archive|this email|whole conversation)\b/, 'archive'],
  [/^(allow calls|ai callback|ai call|call|log call|phone)\b/, 'phone'],
  [/^(reply|email|draft email|forward|open email|write|send)\b/, 'mail'],
  [/^copy (email|phone|link|address)|^(copy|duplicate)\b/, 'copy'],
  [/new tab|^website\b|^view listing/, 'external'],
  [/^print\b/, 'print'],
  [/^save as a copy\b/, 'copy'],
  [/^(export|download|save as)\b/, 'download'],
  [/password|dnc|^safety/, 'shield'],
  [/default|^pin\b|^unpin\b/, 'star'],
  [/^(new event|event|calendar|viewing|book)|^add (event|viewing)/, 'calendar'],
  [/^(add|new|attach contact|create)\b/, 'add'],
  [/^(attach recipe|enrol|start|run|play|turn on)\b/, 'play'],
  [/^(attach|upload)\b/, 'clip'],
  [/^(rename|edit|update|change|record|merge)\b/, 'edit'],
  [/^(follow|unfollow|show|view|preview|open)\b/, 'eye'],
  [/^hide\b/, 'ban'],
  [/^(link|connect)\b/, 'link'],
  [/^(done|mark|resolve|approve|complete|sorted)\b/, 'check'],
  [/^move (left|earlier)/, 'left'],
  [/^move (right|later)/, 'right'],
  [/^move up/, 'up'],
  [/^move down/, 'down'],
  [/width|setting|limits|details|account|column|field|workflow|rules/, 'settings'],
  [/contact|compan|owner|agent|people|team/, 'people'],
  [/finance|price|invoice|transaction|rent|borrowing|money|profit|insurance/, 'money'],
  [/propert|portfolio|deal|home|area/, 'home'],
  [/recipe|one.shot|automation/, 'play'],
];

/** The glyph for a menu choice, from its words. Every choice gets one: a plain page when nothing fits. */
export function menuIcon(label) {
  const said = String(label || '').trim().toLowerCase();
  return RULES.find(([words]) => words.test(said))?.[1] || 'note';
}
