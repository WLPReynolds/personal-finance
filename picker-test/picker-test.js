/**
 * v0.16.1: a stand-alone test of Google's file picker, for the joint account
 * joining step (Project doc claude/joint-account-sharing-design.md).
 *
 * It uses Google's full-page picker (trigger_onepick), not the one that opens
 * inside the page: that one needs third-party cookies, which an installed
 * iPhone app blocks. Installed on its own, so it has the same "installed app"
 * conditions as the finance app without touching it.
 *
 * Nothing here reads the app's storage or its saved sign-in. The token is kept
 * in memory only. Delete this folder once joining is built.
 */
// Same as src/google-auth.js, which isn't imported because loading it reads the app's saved sign-in.
const GOOGLE_CLIENT_ID = '130585374763-he5hjhlgigril8otmlcalp4llonefl4e.apps.googleusercontent.com';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const NAME = 'finance-picker-test.json';
const KEY = 'ft.pickerTest.'; // own keys, apart from the app's

const $ = (id) => document.getElementById(id);
const get = (k) => { try { return localStorage.getItem(KEY + k); } catch { return null; } };
const set = (k, v) => { try { if (v == null) localStorage.removeItem(KEY + k); else localStorage.setItem(KEY + k, v); } catch { /* shown by the state check */ } };

function say(text, kind = 'ok') {
  const li = document.createElement('li');
  li.className = kind;
  li.textContent = text;
  $('results').append(li);
}

async function drive(token, url, options = {}) {
  const resp = await fetch(url, { ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers } });
  if (!resp.ok) {
    const detail = await resp.json().then((b) => b?.error?.message, () => '');
    throw new Error(`${resp.status} ${detail ?? ''}`.trim());
  }
  return resp;
}
const json = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The app's normal sign-in window. Must be called straight from a tap. */
function signIn() {
  return new Promise((resolve, reject) => {
    if (!window.google?.accounts?.oauth2) { reject(new Error('Google sign-in is still loading, so wait a moment and tap again')); return; }
    window.google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: (r) => (r?.access_token ? resolve(r.access_token) : reject(new Error(r?.error ?? 'no token'))),
      error_callback: (e) => reject(new Error(e?.type ?? 'unknown')),
    }).requestAccessToken({ prompt: '' });
  });
}

/** Runs a step; a failure becomes a line in the results. */
async function step(what, fn) {
  try { return await fn(); } catch (e) { say(`${what}: ${e?.message ?? e}`, 'bad'); return undefined; }
}

// ---------------------------------------------------------------- joining

const redirectUri = `${location.origin}/picker-test/`;

function openPicker(responseType) {
  const state = crypto.randomUUID();
  set('state', state);
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    scope: SCOPE,
    redirect_uri: redirectUri,
    response_type: responseType,
    prompt: 'consent',
    trigger_onepick: 'true',
    state,
  });
  const code = $('fileCode').value.trim();
  if (code) params.set('file_ids', code);
  location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

async function checkFile(token, id, label) {
  const meta = await step(`${label}: open the file`, async () =>
    (await drive(token, `${API}/${encodeURIComponent(id)}?fields=name,ownedByMe,capabilities(canEdit),owners(displayName)`)).json());
  if (!meta) return;
  say(`${label}: found ${meta.name}, kept in ${meta.ownedByMe ? 'your own' : `${meta.owners?.[0]?.displayName ?? 'someone else'}'s`} Google Drive`);
  if (meta.name !== NAME) { say(`That isn't ${NAME}, so it was left alone`, 'bad'); return; }
  const read = await step(`${label}: read the file`, async () => (await drive(token, `${API}/${encodeURIComponent(id)}?alt=media`)).json());
  if (!read) return;
  say(`${label}: read the file`);
  if (!meta.capabilities?.canEdit) { say(`${label}: shared as view only, so it can't be changed`, 'bad'); return; }
  const saved = await step(`${label}: save a change`, () =>
    drive(token, `${UPLOAD}/${encodeURIComponent(id)}?uploadType=media`, json('PATCH', { ...read, changedBy: label, changedAt: new Date().toISOString() })));
  if (saved) say(`${label}: saved a change`);
}

async function handleReturn() {
  const back = new URLSearchParams(location.search);
  for (const [k, v] of new URLSearchParams(location.hash.slice(1))) back.set(k, v);
  if (!['state', 'error', 'picked_file_ids', 'access_token', 'code'].some((k) => back.has(k))) return;
  history.replaceState(null, '', location.pathname); // the sign-in doesn't stay in the address

  const expected = get('state');
  set('state', null);
  if (!expected) { say('Came back from Google in a different window from the one you started in', 'bad'); return; }
  if (back.get('state') !== expected) { say("Google's reply didn't match this request, so it was ignored", 'bad'); return; }
  say('Came back from Google to the same place');
  if (back.get('error')) { say(`Google said: ${back.get('error')}`, 'bad'); return; }
  const id = (back.get('picked_file_ids') ?? '').split(',')[0];
  if (!id) { say('No file was picked', 'bad'); return; }
  say('Google passed back the picked file');
  set('picked', id);
  $('again').disabled = false;
  if (back.get('access_token')) await checkFile(back.get('access_token'), id, 'Picker sign-in');
  else say('Now tap "Check again with the normal sign-in"', 'muted');
}

$('pick').onclick = () => openPicker('token');
$('pickCode').onclick = () => openPicker('code');
$('again').onclick = () => step('Normal sign-in', async () => checkFile(await signIn(), get('picked'), 'Normal sign-in'));

// ---------------------------------------------------------------- sharing

let ownerToken = null;
let made = get('made');

$('make').onclick = () => step('Make the test file', async () => {
  ownerToken = await signIn();
  if (made) {
    const still = await drive(ownerToken, `${API}/${made}?fields=trashed`).then((r) => r.json(), () => null);
    if (!still || still.trashed) made = null;
  }
  if (made) say('The test file is already there, so it was kept');
  else {
    made = (await (await drive(ownerToken, `${API}?fields=id`, json('POST', { name: NAME, mimeType: 'application/json' }))).json()).id;
    set('made', made);
    await drive(ownerToken, `${UPLOAD}/${made}?uploadType=media`, json('PATCH', { test: 'Google file picker test' }));
    say(`Made ${NAME} in your Google Drive`);
  }
  say(`File code, in case it's needed: ${made}`, 'muted');
  for (const b of ['share', 'arrived', 'remove']) $(b).disabled = false;
});

$('share').onclick = () => step('Share the test file', async () => {
  const email = $('email').value.trim();
  if (!$('email').checkValidity() || !email) throw new Error('type their Google email first');
  await drive(ownerToken, `${API}/${made}/permissions?sendNotificationEmail=false`, json('POST', { type: 'user', role: 'writer', emailAddress: email }));
  say('Shared it, and they can edit it');
});

$('arrived').onclick = () => step('Check their change', async () => {
  const file = await (await drive(ownerToken, `${API}/${made}?alt=media`)).json();
  if (file.changedBy) say(`Their change arrived (${file.changedBy}, ${new Date(file.changedAt).toLocaleTimeString('en-GB')})`);
  else say('No change from them yet', 'muted');
});

$('remove').onclick = () => step('Remove the test file', async () => {
  await drive(ownerToken, `${API}/${made}`, json('PATCH', { trashed: true }));
  made = null;
  set('made', null);
  for (const b of ['share', 'arrived', 'remove']) $(b).disabled = true;
  say("The test file is in your Drive's bin");
});

// ---------------------------------------------------------------- start

const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
say(installed ? 'Running as an installed app' : 'Running in a browser tab (on the iPhone, open it from the Home Screen icon)', installed ? 'ok' : 'muted');
$('again').disabled = !get('picked');
handleReturn();
