// Where uploaded files live. Always written to local disk first (ATTACHMENTS_DIR) so text can be
// read and OCR run; with Settings > Server and data > Storage set to Google Drive, each file is also
// copied into a "NectarOS" folder in the owner's Drive. If "keep a local copy" is off, the local
// file is removed once it is safely in Drive and read, and fetched back from Drive when needed.
//
// Google sign-in uses the narrow `drive.file` scope: the app can only see files it created or the
// owner picked. Google shows no previews in its picker on that scope, so the owner can choose to also
// allow `drive.readonly` (Settings > Google Drive). Nothing asks for it otherwise.
// Server env: GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REDIRECT_URI (…/api/storage/gdrive/callback).
// Attaching a file that is already in Drive uses Google's file picker, which needs two more free
// values from the same Cloud project: GDRIVE_API_KEY (an API key limited to the Picker API) and
// GDRIVE_APP_ID (the project number). Picking a file grants the app access to that one file
// (drive.file scope). Such files are stored as 'gdrive-link': deleting the attachment never
// deletes the file from Drive.
// The refresh token is stored encrypted (APP_SECRET) in app_secrets.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { badRequest, HttpError } from './errors.js';
import { audit } from './audit.js';
import { newId } from './ids.js';
import { RECORD_TYPES } from './resources.js';
import { open, seal } from './secrets.js';
import { setting } from './settings.js';
import { withDomain } from './publicUrl.js';

const AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const READ_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

const clean = (value) => String(value || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
function parseDriveId(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/\/folders\/([\w-]{10,200})/) || raw.match(/\/d\/([\w-]{10,200})/) || raw.match(/[?&]id=([\w-]{10,200})/);
  const id = m ? m[1] : raw;
  if (!/^[\w-]{10,200}$/.test(id)) throw badRequest('Not a Google Drive file or folder id');
  return id;
}
export function driveConfig(env = process.env) {
  if (!env.GDRIVE_CLIENT_ID || !env.GDRIVE_CLIENT_SECRET || !env.GDRIVE_REDIRECT_URI) return null;
  return {
    clientId: env.GDRIVE_CLIENT_ID, clientSecret: env.GDRIVE_CLIENT_SECRET, redirectUri: env.GDRIVE_REDIRECT_URI,
    apiKey: clean(env.GDRIVE_API_KEY), appId: clean(env.GDRIVE_APP_ID),
    // A Google client ID starts with the number of its Cloud project. Picking a file only grants access
    // to it when the picker is given that same number, so it is used over one typed in by hand.
    project: /^(\d{6,})-/.exec(clean(env.GDRIVE_CLIENT_ID))?.[1] || null,
  };
}

const DRIVE_SAID = {
  401: 'Google Drive sign-in has ended. Connect again in Settings › Files and scans.',
  403: 'Google Drive would not let NectarOS read that file. Check the project number in Settings › Files and scans, then pick the file again.',
  429: 'Google Drive is busy. Try again in a minute.',
};
const MAX_FETCH = 60 * 1024 * 1024; // bigger files stay in Drive: reading one could use up the server's memory

const exists = async (file) => stat(file).then(() => true, () => false);

export function createStorage({ db, dir, env = process.env, fetchImpl = fetch, pickWaits = env.VITEST ? [0] : [700, 1800] }) {
  const cfg = withDomain(db, driveConfig(env), { secure: true });
  let access = null; // { token, until }

  const secret = async (name) => {
    const row = (await db.query('SELECT value FROM app_secrets WHERE name = $1', [name])).rows[0];
    return row ? open(row.value) : null;
  };
  const putSecret = (name, value) => db.query(
    `INSERT INTO app_secrets (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [name, seal(value)],
  );
  const prefs = async () => ({ mode: 'local', keepLocalCopy: true, folderName: 'NectarOS', ...((await setting(db, 'storage')) || {}) });

  async function token() {
    if (access && access.until > Date.now() + 60000) return access.token;
    const refresh = await secret('gdrive:refresh');
    if (!cfg || !refresh) throw badRequest('Google Drive is not connected');
    const res = await fetchImpl(TOKEN, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, refresh_token: refresh, grant_type: 'refresh_token' }).toString(),
    });
    if (!res.ok) throw new HttpError(502, `Google refused the Drive sign-in (${res.status}). Connect again in Settings.`);
    const t = await res.json();
    access = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
    return access.token;
  }

  async function drive(url, init = {}) {
    const authorization = `Bearer ${await token()}`;
    let res;
    try {
      // Never wait on Google for ever: whatever sits in front of the app gives up first and shows a bare 502.
      res = await fetchImpl(url, { signal: AbortSignal.timeout(url.startsWith(UPLOAD) || url.includes('alt=media') ? 120000 : 15000), ...init, headers: { ...(init.headers || {}), authorization } });
    } catch {
      throw new HttpError(502, 'The server could not reach Google Drive. Try again in a minute.');
    }
    if (!res.ok && res.status !== 404) throw new HttpError(502, DRIVE_SAID[res.status] || `Google Drive replied ${res.status}`);
    return res;
  }

  async function folderId() {
    const known = await secret('gdrive:folder');
    if (known) return known;
    const p = await prefs();
    const res = await drive(FILES, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: p.folderName || 'NectarOS', mimeType: 'application/vnd.google-apps.folder' }),
    });
    const id = (await res.json()).id;
    await putSecret('gdrive:folder', id);
    return id;
  }

  async function upload(att, buf) {
    const parent = await folderId();
    const boundary = `pos${randomBytes(12).toString('hex')}`;
    const meta = {
      name: `${att.record_type}-${att.filename}`,
      parents: [parent],
      appProperties: { attachmentId: att.id, recordType: att.record_type, recordId: String(att.record_id) },
    };
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\ncontent-type: ${att.mime || 'application/octet-stream'}\r\n\r\n`),
      buf,
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await drive(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
    return (await res.json()).id;
  }

  async function picker() {
    const stored = await secret('gdrive:picker');
    const { apiKey, ...typed } = stored ? JSON.parse(stored) : (cfg || {});
    const appId = cfg?.project || typed.appId;
    let problem = null;
    if (!apiKey || !appId) problem = 'Add a Google Picker key and the numeric Cloud project number.';
    else if (!/^\d+$/.test(appId) || /\s/.test(apiKey)) problem = 'Check the numeric project number and remove spaces from the Picker key.';
    return { apiKey, appId, problem, custom: Boolean(stored) };
  }
  const previews = async () => !!(await secret('gdrive:previews'));
  const connected = async () => !!cfg && !!(await secret('gdrive:refresh'));
  const useDrive = async () => (await prefs()).mode === 'gdrive' && (await connected());

  return {
    dir,
    configured: !!cfg,

    async status() {
      const p = await prefs();
      const editor = await picker();
      const counts = (await db.query(
        `SELECT count(*)::int AS files, count(drive_file_id)::int AS in_drive, count(*) FILTER (WHERE NOT local_copy)::int AS drive_only FROM attachments`,
      )).rows[0];
      return {
        configured: !!cfg, connected: await connected(), picker: !editor.problem, pickerIssue: editor.problem, pickerOverride: editor.custom,
        previews: await previews(), projectKnown: !!cfg?.project,
        mode: p.mode, keepLocalCopy: p.keepLocalCopy !== false, ...counts,
      };
    },

    /** Writes the file locally, then copies it to Drive when Drive is on. Returns the columns to store. */
    async save(att, buf) {
      await mkdir(path.join(dir, path.dirname(att.storage_key)), { recursive: true });
      await writeFile(path.join(dir, att.storage_key), buf);
      if (!(await useDrive())) return { storage: 'local', drive_file_id: null };
      try {
        return { storage: 'gdrive', drive_file_id: await upload(att, buf) };
      } catch {
        return { storage: 'local', drive_file_id: null }; // copied later by "Copy to Drive"
      }
    },

    /** A local path for the file, fetching it back from Drive when only Drive has it. */
    async localFile(att) {
      const file = path.join(dir, att.storage_key);
      if (att.storage === 'link') throw badRequest('This is a web link, not a file');
      if (await exists(file)) return file;
      if (!att.drive_file_id) throw new HttpError(404, 'The file is missing from the server');
      const res = await drive(`${FILES}/${encodeURIComponent(att.drive_file_id)}?alt=media`);
      if (res.status === 404) throw new HttpError(404, 'The file is missing from Google Drive');
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
      return file;
    },

    /** The small copy of a photo for lists (F-521), or null when none has been made. */
    async small(att) {
      const file = path.join(dir, 'small', `${att.id}.jpg`);
      return (await exists(file)) ? file : null;
    },
    async saveSmall(att, buf) {
      await mkdir(path.join(dir, 'small'), { recursive: true });
      await writeFile(path.join(dir, 'small', `${att.id}.jpg`), buf);
    },

    async remove(att, { strict = false } = {}) {
      const removeLocal = async (file) => {
        try { await unlink(file); } catch (e) { if (strict && e.code !== 'ENOENT') throw e; }
      };
      if (att.id) await removeLocal(path.join(dir, 'small', `${att.id}.jpg`));
      await removeLocal(path.join(dir, att.storage_key));
      if (['link', 'gdrive-link', 'gdrive-folder'].includes(att.storage) || !att.drive_file_id) return;
      if (!(await connected())) {
        if (strict) throw new Error('Drive is disconnected');
        return;
      }
      try { await drive(`${FILES}/${encodeURIComponent(att.drive_file_id)}`, { method: 'DELETE' }); }
      catch (err) { if (strict) throw err; }
    },

    /** Drops the local copy of a file that is in Drive and read, when Settings say so. */
    async tidy(att) {
      const p = await prefs();
      const keep = (att.storage === 'gdrive-link' || att.storage === 'gdrive-folder') ? false : p.keepLocalCopy !== false; // picked Drive files/folders: never kept here
      if (keep || !att.drive_file_id || att.text_status === 'ocr_pending') return false;
      await unlink(path.join(dir, att.storage_key)).catch(() => {});
      await db.query('UPDATE attachments SET local_copy = false WHERE id = $1', [att.id]);
      return true;
    },

    /** Copies files not yet in Drive, then tidies local copies. For "Copy to Drive" and a nightly n8n call. */
    async push({ limit = 200 } = {}) {
      if (!(await useDrive())) throw badRequest('Turn on Google Drive storage first');
      const rows = (await db.query("SELECT * FROM attachments WHERE drive_file_id IS NULL AND storage <> 'link' ORDER BY created_at LIMIT $1", [limit])).rows;
      let copied = 0;
      let failed = 0;
      for (const a of rows) {
        try {
          const id = await upload(a, await readFile(path.join(dir, a.storage_key)));
          await db.query("UPDATE attachments SET drive_file_id = $2, storage = 'gdrive' WHERE id = $1", [a.id, id]);
          copied++;
        } catch {
          failed++;
        }
      }
      let tidied = 0;
      for (const a of (await db.query('SELECT * FROM attachments WHERE drive_file_id IS NOT NULL AND local_copy')).rows) if (await this.tidy(a)) tidied++;
      return { copied, failed, tidied, left: Math.max(0, rows.length - copied) };
    },

    /** What the browser needs to open Google's file picker: a short-lived drive.file token. */
    async pickerConfig() {
      const { apiKey, appId, problem } = await picker();
      if (problem) throw badRequest(problem);
      if (!(await connected())) throw badRequest('Connect Google Drive in Settings first');
      return { token: await token(), apiKey, appId, previews: await previews() };
    },

    async savePicker(body, actor) {
      if (body.useServer === true) {
        await db.query("DELETE FROM app_secrets WHERE name='gdrive:picker'");
      } else {
        const appId = cfg?.project || clean(body.appId);
        const apiKey = clean(body.apiKey);
        if (!/^\d{1,32}$/.test(appId) || !/^[A-Za-z0-9_-]{20,180}$/.test(apiKey)) {
          throw badRequest('Enter the numeric Google Cloud project number and the browser API key for the Picker API.');
        }
        await putSecret('gdrive:picker', JSON.stringify({ apiKey, appId }));
      }
      await audit(db, { actor, action: 'update', recordType: 'storage', recordId: 'gdrive:picker', after: { useServer: body.useServer === true } });
      return { ok: true };
    },

    // OAuth-only fallback. Never broaden drive.file or accept a raw Google query.
    async sharedFiles({ q, pageToken, kind } = {}) {
      const search = String(q || '').trim().slice(0, 150).replace(/['\\]/g, '\\$&');
      const mimeClause = kind === 'folder'
        ? ` and mimeType = '${FOLDER_MIME}'`
        : kind === 'all'
          ? ''
          : ` and mimeType != '${FOLDER_MIME}'`;
      const query = new URLSearchParams({
        q: 'trashed = false' + mimeClause + (search ? " and name contains '" + search + "'" : ''),
        pageSize: '50', orderBy: 'modifiedTime desc',
        fields: 'nextPageToken,files(id,name,mimeType,modifiedTime)',
        supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
      });
      if (pageToken) query.set('pageToken', String(pageToken).slice(0, 4000));
      const res = await drive(FILES + '?' + query, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new HttpError(502, 'Could not list the files available to NectarOS.');
      const result = await res.json();
      return {
        files: (result.files || []).map(({ id, name, mimeType, modifiedTime }) => ({ id, name, mimeType, modifiedTime })),
        nextPageToken: result.nextPageToken || null,
      };
    },

    /** Name, type and size of a Drive file or folder the person picked (checks the app can read it). */
    async driveFile(fileId) {
      if (!/^[\w-]{10,200}$/.test(String(fileId || ''))) throw badRequest('Not a Google Drive file id');
      const url = `${FILES}/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink&supportsAllDrives=true`;
      let res = await drive(url);
      // The access that comes with picking a file can take a moment to reach Google's own servers.
      for (const wait of pickWaits) {
        if (res.status !== 404) break;
        await new Promise((done) => { setTimeout(done, wait); });
        res = await drive(url);
      }
      if (res.status === 404) throw badRequest('Google did not let NectarOS read it. In Settings › Files and scans, disconnect, connect again and pick it once more.');
      return res.json();
    },

    /** Is this Drive file small enough to read here? */
    readable: (meta) => !(Number(meta.size) > MAX_FETCH),

    /** Lists files and subfolders inside a linked Google Drive folder when Drive is connected. */
    async listFolder(folderId, { q, pageToken } = {}) {
      const id = parseDriveId(folderId);
      const search = String(q || '').trim().slice(0, 150).replace(/['\\]/g, '\\$&');
      const query = new URLSearchParams({
        q: `'${id}' in parents and trashed = false` + (search ? ` and name contains '${search}'` : ''),
        pageSize: '100',
        orderBy: 'folder,name',
        fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,webViewLink)',
        supportsAllDrives: 'true',
        includeItemsFromAllDrives: 'true',
      });
      if (pageToken) query.set('pageToken', String(pageToken).slice(0, 4000));
      const res = await drive(`${FILES}?${query}`, { signal: AbortSignal.timeout(15000) });
      if (res.status === 404) throw badRequest('That Drive folder could not be read.');
      if (!res.ok) throw new HttpError(502, 'Could not list the files inside that Google Drive folder.');
      const result = await res.json();
      return {
        folderId: id,
        files: (result.files || []).map(({ id: fid, name, mimeType, size, modifiedTime, webViewLink }) => ({
          id: fid,
          name,
          mimeType: mimeType || null,
          size: size != null ? Number(size) : null,
          modifiedTime: modifiedTime || null,
          webViewLink: webViewLink || null,
        })),
        nextPageToken: result.nextPageToken || null,
      };
    },

    /** Links a Google Drive folder to a record as a 'gdrive-folder' link in attachments. */
    async linkFolder({ recordType, recordId, folderId, tags = [], actor }) {
      if (!RECORD_TYPES.includes(recordType)) throw badRequest(`record type must be one of: ${RECORD_TYPES.join(', ')}`);
      const recId = String(recordId || '').trim();
      if (!recId) throw badRequest('record_id is required');
      const id = parseDriveId(folderId);
      const meta = await this.driveFile(id);
      if (meta.mimeType && meta.mimeType !== FOLDER_MIME) {
        throw badRequest('Selected Google Drive item is not a folder');
      }
      const filename = path.basename(meta.name || 'Drive folder').replace(/[^\w.\- ]+/g, '_').slice(0, 200) || 'Drive folder';
      const attId = newId();
      const key = path.join(recordType, recId.replace(/[^\w-]/g, '_'), `${attId}-${filename}`);
      const cleanTags = Array.isArray(tags) ? tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 20) : [];
      const { rows } = await db.query(
        `INSERT INTO attachments (id, record_type, record_id, filename, mime, size, storage, storage_key, tags, drive_file_id, local_copy, text_status)
         VALUES ($1, $2, $3, $4, $5, NULL, 'gdrive-folder', $6, $7, $8, false, 'no_text') RETURNING *`,
        [attId, recordType, recId, filename, FOLDER_MIME, key, cleanTags, meta.id],
      );
      await audit(db, { actor, action: 'attach', recordType, recordId: recId, after: { ...rows[0], from: 'google-drive-folder' } });
      const { search: _s, text_content: _t, ...row } = rows[0];
      return row;
    },

    // ----- sign-in
    async connectUrl({ previews: wide = false } = {}) {
      if (!cfg) throw badRequest('Google Drive is not set up on the server (GDRIVE_CLIENT_ID, GDRIVE_CLIENT_SECRET, GDRIVE_REDIRECT_URI)');
      const state = randomBytes(24).toString('hex');
      await db.query("DELETE FROM app_secrets WHERE name LIKE 'gdrive:state:%' AND updated_at < now() - interval '1 hour'");
      await putSecret(`gdrive:state:${state}`, '1');
      const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: wide ? `${SCOPE} ${READ_SCOPE}` : SCOPE, access_type: 'offline', prompt: 'consent', state });
      return `${AUTH}?${q}`;
    },

    async complete({ code, state }) {
      if (!cfg) throw badRequest('Google Drive is not set up on the server');
      const row = (await db.query(
        "DELETE FROM app_secrets WHERE name = $1 AND updated_at > now() - interval '1 hour' RETURNING name",
        [`gdrive:state:${String(state || '')}`],
      )).rows[0];
      if (!row) throw badRequest('This Google sign-in link has expired. Start again from Settings.');
      if (!code) throw badRequest('Google did not send an approval code');
      const res = await fetchImpl(TOKEN, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri, grant_type: 'authorization_code' }).toString(),
      });
      if (!res.ok) throw new HttpError(502, `Google refused the sign-in (${res.status})`);
      const t = await res.json();
      if (!t.refresh_token) throw badRequest('Google did not give a lasting sign-in. Remove the app at myaccount.google.com/permissions and connect again.');
      await putSecret('gdrive:refresh', t.refresh_token);
      // What Google granted, not what was asked for: the owner can untick a box on its screen.
      if (String(t.scope || '').split(' ').includes(READ_SCOPE)) await putSecret('gdrive:previews', '1');
      else await db.query("DELETE FROM app_secrets WHERE name = 'gdrive:previews'");
      access = { token: t.access_token, until: Date.now() + (Number(t.expires_in) || 3600) * 1000 };
      return { connected: true };
    },

    async disconnect() {
      await db.query("DELETE FROM app_secrets WHERE name IN ('gdrive:refresh', 'gdrive:folder', 'gdrive:previews')");
      access = null;
      return { connected: false };
    },
  };
}
