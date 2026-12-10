// Storage. Two backends with the same shape:
//   BrowserStore: notes in IndexedDB (works everywhere, offline).
//   FolderStore:  a real folder of .md files on disk (Chrome/Edge desktop),
//                 so agents and other tools can read the same files.
// A note is { path: "02-Projects/Thing.md", content: "...", mtime: 1700000000000 }.

const DB_NAME = 'vault';
const DB_VER = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('notes')) db.createObjectStore('notes', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise;
const db = () => (dbPromise ||= openDB());

function tx(store, mode, fn) {
  return db().then(d => new Promise((resolve, reject) => {
    const t = d.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
  }));
}
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const meta = {
  get: k => tx('meta', 'readonly', s => reqP(s.get(k))),
  set: (k, v) => tx('meta', 'readwrite', s => { s.put(v, k); }),
  del: k => tx('meta', 'readwrite', s => { s.delete(k); }),
};

export class BrowserStore {
  kind = 'browser';
  label = 'This browser';
  async list() {
    const notes = await tx('notes', 'readonly', s => reqP(s.getAll()));
    const folders = (await meta.get('folders')) || [];
    return { notes, folders };
  }
  async write(note) { await tx('notes', 'readwrite', s => { s.put(note); }); }
  async remove(path) { await tx('notes', 'readwrite', s => { s.delete(path); }); }
  async addFolder(name) {
    const f = new Set((await meta.get('folders')) || []);
    f.add(name);
    await meta.set('folders', [...f].sort());
  }
  async removeFolder(name) {
    const f = ((await meta.get('folders')) || []).filter(x => x !== name && !x.startsWith(name + '/'));
    await meta.set('folders', f);
  }
}

export class FolderStore {
  kind = 'folder';
  constructor(handle) { this.root = handle; this.label = handle.name; }

  static supported() { return 'showDirectoryPicker' in window; }

  async permitted() {
    return (await this.root.queryPermission({ mode: 'readwrite' })) === 'granted';
  }
  async askPermission() {
    return (await this.root.requestPermission({ mode: 'readwrite' })) === 'granted';
  }

  async list() {
    const notes = [], folders = [];
    const walk = async (dir, prefix) => {
      for await (const [name, h] of dir.entries()) {
        if (name.startsWith('.')) continue; // skip .obsidian, .git, .trash
        const p = prefix ? `${prefix}/${name}` : name;
        if (h.kind === 'directory') { folders.push(p); await walk(h, p); }
        else if (name.toLowerCase().endsWith('.md')) {
          const f = await h.getFile();
          notes.push({ path: p, content: await f.text(), mtime: f.lastModified });
        }
      }
    };
    await walk(this.root, '');
    return { notes, folders };
  }

  async dirFor(path, create) {
    const parts = path.split('/'); parts.pop();
    let d = this.root;
    for (const part of parts) d = await d.getDirectoryHandle(part, { create });
    return d;
  }
  async write(note) {
    const d = await this.dirFor(note.path, true);
    const fh = await d.getFileHandle(note.path.split('/').pop(), { create: true });
    const w = await fh.createWritable();
    await w.write(note.content);
    await w.close();
  }
  async remove(path) {
    try { const d = await this.dirFor(path, false); await d.removeEntry(path.split('/').pop()); } catch {}
  }
  async addFolder(name) {
    let d = this.root;
    for (const part of name.split('/')) d = await d.getDirectoryHandle(part, { create: true });
  }
  async removeFolder(name) {
    const parts = name.split('/'); const last = parts.pop();
    let d = this.root;
    for (const part of parts) d = await d.getDirectoryHandle(part);
    await d.removeEntry(last, { recursive: true });
  }
}

// SupabaseStore: notes in your own Supabase project (Postgres), behind a
// sign-in. Talks to Supabase's REST and Auth APIs directly with fetch, so no
// extra library is needed. Row Level Security (see supabase.sql) means each
// account can only ever read or change its own rows.
// Saved in meta 'supabase': { url, key, session } where session holds the tokens.
export class SupabaseStore {
  kind = 'cloud';
  constructor(cfg) { this.cfg = cfg; this.label = cfg.session?.user?.email || 'Supabase'; }

  static cleanUrl(u) { return u.trim().replace(/\/+$/, '').replace(/\/(rest|auth)\/v1$/, ''); }

  static async auth(url, key, kind, email, password) {
    url = SupabaseStore.cleanUrl(url);
    const endpoint = kind === 'signup' ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
    const res = await fetch(url + endpoint, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.msg || body.error_description || body.message || `Sign-in failed (${res.status})`);
    if (!body.access_token) throw new Error('Account created. Confirm the email Supabase sent you, then sign in.');
    return { url, key, session: SupabaseStore.session(body) };
  }

  static session(b) {
    return { access_token: b.access_token, refresh_token: b.refresh_token,
      expires_at: b.expires_at || Math.floor(Date.now() / 1000) + (b.expires_in || 3600),
      user: { id: b.user?.id, email: b.user?.email } };
  }

  // Returns true if the saved session still works (refreshing it if needed).
  async ready() { try { await this.token(); return true; } catch { return false; } }

  async token() {
    const s = this.cfg.session;
    if (!s) throw new Error('Signed out');
    if (s.expires_at * 1000 > Date.now() + 60_000) return s.access_token;
    const res = await fetch(this.cfg.url + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      headers: { apikey: this.cfg.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    if (!res.ok) throw new Error('Signed out');
    this.cfg.session = SupabaseStore.session(await res.json());
    await meta.set('supabase', this.cfg);
    return this.cfg.session.access_token;
  }

  async api(path, opts = {}) {
    const res = await fetch(this.cfg.url + '/rest/v1/' + path, {
      ...opts,
      headers: { apikey: this.cfg.key, Authorization: 'Bearer ' + await this.token(), 'Content-Type': 'application/json', ...opts.headers },
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      throw new Error(b.message || `Supabase error ${res.status}`);
    }
    return res.status === 204 || opts.method && opts.method !== 'GET' ? null : res.json();
  }

  async all(table, select) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = await this.api(`${table}?select=${select}&order=${select.split(',')[0]}&limit=1000&offset=${from}`);
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }

  async list() {
    const [notes, folders] = await Promise.all([this.all('notes', 'path,content,mtime'), this.all('folders', 'name')]);
    return { notes, folders: folders.map(f => f.name) };
  }
  async write(note) {
    await this.api('notes?on_conflict=user_id,path', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: this.cfg.session.user.id, path: note.path, content: note.content, mtime: note.mtime || Date.now() }),
    });
  }
  async remove(path) { await this.api('notes?path=eq.' + encodeURIComponent(path), { method: 'DELETE' }); }
  async addFolder(name) {
    await this.api('folders?on_conflict=user_id,name', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: this.cfg.session.user.id, name }),
    });
  }
  async removeFolder(name) {
    await this.api('folders?name=eq.' + encodeURIComponent(name), { method: 'DELETE' });
    await this.api('folders?name=like.' + encodeURIComponent(name + '/*'), { method: 'DELETE' });
  }
}

// Which backend is active. Returns { store, needsPermission, needsSignIn }.
export async function loadStore() {
  const sb = await meta.get('supabase');
  if (sb?.session) {
    const store = new SupabaseStore(sb);
    return { store, needsPermission: false, needsSignIn: !(await store.ready()) };
  }
  const handle = await meta.get('folderHandle');
  if (handle) {
    const fs = new FolderStore(handle);
    return { store: fs, needsPermission: !(await fs.permitted()) };
  }
  return { store: new BrowserStore(), needsPermission: false };
}

export const supabaseConfig = async () => (await meta.get('supabase')) || null;
export async function useSupabase(cfg) { await meta.del('folderHandle'); await meta.set('supabase', cfg); }
async function signOutSupabase() {
  const sb = await meta.get('supabase');
  if (sb) { delete sb.session; await meta.set('supabase', sb); } // keep URL + key so you don't retype them
}
export async function useFolder(handle) { await signOutSupabase(); await meta.set('folderHandle', handle); }
export async function useBrowser() { await signOutSupabase(); await meta.del('folderHandle'); }

// ---- zip export (store-only, no compression) ----
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = b => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function zip(files) { // files: [{ path, content }]
  const enc = new TextEncoder();
  const chunks = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.path), data = enc.encode(f.content), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true);
    chunks.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(c, name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, size, true); e.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, e], { type: 'application/zip' });
}
