// Offline copy: keeps the last known notes on this device, so Vault opens and
// lets you write with no internet. Changes made offline wait in a queue and are
// sent to Supabase, in order, as soon as the connection is back.

const DB = 'vault-offline';
let dbp;
function idb() {
  return dbp ||= new Promise((res, rej) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => { q.result.createObjectStore('kv'); q.result.createObjectStore('queue', { autoIncrement: true }); };
    q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
  });
}
async function run(name, mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction(name, mode); const r = fn(t.objectStore(name));
    t.oncomplete = () => res(r?.result); t.onerror = () => rej(t.error);
  });
}
async function queued() {
  const d = await idb();
  return new Promise(res => {
    const out = []; const c = d.transaction('queue').objectStore('queue').openCursor();
    c.onsuccess = () => { const cur = c.result; if (cur) { out.push([cur.key, cur.value]); cur.continue(); } else res(out); };
    c.onerror = () => res(out);
  });
}
export const isNetworkError = e => e instanceof TypeError || /Failed to fetch|NetworkError|Load failed|offline/i.test(e?.message || '');

// Wraps a Store's note methods. onState(offline, pendingCount) is called whenever that changes.
export function withOffline(store, onState = () => {}) {
  const key = 'snap:' + store.cfg.session.user.id;
  const real = Object.fromEntries(['list', 'write', 'remove', 'addFolder', 'removeFolder'].map(f => [f, store[f].bind(store)]));
  let snap = null, offline = false, flushing = null;
  const tell = async v => { offline = v; onState(v, (await queued()).length); };
  const keep = () => run('kv', 'readwrite', s => s.put(snap, key)).catch(() => {});

  function apply(fn, args) {
    if (!snap) return;
    if (fn === 'write') {
      const n = args[0], row = { path: n.path, content: n.content, mtime: n.mtime || Date.now() };
      const i = snap.notes.findIndex(x => x.path === n.path);
      if (i >= 0) snap.notes[i] = row; else snap.notes.push(row);
    }
    if (fn === 'remove') snap.notes = snap.notes.filter(x => x.path !== args[0]);
    if (fn === 'addFolder' && !snap.folders.includes(args[0])) snap.folders.push(args[0]);
    if (fn === 'removeFolder') snap.folders = snap.folders.filter(f => f !== args[0] && !f.startsWith(args[0] + '/'));
    keep();
  }

  function flush() {
    return flushing ||= (async () => {
      try {
        for (const [k, op] of await queued()) {
          try { await real[op.fn](...op.args); }
          catch (e) { if (isNetworkError(e)) { await tell(true); return false; } console.error('Dropped a change Supabase refused:', op, e); }
          await run('queue', 'readwrite', s => s.delete(k));
        }
        await tell(false); return true;
      } finally { flushing = null; }
    })();
  }

  store.list = async () => {
    await flush().catch(() => {});
    try {
      const r = await real.list();
      // keep any change still waiting to be sent on top of what the server has
      const waiting = (await queued()).map(([, op]) => op);
      snap = { notes: r.notes, folders: r.folders };
      for (const op of waiting) apply(op.fn, op.args);
      keep(); if (!waiting.length) await tell(false);
      return { notes: [...snap.notes], folders: [...snap.folders] };
    } catch (e) {
      if (!isNetworkError(e)) throw e;
      snap = await run('kv', 'readonly', s => s.get(key));
      if (!snap) throw e;
      await tell(true);
      return { notes: [...snap.notes], folders: [...snap.folders] };
    }
  };

  for (const fn of ['write', 'remove', 'addFolder', 'removeFolder']) {
    store[fn] = async (...args) => {
      apply(fn, args);
      if (offline || !navigator.onLine || (await queued()).length) {
        await run('queue', 'readwrite', s => s.add({ fn, args }));
        await tell(true); flush(); return;
      }
      try { await real[fn](...args); }
      catch (e) {
        if (!isNetworkError(e)) throw e;
        await run('queue', 'readwrite', s => s.add({ fn, args }));
        await tell(true);
      }
    };
  }

  addEventListener('online', () => flush());
  setInterval(() => { if (offline) flush(); }, 20000);
  store.flush = flush;
  return store;
}
