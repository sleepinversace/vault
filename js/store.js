// Storage: notes live in your own Supabase project (Postgres), behind a sign-in.
// Talks to Supabase's Auth and REST APIs with fetch, so no library is needed.
// Row Level Security (supabase.sql) means each account only sees its own rows.
//
// The sign-in (project URL, public key, tokens) is remembered in this browser's
// IndexedDB so you stay signed in. A note is { path, content, mtime }.

const DB = 'vault-config';

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function kv(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction('kv', mode), r = fn(t.objectStore('kv'));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
  });
}
export const config = {
  get: () => kv('readonly', s => s.get('supabase')),
  set: v => kv('readwrite', s => s.put(v, 'supabase')),
};

const cleanUrl = u => u.trim().replace(/\/+$/, '').replace(/\/(rest|auth)\/v1$/, '');
const session = b => ({
  access_token: b.access_token, refresh_token: b.refresh_token,
  expires_at: b.expires_at || Math.floor(Date.now() / 1000) + (b.expires_in || 3600),
  user: { id: b.user?.id, email: b.user?.email },
});

export async function signIn(url, key, email, password, create = false) {
  url = cleanUrl(url);
  const res = await fetch(url + (create ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password'), {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.msg || body.error_description || body.message || `Sign-in failed (${res.status})`);
  if (!body.access_token) throw new Error('Account created. Confirm the email Supabase sent you, then sign in.');
  const cfg = { url, key, session: session(body) };
  await config.set(cfg);
  return new Store(cfg);
}

export async function signOut() {
  const cfg = await config.get();
  if (cfg) { delete cfg.session; await config.set(cfg); } // keep URL + key so only email/password are needed next time
}

// Earlier versions kept the sign-in in the 'vault' database's 'meta' store; carry it over once.
async function fromOldVersion() {
  if (!(await indexedDB.databases?.())?.some(d => d.name === 'vault')) return null;
  const db = await new Promise(r => { const q = indexedDB.open('vault'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
  if (!db?.objectStoreNames.contains('meta')) { db?.close(); return null; }
  const old = await new Promise(r => { const q = db.transaction('meta').objectStore('meta').get('supabase'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); });
  db.close();
  if (old?.url && old?.key) { await config.set(old); return old; }
  return null;
}

// Returns a ready Store, or null if signed out / the session can't be renewed.
export async function restore() {
  const cfg = (await config.get()) || (await fromOldVersion());
  if (!cfg?.session) return null;
  const s = new Store(cfg);
  // With no internet the sign-in can't be renewed yet — keep it and work offline.
  try { await s.token(); return s; } catch (e) { return e instanceof TypeError || !navigator.onLine ? s : null; }
}

export class Store {
  constructor(cfg) { this.cfg = cfg; }
  get email() { return this.cfg.session?.user?.email || ''; }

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
    this.cfg.session = session(await res.json());
    await config.set(this.cfg);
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
    return opts.method && opts.method !== 'GET' ? null : res.json();
  }

  // Pictures live in the private "files" bucket, in a folder named after your account.
  fileUrlFor(name, read = false) {
    return `${this.cfg.url}/storage/v1/object/${read ? 'authenticated/' : ''}files/${this.cfg.session.user.id}/${encodeURIComponent(name)}`;
  }
  async upload(name, blob) {
    const res = await fetch(this.fileUrlFor(name), {
      method: 'POST', body: blob,
      headers: { apikey: this.cfg.key, Authorization: 'Bearer ' + await this.token(), 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'true' },
    });
    if (!res.ok) { const b = await res.json().catch(() => ({})); throw new Error(b.message || b.error || `Upload failed (${res.status})`); }
  }
  async download(name) {
    const res = await fetch(this.fileUrlFor(name, true), { headers: { apikey: this.cfg.key, Authorization: 'Bearer ' + await this.token() } });
    if (!res.ok) throw new Error(`Not found (${res.status})`);
    return res.blob();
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

  // ---- money ----
  moneyAll() { return this.all('money_tx', 'id,date,description,amount,balance,category,seq'); }
  async moneyAdd(rows) {
    const uid = this.cfg.session.user.id;
    for (let i = 0; i < rows.length; i += 500) {
      await this.api('money_tx?on_conflict=user_id,id', {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify(rows.slice(i, i + 500).map(r => ({ ...r, user_id: uid }))),
      });
    }
  }
  async moneySettings() { return (await this.api('money_settings?select=data'))[0]?.data || {}; }
  async saveMoneySettings(data) {
    await this.api('money_settings?on_conflict=user_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: this.cfg.session.user.id, data }),
    });
  }
}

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
