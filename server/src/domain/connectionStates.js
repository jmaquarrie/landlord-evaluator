import {incomingSettings} from './incomingCalls.js';
// Every outside service in one list: whether it is set up, and whether it is working (Settings › Connections).
// Reads what the app already knows. With `check` it also asks the ones that can answer, which takes a few seconds.
//   working   it answered, or its last job went through
//   ready     set up, but nothing here shows that it works yet
//   problem   set up, and something is wrong
//   off       not set up
import { epcStatus } from './areaData.js';
import { attentionWindows } from './attention.js';
import { directCallSettings } from './directCalls.js';
import { checkCompaniesHouse, companiesHouseStatus } from './companiesHouse.js';
import { googleDirectStatus } from './googleDirect.js';
import { connections as hermesConnections, listAgents } from './hermes.js';
import { checkN8n, n8nStatus } from './n8nMail.js';
import { vapiHealth } from './recipes/vapiHealth.js';
import { backupProblem, serverWatch } from './serverWatch.js';
import { setting } from './settings.js';
import { getWhatsappConfig } from './whatsapp.js';

const DAY = 86400000;
const said = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });
const list = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0] || '');

async function freeagent({ db }) {
  const rows = (await db.query(`SELECT e.name, c.last_sync_at, c.last_error FROM freeagent_connections c JOIN entities e ON e.id = c.entity_id ORDER BY e.name`)).rows;
  if (!rows.length) return { state: 'off' };
  const wrong = rows.filter((r) => r.last_error);
  if (wrong.length) return { state: 'problem', detail: wrong.map((r) => `${r.name}: ${r.last_error}`).join('. ') };
  const read = rows.map((r) => r.last_sync_at).filter(Boolean).sort((a, b) => new Date(a) - new Date(b));
  const who = list(rows.map((r) => r.name));
  if (read.length < rows.length) return { state: 'ready', detail: `${who}. Not everything has been read yet` };
  return { state: 'working', detail: `${who}. Last read ${said(read[0])}` };
}

async function email({ db }) {
  const { rows: [row] } = await db.query("SELECT max(created_at) AS at, count(*)::int AS n FROM emails WHERE direction = 'in'");
  if (!row.n) return { state: 'off', detail: 'No email has arrived yet' };
  return { state: Date.now() - new Date(row.at) < 3 * DAY ? 'working' : 'ready', detail: `Last email arrived ${said(row.at)}` };
}

async function whatsapp({ db }) {
  const cfg = await getWhatsappConfig(db);
  const { rows: [row] } = await db.query("SELECT max(received_at) AS at, count(*)::int AS n FROM whatsapp_messages");
  if (!cfg.enabled && !row.n) return { state: 'off' };
  if (row.n) return { state: Date.now() - new Date(row.at) < 7 * DAY ? 'working' : 'ready', detail: `Last message ${said(row.at)}` };
  return { state: 'ready', detail: cfg.mode === 'cloud' ? 'Cloud API enabled' : 'n8n webhook enabled' };
}

async function epc({ db, env }) {
  const { configured, source } = await epcStatus(db, env);
  if (source === 'unreadable') return { state: 'problem', detail: 'The saved key can no longer be read. Paste it again' };
  if (!configured) return { state: 'off' };
  return { state: 'ready', detail: source === 'server' || source === 'legacy' ? 'Using the key set on the server' : 'The key is saved' };
}

async function google({ db, env }) {
  const direct = await googleDirectStatus(db, env);
  if (direct.connected) return { state: 'ready', detail: `Signed in${direct.email ? ` as ${direct.email}` : ''}` };
  const sync = (await setting(db, 'calendar_sync')) || {};
  if (sync.enabled) return { state: 'ready', detail: 'The calendar goes through n8n' };
  return { state: 'off' };
}

async function drive({ storage }) {
  const s = await storage.status();
  if (!s.connected) return { state: 'off' };
  if (s.pickerIssue) return { state: 'problem', detail: s.pickerIssue };
  return { state: s.in_drive ? 'working' : 'ready', detail: `${s.in_drive} of ${s.files} files are in Drive` };
}

async function hermes({ db, env, fetchImpl, check }) {
  const all = await hermesConnections(db, env);
  if (!all.length) return { state: 'off' };
  if (!check) return { state: 'ready', detail: list(all.map((c) => c.label)) };
  const { agents, errors } = await listAgents(db, { fetchImpl, env });
  if (errors.length) return { state: 'problem', detail: errors.map((e) => e.error).join('. ') };
  const n = agents.filter((a) => !a.isWorkshop).length;
  return { state: 'working', detail: `${n} ${n === 1 ? 'agent answers' : 'agents answer'}` };
}

async function n8n({ db, check }) {
  const s = await n8nStatus(db);
  if (s.unreadable) return { state: 'problem', detail: 'The saved key can no longer be read. Paste it again' };
  if (!s.configured) return { state: 'off' };
  if (!check) return { state: 'ready', detail: 'The key is saved' };
  const out = await checkN8n(db);
  return { state: out.ok ? 'working' : 'problem', detail: out.message };
}

async function aiCalls(ctx) {
  const status = await vapiHealth(ctx);
  if (status.issues.length) return { state: 'problem', detail: status.issues.join(' ') };
  if (!status.configured) return { state: 'off' };
  if (!status.live) return { state: 'ready', detail: 'The key is saved, but calls are only simulated' };
  if (!status.checked) return { state: 'ready', detail: 'Live calls selected. Resources not yet verified.' };
  return { state: 'working', detail: 'Vapi returned the selected resources. No test call was placed.' };
}

async function ownCalls({ db, env }) {
  const s = await directCallSettings(db, env);
  if (!s.hasKey && !s.connectionId && !s.fromNumber) return { state: 'off' };
  return s.ready ? { state: 'ready', detail: `Calls show ${s.fromNumber}` } : { state: 'problem', detail: `Still needs ${list(s.missing)}` };
}

async function companiesHouse({ db, env, companiesHouseKey: serverKey = env.COMPANIES_HOUSE_API_KEY, fetchImpl, check }) {
  const { configured, source } = await companiesHouseStatus(db, serverKey);
  if (source === 'unreadable') return { state: 'problem', detail: 'The saved key can no longer be read. Paste it again' };
  if (!configured) return { state: 'off' };
  if (!check) return { state: 'ready', detail: source === 'server' ? 'Using the key set on the server' : 'The key is saved' };
  const out = await checkCompaniesHouse(db, { serverKey, fetchImpl });
  return { state: out.ok ? 'working' : 'problem', detail: out.message };
}

async function backups({ db }) {
  const { backup } = await serverWatch(db);
  const { backupDays: days } = attentionWindows({ attention_windows: await setting(db, 'attention_windows') });
  const wrong = await backupProblem(db, { days });
  if (wrong && backup) return { state: 'problem', detail: `${wrong.title || 'The last one is late'}. ${wrong.detail}` };
  if (!backup) return { state: 'off', detail: 'No backup has been recorded yet' };
  return { state: 'working', detail: `Last one finished ${said(backup.at)}` };
}

async function stopWarning({ db }) {
  const { heartbeat: h } = await serverWatch(db);
  if (!h.host) return { state: 'off' };
  if (!h.last) return { state: 'ready', detail: h.host };
  return h.last.ok ? { state: 'working', detail: `Last told ${h.host} at ${said(h.last.at)}` } : { state: 'problem', detail: h.last.problem };
}

async function incomingSms({db,env}) {
  const {smsNumber,smsWebhook,publicKey}=await incomingSettings(db,env);
  if(!smsNumber && !publicKey) return {state:'off'};
  const missing=[!smsNumber && 'the receiving number',!publicKey && 'the Telnyx public key',
    !smsWebhook.startsWith('https://') && 'an HTTPS web address'].filter(Boolean);
  if(missing.length) return {state:'problem',detail:'Still needs '+list(missing)};
  const {rows}=await db.query("SELECT sent_at FROM vapi_sms WHERE provider='telnyx' AND direction='inbound' AND session_id LIKE $1 ORDER BY sent_at DESC LIMIT 1",['telnyx:'+smsNumber+':%']);
  return {state:'ready',detail:rows.length?'Last incoming SMS dated '+new Date(rows[0].sent_at).toISOString():'No incoming SMS recorded. Check the messaging profile and signed webhook delivery in Telnyx.'};
}

const SERVICES = [
  { id: 'freeagent', name: 'FreeAgent', gives: 'Your books: rent, costs and bank balances', href: '#/settings/finance', read: freeagent },
  { id: 'email', name: 'Email', gives: 'Messages arriving in Inbox', href: '#/settings/email', read: email },
  { id: 'whatsapp', name: 'WhatsApp', gives: 'WhatsApp messages in Inbox', href: '#/whatsapp', read: whatsapp },
  { id: 'google', name: 'Google Mail and Calendar', gives: 'Your mailbox and calendar, straight from Google', href: '#/settings/email?card=Direct%20Google%20Gmail%20and%20Calendar', read: google },
  { id: 'drive', name: 'Google Drive', gives: 'Files attached from Drive, and copies of uploads', href: '#/settings/drive', read: drive },
  { id: 'hermes', name: 'Hermes', gives: 'The agents behind Ask, research and summaries', href: '#/settings/ai', read: hermes },
  { id: 'n8n', name: 'n8n', gives: 'Checks your mailboxes when you press Refresh', href: '#/settings/workflows', read: n8n },
  { id: 'ai-calls', name: 'AI calls', gives: 'Calls the assistant makes for you, through Vapi', href: '#/settings/recipes?card=Providers%20%26%20Vapi%20%2B%20Twilio%20setup', read: aiCalls },
  { id: 'own-calls', name: 'Your own calls', gives: 'Calls you make and take in the browser, through Telnyx', href: '#/settings/recipes?card=Calls%20you%20make%20in%20the%20browser', read: ownCalls },
  { id:'telnyx-sms', name:'Telnyx SMS', gives:'Incoming messages in Calls & SMS', href:'#/settings/recipes?card=Telnyx%20calls%20and%20incoming%20SMS', read:incomingSms },
  { id: 'companies-house', name: 'Companies House', gives: 'When each company’s accounts and confirmation statement are due', href: '#/settings/connections', read: companiesHouse },
  { id: 'epc', name: 'EPC register', gives: 'Energy ratings and expiry dates for properties', href: '#/settings/deals', read: epc },
  { id: 'backups', name: 'Backups', gives: 'A copy of everything, made on the server', href: '#/settings/server?card=Backups', read: backups },
  { id: 'watch', name: 'Warning if this server stops', gives: 'An outside service tells you when NectarOS goes quiet', href: '#/settings/server?card=Warn%20me%20if%20this%20server%20stops', read: stopWarning },
];

export async function connectionStates(ctx) {
  return Promise.all(SERVICES.filter(s => !ctx.service || s.id === ctx.service).map(async ({ read, ...service }) => {
    try { return { ...service, detail: null, ...await read(ctx) }; } catch { return { ...service, state: 'problem', detail: 'It couldn’t be looked at. Open its settings' }; }
  }));
}
