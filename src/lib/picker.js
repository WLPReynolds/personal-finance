/**
 * v0.16.2: Google's file picker, for joining a joint account kept in someone
 * else's Drive. Under the drive.file permission this app can't see a shared
 * file until the person has picked it here once.
 *
 * It is the full-page picker (trigger_onepick), NOT the one that opens inside
 * the page: that one needs third-party cookies, which an installed iPhone app
 * blocks. The app leaves for Google and is reloaded at the redirect address
 * with the answer in the address. Proved on an iPhone, 1 Jan 2027 (v0.16.1).
 *   https://developers.google.com/workspace/drive/picker/guides/desktop-mobile-picker
 * The redirect address must be listed on the Google client, slash included.
 */
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const MAX_AGE_MS = 60 * 60 * 1000; // an answer is only expected for so long
const PARTS = ['access_token', 'picked_file_ids'];

export function pickerUrl({ clientId, scope, redirectUri, state, loginHint = null }) {
  const params = new URLSearchParams({
    client_id: clientId, scope, redirect_uri: redirectUri, response_type: 'token', prompt: 'consent', trigger_onepick: 'true', state,
  });
  if (loginHint) params.set('login_hint', loginHint);
  return `${AUTH_URL}?${params}`;
}

/** Is this page load the answer from the picker? (Nothing else puts these in the address.) */
export function isPickerReturn({ search = '', hash = '' }) {
  const p = answer({ search, hash });
  return p.has('state') && (p.has('error') || PARTS.some((k) => p.has(k)));
}

function answer({ search, hash }) {
  const p = new URLSearchParams(search);
  for (const [k, v] of new URLSearchParams(hash.replace(/^#/, ''))) p.set(k, v);
  return p;
}

/**
 * @param {{search: string, hash: string}} address
 * @param {{state: string, at: number}|null} asked  what this device noted when it opened the picker
 * @returns {{ fileId: string, token: string, expiresIn: number } | { problem: 'unexpected'|'cancelled'|'nothing-picked' }}
 */
export function readPickerReturn(address, asked, now = Date.now()) {
  const p = answer(address);
  if (!asked?.state || p.get('state') !== asked.state || now - asked.at > MAX_AGE_MS) return { problem: 'unexpected' };
  if (p.get('error')) return { problem: 'cancelled' };
  const fileId = (p.get('picked_file_ids') ?? '').split(',')[0].trim();
  const token = p.get('access_token');
  if (!fileId || !token) return { problem: 'nothing-picked' };
  return { fileId, token, expiresIn: Number(p.get('expires_in')) || 3600 };
}

/** Why a picked file can't be joined, in words for the person, or null if it can. `info` is drive.fileInfo's. */
export function joinProblem(info, ledger, isJoint) {
  if (!info) return 'That file couldn’t be opened. Ask the person who shared it to check it’s still shared with you.';
  if (!isJoint(ledger)) return `“${info.name}” isn’t a joint account file. Choose the one called joint.json.`;
  if (info.ownedByMe) return 'That joint account is kept in your own Google Drive, so there’s nothing to join. Use “Set up a new joint account” instead: it finds this one.';
  if (!info.canEdit) return 'That file is shared with you to view only. Ask the person who shared it to share it from their app, so you can both make changes.';
  if (!ledger.accounts.length) return 'That joint account isn’t set up yet. Ask the person who shared it to give it an opening balance first.';
  return null;
}
