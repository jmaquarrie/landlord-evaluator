import { DEFAULT_SERVER, api, checkServer, cleanServer, errorHtml, loadSettings, originPattern, saveSettings } from './settings.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function show(kind, text) {
  const el = $('status');
  el.className = `note ${kind}`;
  el.innerHTML = text;
}

/** Shows or hides the box for the authenticator code. */
function askForCode(on) {
  $('code-row').classList.toggle('hidden', !on);
  $('code').value = '';
  if (on) $('code').focus();
}

async function render() {
  const s = await loadSettings();
  $('server').value = s.server || DEFAULT_SERVER;
  const signedIn = !!s.token;
  $('signin').classList.toggle('hidden', signedIn);
  askForCode(false);
  $('sign-out').classList.toggle('hidden', !signedIn);
  $('who').textContent = signedIn ? `Signed in${s.signedInAs ? ` as ${s.signedInAs}` : ''}.` : 'Use your NectarOS email and password. Only owners can add deals.';
}

async function test(settings) {
  const status = await api(settings, 'GET', '/api/auth/status');
  if (!settings.token && status.usersExist) return 'Connected. Now sign in below.';
  if (settings.token) {
    const me = await api(settings, 'GET', '/api/auth/me');
    return `Connected${me?.user?.email ? ` as ${me.user.email}` : ''}.${me.isOwner ? '' : ' Only owners can add deals.'}`;
  }
  return 'Connected. This server has no accounts yet, so no sign-in is needed.';
}

$('save-server').addEventListener('click', async () => {
  let server;
  try { server = cleanServer($('server').value); } catch { show('bad', 'That doesn\'t look like an address. Try http://192.168.1.152:8787 or https://app.example.com'); return; }
  if (!server) { show('bad', 'Type the NectarOS address first.'); return; }
  // Chrome asks once to let the extension talk to this address.
  const ok = await chrome.permissions.request({ origins: [originPattern(server)] });
  if (!ok) { show('warn', 'Chrome wasn\'t allowed to reach that address, so the extension can\'t save deals there.'); return; }
  $('server').value = server;
  try {
    await checkServer(server);
    await saveSettings({ server });
    show('ok', esc(await test({ ...(await loadSettings()), server })));
  } catch (e) {
    show('bad', errorHtml(e, server, 'press Save and test again'));
    if (e.status !== 401) return;
    await saveSettings({ token: '', signedInAs: '' }); // the old sign-in has run out: ask for a new one
  }
  render();
});

$('signin-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const s = await loadSettings();
  if (!s.server) { show('bad', 'Save the NectarOS address first.'); return; }
  const asked = !$('code-row').classList.contains('hidden');
  $('sign-in').disabled = true;
  try {
    const r = await api({ server: s.server }, 'POST', '/api/auth/login', { email: $('email').value.trim(), password: $('password').value, ...(asked ? { code: $('code').value.trim() } : {}) });
    await saveSettings({ token: r.token, signedInAs: r.user?.email || $('email').value.trim() });
    $('password').value = '';
    const me = await api({ server: s.server, token: r.token }, 'GET', '/api/auth/me');
    if (me.isOwner) show('ok', 'Signed in. Open a listing and click the NectarOS button.');
    else show('warn', 'Signed in, but only owners can add deals. Ask the owner to make you one.');
    render();
  } catch (e) {
    // Two-step sign-in: the password was right, and NectarOS wants a code as well.
    if (e.twoStep) askForCode(true);
    show(e.twoStep && !asked ? 'info' : 'bad', errorHtml(e, s.server));
  } finally {
    $('sign-in').disabled = false;
  }
});

$('save-token').addEventListener('click', async () => {
  const s = await loadSettings();
  const token = $('token').value.trim();
  if (!token) return;
  try {
    await api({ server: s.server, token }, 'GET', '/api/intake/listings/match?url=https%3A%2F%2Fexample.invalid%2F');
    await saveSettings({ token, signedInAs: 'automation token' });
    $('token').value = '';
    show('ok', 'Token works. Open a listing and click the NectarOS button.');
  } catch (e) {
    show('bad', errorHtml(e, s.server));
  }
  render();
});

$('sign-out').addEventListener('click', async () => {
  const s = await loadSettings();
  if (s.token && s.signedInAs !== 'automation token') await api(s, 'POST', '/api/auth/logout').catch(() => {});
  await saveSettings({ token: '', signedInAs: '' });
  show('info', 'Signed out.');
  render();
});

render();
