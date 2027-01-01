/**
 * Google Drive REST adapter for the sync engine (Drive API v3, plain fetch).
 * With the drive.file scope the app only sees files and folders it created,
 * so searches below never touch anything else in your Drive.
 */
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

async function call(token, url, { method = 'GET', headers = {}, body } = {}) {
  let resp;
  try {
    resp = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body });
  } catch {
    throw new Error("Couldn't reach Google Drive — check your connection");
  }
  if (resp.status === 401) {
    const err = new Error('Google sign-in expired');
    err.auth = true;
    throw err;
  }
  return resp;
}

async function failed(resp, what) {
  let detail = '';
  try { detail = (await resp.json())?.error?.message ?? ''; } catch { /* no body */ }
  return new Error(`Drive ${what} failed (${resp.status}${detail ? `: ${detail}` : ''})`);
}

const q = (s) => encodeURIComponent(s);
const lit = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export const googleDrive = {
  async folderExists(token, id) {
    const resp = await call(token, `${API}/files/${id}?fields=id,trashed,mimeType`);
    if (resp.status === 404) return false;
    if (!resp.ok) throw await failed(resp, 'folder check');
    const f = await resp.json();
    return !f.trashed && f.mimeType === FOLDER_MIME;
  },

  /** Folder `name` inside parentId (default: the top of My Drive), created if missing. */
  async findOrCreateFolder(token, name, parentId = 'root') {
    const query = `mimeType=${lit(FOLDER_MIME)} and name=${lit(name)} and trashed=false and ${lit(parentId)} in parents`;
    const found = await call(token, `${API}/files?q=${q(query)}&fields=files(id)&spaces=drive`);
    if (!found.ok) throw await failed(found, 'folder search');
    const files = (await found.json()).files ?? [];
    if (files.length) return files[0].id;
    const created = await call(token, `${API}/files?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parentId === 'root' ? { name, mimeType: FOLDER_MIME } : { name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
    if (!created.ok) throw await failed(created, 'folder create');
    return (await created.json()).id;
  },

  /** { id, version } or null if the file is gone / in the bin. */
  async getMeta(token, id) {
    const resp = await call(token, `${API}/files/${id}?fields=id,version,trashed`);
    if (resp.status === 404) return null;
    if (!resp.ok) throw await failed(resp, 'file check');
    const f = await resp.json();
    return f.trashed ? null : { id: f.id, version: String(f.version) };
  },

  /** v0.16.2: who a file belongs to and what this person may do with it, or null if it can't be seen. */
  async fileInfo(token, id) {
    const resp = await call(token, `${API}/files/${q(id)}?fields=name,ownedByMe,trashed,capabilities(canEdit),owners(displayName)`);
    if (resp.status === 404) return null;
    if (!resp.ok) throw await failed(resp, 'file check');
    const f = await resp.json();
    return f.trashed ? null : { name: f.name, ownedByMe: Boolean(f.ownedByMe), canEdit: Boolean(f.capabilities?.canEdit), ownerName: f.owners?.[0]?.displayName ?? null };
  },

  /** v0.16.2: who else one of the app's own files is shared with → [{ id, email, name, canEdit }]. */
  async listShares(token, id) {
    const resp = await call(token, `${API}/files/${id}/permissions?fields=permissions(id,type,role,emailAddress,displayName,deleted)&pageSize=100`);
    if (!resp.ok) throw await failed(resp, 'sharing check');
    return ((await resp.json()).permissions ?? [])
      .filter((p) => p.type === 'user' && p.role !== 'owner' && !p.deleted)
      .map((p) => ({ id: p.id, email: p.emailAddress ?? '', name: p.displayName ?? '', canEdit: p.role === 'writer' }));
  },

  /** v0.16.2: lets one person, by Google email, read and change the file. No email is sent: the app shows the next steps. */
  async shareFile(token, id, email) {
    const resp = await call(token, `${API}/files/${id}/permissions?sendNotificationEmail=false&fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }),
    });
    if (!resp.ok) throw await failed(resp, 'sharing');
  },

  async unshareFile(token, id, shareId) {
    const resp = await call(token, `${API}/files/${id}/permissions/${q(shareId)}`, { method: 'DELETE' });
    if (!resp.ok && resp.status !== 404) throw await failed(resp, 'stop sharing');
  },

  async findFile(token, folderId, name) {
    const query = `${lit(folderId)} in parents and name=${lit(name)} and trashed=false`;
    const resp = await call(token, `${API}/files?q=${q(query)}&fields=files(id,version)&orderBy=createdTime&spaces=drive`);
    if (!resp.ok) throw await failed(resp, 'file search');
    const f = ((await resp.json()).files ?? [])[0];
    return f ? { id: f.id, version: String(f.version) } : null;
  },

  /**
   * v0.11: files called `name` anywhere this app can see (oldest first) → [{ id, version }].
   * Used for the ticket tracker's transport-estimates.json — it shares this
   * app's Google client, so its files are visible under drive.file.
   */
  async findFilesByName(token, name) {
    const query = `name=${lit(name)} and trashed=false`;
    const resp = await call(token, `${API}/files?q=${q(query)}&fields=files(id,version)&orderBy=createdTime&spaces=drive`);
    if (!resp.ok) throw await failed(resp, 'file search');
    return ((await resp.json()).files ?? []).map((f) => ({ id: f.id, version: String(f.version) }));
  },

  async download(token, id) {
    const resp = await call(token, `${API}/files/${id}?alt=media`);
    if (!resp.ok) throw await failed(resp, 'download');
    return resp.text();
  },

  async createFile(token, folderId, name, text) {
    const boundary = `finance-${Math.random().toString(36).slice(2)}`;
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      JSON.stringify({ name, parents: [folderId], mimeType: 'application/json' }) +
      `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
    const resp = await call(token, `${UPLOAD}/files?uploadType=multipart&fields=id,version`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    if (!resp.ok) throw await failed(resp, 'upload');
    const f = await resp.json();
    return { id: f.id, version: String(f.version) };
  },

  /**
   * v0.15.31: a receipt (photo or PDF) as an ordinary file → { id }.
   * Google allows 5 MB in one request; bigger ones use its two-step upload.
   */
  async createBlobFile(token, folderId, name, blob, type) {
    const meta = JSON.stringify({ name, parents: [folderId], mimeType: type });
    let resp;
    if (blob.size <= 5 * 1024 * 1024 - 2048) {
      const boundary = `finance-${Math.random().toString(36).slice(2)}`;
      resp = await call(token, `${UPLOAD}/files?uploadType=multipart&fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: new Blob([
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
          blob, `\r\n--${boundary}--`]),
      });
    } else {
      const start = await call(token, `${UPLOAD}/files?uploadType=resumable&fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type },
        body: meta,
      });
      if (!start.ok) throw await failed(start, 'receipt upload');
      const where = start.headers.get('Location');
      if (!where) throw new Error('Drive receipt upload failed (no upload address)');
      resp = await call(token, where, { method: 'PUT', headers: { 'Content-Type': type }, body: blob });
    }
    if (!resp.ok) throw await failed(resp, 'receipt upload');
    return { id: (await resp.json()).id };
  },

  /** v0.15.31: a receipt's contents, or null if the file has gone. */
  async downloadBlob(token, id) {
    const resp = await call(token, `${API}/files/${id}?alt=media`);
    if (resp.status === 404) return null;
    if (!resp.ok) throw await failed(resp, 'receipt download');
    return resp.blob();
  },

  async updateFile(token, id, text) {
    const resp = await call(token, `${UPLOAD}/files/${id}?uploadType=media&fields=id,version`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: text,
    });
    if (!resp.ok) throw await failed(resp, 'save');
    const f = await resp.json();
    return { id: f.id, version: String(f.version) };
  },

  /** v0.9 backups: files directly inside a folder → [{ id, name, createdTime, size }]. */
  async listFiles(token, folderId) {
    const query = `${lit(folderId)} in parents and trashed=false`;
    const out = [];
    let pageToken = '';
    do {
      const resp = await call(token, `${API}/files?q=${q(query)}&fields=nextPageToken,files(id,name,createdTime,size)&pageSize=1000&spaces=drive${pageToken ? `&pageToken=${q(pageToken)}` : ''}`);
      if (!resp.ok) throw await failed(resp, 'backup list');
      const body = await resp.json();
      out.push(...(body.files ?? []));
      pageToken = body.nextPageToken ?? '';
    } while (pageToken);
    return out;
  },

  /** Drive copies the file itself — nothing is downloaded. → { id } */
  async copyFile(token, id, folderId, name) {
    const resp = await call(token, `${API}/files/${id}/copy?fields=id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parents: [folderId] }),
    });
    if (!resp.ok) throw await failed(resp, 'backup copy');
    return { id: (await resp.json()).id };
  },

  /** Permanently removes one of the app's own files (old backups). */
  async deleteFile(token, id) {
    const resp = await call(token, `${API}/files/${id}`, { method: 'DELETE' });
    if (!resp.ok && resp.status !== 404) throw await failed(resp, 'backup delete');
  },

  /** v0.14.8: moves one of the app's own files to Drive's bin (recoverable there for 30 days). */
  async trashFile(token, id) {
    const resp = await call(token, `${API}/files/${id}?fields=id`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    });
    if (!resp.ok && resp.status !== 404) throw await failed(resp, 'move to bin');
  },

  /** Signed-in account's email (used only to skip the account picker next time). */
  async whoAmI(token) {
    const resp = await call(token, `${API}/about?fields=user(emailAddress)`);
    if (!resp.ok) return null;
    return (await resp.json())?.user?.emailAddress ?? null;
  },
};
