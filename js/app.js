import { restore, signIn, signOut, config, zip } from './store.js';
import { parseLinks, parseTags } from './md.js';
import { createEditor } from './editor.js';
import { createGraph, PALETTE } from './graph.js';
import { importPaths } from './paths.js';
import { createMoney } from './money.js';
import { withOffline } from './offline.js';
let money = null;

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
};
const icon = id => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.innerHTML = `<use href="#i-${id}"/>`; return s; };

const state = {
  store: null,
  notes: new Map(),     // path -> { path, content, mtime }
  folders: new Set(),
  current: null,
  view: 'home',
  collapsed: new Set(JSON.parse(localStorage.getItem('collapsed') || '[]')),
  graphOpts: { tags: false, orphans: true, local: false, hidden: new Set() },
};

// ---------- helpers ----------
const titleOf = p => p.split('/').pop().replace(/\.md$/i, '');
const folderOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const joinPath = (folder, title) => (folder ? folder + '/' : '') + title + '.md';
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cleanTitle = t => t.replace(/[\\/:*?"<>|#^[\]]/g, '').trim();
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const ago = t => {
  const s = (Date.now() - t) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 7) return `${Math.round(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
};
const words = s => (s.replace(/^---[\s\S]*?---/, '').replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/[#>*=`_\-[\]!]/g, ' ').match(/\S+/g) || []).length;

let titleIndex = new Map();
function reindex() {
  titleIndex = new Map();
  const paths = [...state.notes.keys()].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  for (const p of paths) {
    const t = titleOf(p).toLowerCase();
    if (!titleIndex.has(t)) titleIndex.set(t, p);
    titleIndex.set(p.toLowerCase().replace(/\.md$/, ''), p);
  }
}
const resolve = target => titleIndex.get(target.toLowerCase().replace(/\.md$/, '')) || null;

function groupColor() {
  const groups = [...new Set([...allFolders()].map(f => f.split('/')[0]).concat([...state.notes.keys()].map(p => p.includes('/') ? p.split('/')[0] : '/')))].sort();
  return g => PALETTE[groups.indexOf(g) % (PALETTE.length - 1)] || PALETTE[PALETTE.length - 1];
}
const allFolders = () => {
  const f = new Set(state.folders);
  for (const p of state.notes.keys()) { let d = folderOf(p); while (d) { f.add(d); d = folderOf(d); } }
  return [...f].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
};

function toast(msg) {
  const t = el('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 2400);
  setTimeout(() => t.remove(), 2800);
}

// ---------- saving ----------
function setStatus(s) { const e = $('#status'); e.textContent = s; e.dataset.state = s === 'Saved' ? 'ok' : s === 'Not saved' ? 'bad' : 'busy'; }

async function saveNote(note) {
  note.mtime = Date.now();
  state.notes.set(note.path, note);
  try { await state.store.write(note); if (note.path === state.current) setStatus('Saved'); }
  catch (e) { console.error(e); setStatus('Not saved'); toast('Could not save: ' + e.message); }
}

async function createNote(title, folder, content = '') {
  title = cleanTitle(title) || 'Untitled';
  let path = joinPath(folder, title), i = 2;
  while (state.notes.has(path)) path = joinPath(folder, `${title} ${i++}`);
  await saveNote({ path, content, mtime: Date.now() });
  if (folder && !state.folders.has(folder)) { state.folders.add(folder); state.store.addFolder(folder).catch(() => {}); }
  reindex(); renderTree();
  return path;
}

async function renameNote(oldPath, newTitle, newFolder = folderOf(oldPath)) {
  newTitle = cleanTitle(newTitle);
  const oldTitle = titleOf(oldPath);
  if (!newTitle) return oldPath;
  const newPath = joinPath(newFolder, newTitle);
  if (newPath === oldPath) return oldPath;
  if (state.notes.has(newPath)) { toast(`"${newTitle}" already exists there`); return oldPath; }
  const note = state.notes.get(oldPath);
  await state.store.write({ ...note, path: newPath });
  await state.store.remove(oldPath);
  state.notes.delete(oldPath);
  state.notes.set(newPath, { ...note, path: newPath });
  if (newTitle !== oldTitle) { // keep links pointing at it
    const re = new RegExp('(!?\\[\\[)' + escRe(oldTitle) + '(?=[#|\\]])', 'gi');
    let n = 0;
    for (const other of [...state.notes.values()]) {
      if (re.test(other.content)) { re.lastIndex = 0; await saveNote({ ...other, content: other.content.replace(re, `$1${newTitle}`) }); n++; }
    }
    if (n) toast(`Updated links in ${n} note${n > 1 ? 's' : ''}`);
  }
  if (state.current === oldPath) { state.current = newPath; history.replaceState(null, '', '#/' + encodeURIComponent(newPath)); paintCrumb(); document.title = newTitle + ' · Vault'; }
  reindex(); renderTree(); editor.refreshLinks();
  return newPath;
}

async function deleteNote(path) {
  await state.store.remove(path);
  state.notes.delete(path);
  reindex(); renderTree();
  if (state.current === path) { state.current = null; location.hash = ''; }
}

// ---------- sidebar ----------
function renderTree() {
  const q = $('#search').value.trim().toLowerCase();
  const tree = $('#tree');
  tree.replaceChildren();
  if (q) return renderSearch(q, tree);
  const all = allFolders(), color = groupColor();
  const build = (parent, depth) => {
    const out = [];
    for (const f of all.filter(f => folderOf(f) === parent)) {
      const open = !state.collapsed.has(f);
      const count = [...state.notes.keys()].filter(p => p.startsWith(f + '/')).length;
      out.push(el('div', { class: 'folder' + (open ? ' open' : '') },
        el('button', {
          class: 'row folder-row', style: `--d:${depth};--c:${color(f.split('/')[0])}`, title: f,
          onclick: () => { open ? state.collapsed.add(f) : state.collapsed.delete(f); localStorage.setItem('collapsed', JSON.stringify([...state.collapsed])); renderTree(); },
        }, el('span', { class: 'chev' }), el('span', { class: 'name' }, f.split('/').pop()), el('span', { class: 'count' }, count || '')),
        open ? el('div', { class: 'kids' }, build(f, depth + 1)) : null));
    }
    const notes = [...state.notes.keys()].filter(p => folderOf(p) === parent)
      .sort((a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true }));
    for (const p of notes) out.push(el('a', { class: 'row note-row' + (p === state.current ? ' active' : ''), style: `--d:${depth}`, href: '#/' + encodeURIComponent(p), title: p }, el('span', { class: 'name' }, titleOf(p))));
    return out;
  };
  tree.append(...build('', 0));
  if (!state.notes.size) tree.append(el('p', { class: 'hint pad' }, 'No notes yet. Press + to start one.'));
}

function renderSearch(q, tree) {
  const tagQ = q.startsWith('#') ? q.slice(1) : null;
  const hits = [];
  for (const n of state.notes.values()) {
    const t = titleOf(n.path).toLowerCase();
    if (tagQ) { if (parseTags(n.content).some(x => x === tagQ || x.startsWith(tagQ + '/'))) hits.push({ n, score: 1 }); continue; }
    const ci = n.content.toLowerCase().indexOf(q);
    if (t.includes(q)) hits.push({ n, score: t.startsWith(q) ? 3 : 2, ci });
    else if (ci >= 0) hits.push({ n, score: 1, ci });
  }
  hits.sort((a, b) => b.score - a.score || b.n.mtime - a.n.mtime);
  if (!hits.length) tree.append(el('p', { class: 'hint pad' }, 'Nothing found. Press Enter to create it.'));
  for (const { n, ci } of hits.slice(0, 100)) {
    let snip = null;
    if (ci >= 0) {
      const s = Math.max(0, ci - 30), text = n.content.slice(s, ci + q.length + 60).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/[=*#>]/g, '').replace(/\n/g, ' ');
      const at = text.toLowerCase().indexOf(q);
      snip = at >= 0 ? el('span', { class: 'snip' }, (s ? '…' : '') + text.slice(0, at), el('mark', {}, text.slice(at, at + q.length)), text.slice(at + q.length)) : null;
    }
    tree.append(el('a', { class: 'row result' + (n.path === state.current ? ' active' : ''), href: '#/' + encodeURIComponent(n.path) },
      el('span', { class: 'name' }, titleOf(n.path)), el('span', { class: 'where' }, folderOf(n.path)), snip));
  }
}

// ---------- menus ----------
function closeMenu() { document.querySelector('.ctx')?.remove(); }
function showMenu(x, y, items) {
  closeMenu();
  const menu = el('div', { class: 'ctx', role: 'menu' }, items.map(it => it === '-' ? el('hr') :
    el('button', { role: 'menuitem', class: it.danger ? 'danger' : '', onclick: () => { closeMenu(); it.run(); } }, it.label)));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}

function moveMenu(path, x, y) {
  const options = ['', ...allFolders()].filter(f => f !== folderOf(path));
  showMenu(x, y, options.map(f => ({ label: f ? '→ ' + f : '→ Top level', run: async () => {
    await flushSave(); await renameNote(path, titleOf(path), f); toast(`Moved to ${f || 'top level'}`);
  } })));
}

function noteMenu(path, x, y) {
  showMenu(x, y, [
    { label: 'Open', run: () => { location.hash = '#/' + encodeURIComponent(path); } },
    { label: 'Rename…', run: async () => { const t = prompt('Rename note:', titleOf(path)); if (t) { await flushSave(); await renameNote(path, t); if (state.current) $('#title').value = titleOf(state.current); } } },
    { label: 'Move to…', run: () => moveMenu(path, x, y) },
    { label: 'Show in graph', run: () => { location.hash = '#/' + encodeURIComponent(path); setTimeout(() => { location.hash = '#graph'; }, 50); } },
    '-',
    { label: 'Delete', danger: true, run: async () => { if (confirm(`Delete "${titleOf(path)}"? This cannot be undone.`)) await deleteNote(path); } },
  ]);
}

async function renameFolder(folder) {
  const name = prompt('Rename folder:', folder);
  const clean = name?.split('/').map(cleanTitle).filter(Boolean).join('/');
  if (!clean || clean === folder) return;
  if (allFolders().includes(clean)) { toast(`"${clean}" already exists`); return; }
  await flushSave();
  for (const p of [...state.notes.keys()].filter(p => p.startsWith(folder + '/'))) await renameNote(p, titleOf(p), clean + folderOf(p).slice(folder.length));
  for (const f of [...state.folders].filter(f => f === folder || f.startsWith(folder + '/'))) {
    const nf = clean + f.slice(folder.length);
    await state.store.addFolder(nf); state.folders.add(nf); state.folders.delete(f);
  }
  try { await state.store.removeFolder(folder); } catch {}
  renderTree(); toast(`Renamed to ${clean}`);
}

async function deleteFolder(folder) {
  const inside = [...state.notes.keys()].filter(p => p.startsWith(folder + '/'));
  if (!confirm(inside.length ? `Delete "${folder}" and the ${inside.length} note${inside.length > 1 ? 's' : ''} inside? This cannot be undone.` : `Delete the empty folder "${folder}"?`)) return;
  for (const p of inside) await deleteNote(p);
  for (const f of [...state.folders]) if (f === folder || f.startsWith(folder + '/')) state.folders.delete(f);
  try { await state.store.removeFolder(folder); } catch (e) { console.error(e); }
  renderTree(); toast(`Deleted ${folder}`);
}

function treeMenu(e) {
  const note = e.target.closest('a.row'), folderRow = e.target.closest('.folder-row');
  if (!note && !folderRow) return;
  e.preventDefault();
  if (note) return noteMenu(decodeURIComponent(note.getAttribute('href').slice(2)), e.clientX, e.clientY);
  const folder = folderRow.title;
  showMenu(e.clientX, e.clientY, [
    { label: 'New note here', run: () => newNote(folder) },
    { label: 'New folder inside…', run: async () => {
      const n = prompt(`New folder inside "${folder}":`)?.split('/').map(cleanTitle).filter(Boolean).join('/');
      if (n) { await state.store.addFolder(folder + '/' + n); state.folders.add(folder + '/' + n); state.collapsed.delete(folder); renderTree(); }
    } },
    { label: 'Rename…', run: () => renameFolder(folder) },
    '-',
    { label: 'Delete folder', danger: true, run: () => deleteFolder(folder) },
  ]);
}

// ---------- views ----------
function showView(v) {
  state.view = v;
  document.body.dataset.view = v;
  for (const [id, views] of [['m-notes', ['home', 'note']], ['m-graph', ['graph']], ['m-money', ['money']]]) $('#' + id).classList.toggle('on', views.includes(v));
  if (v === 'graph') { graph.start(); updateGraph(); } else graph.stop();
  closeRailOnMobile();
}

// ---------- the note ----------
const editor = createEditor($('#editor'), {
  resolve,
  titles: () => [...state.notes.keys()].map(titleOf).filter(t => t !== titleOf(state.current || '')),
  onChange: () => { if (!state.current) return; setStatus('Saving…'); scheduleSave(); },
  onOpen: target => target.startsWith('#') ? ($('#search').value = target, renderTree(), openRail()) : followLink(target),
  onPickNote: (text, done) => openPalette({ pick: true, initial: text, done }),
  onImage: uploadImage,
  fileUrl,
});

// ---------- pictures ----------
// Kept on this device too (Cache Storage), so pictures still show when offline.
const fileUrls = new Map();
const fileKey = name => new Request(location.origin + '/__files/' + encodeURIComponent(name));
function fileUrl(name) {
  if (!fileUrls.has(name)) {
    const p = (async () => {
      const box = await caches.open('vault-files');
      let blob;
      try {
        blob = await state.store.download(name);
        box.put(fileKey(name), new Response(blob)).catch(() => {});
      } catch (e) {
        const hit = await box.match(fileKey(name));
        if (!hit) throw e;
        blob = await hit.blob();
      }
      return URL.createObjectURL(blob);
    })();
    p.catch(() => fileUrls.delete(name));
    fileUrls.set(name, p);
  }
  return fileUrls.get(name);
}
async function shrink(file) {
  if (file.size < 1.5e6 || /gif|svg/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2200 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.86));
    return out && out.size < file.size ? out : file;
  } catch { return file; }
}
async function uploadImage(file) {
  const blob = await shrink(file);
  const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[blob.type] || 'png';
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const name = `Pasted image ${stamp}${Math.random().toString(36).slice(2, 5)}.${ext}`;
  try { await state.store.upload(name, blob); }
  catch (e) { toast(navigator.onLine ? 'Couldn’t add the picture: ' + e.message : 'Pictures need a connection. Try again when you’re online.'); throw e; }
  fileUrls.set(name, Promise.resolve(URL.createObjectURL(blob)));
  caches.open('vault-files').then(b => b.put(fileKey(name), new Response(blob))).catch(() => {});
  return name;
}

function openNote(path) {
  const note = state.notes.get(path);
  if (!note) { showView('home'); return; }
  state.current = path;
  showView('note');
  $('#title').value = titleOf(path);
  paintCrumb();
  editor.load(note.content);
  paintMeta(); renderMentions(); renderTree();
  setStatus('');
  document.title = titleOf(path) + ' · Vault';
  $('#main').scrollTop = 0;
  if (!note.content.trim()) requestAnimationFrame(() => titleOf(path).startsWith('Untitled') ? $('#title').select() : editor.focusEnd());
  if (state.findAfterOpen) requestAnimationFrame(showFound);
}

function paintCrumb() {
  const f = folderOf(state.current), color = groupColor();
  $('#crumb').replaceChildren(el('span', { class: 'dot', style: `--c:${color(f ? f.split('/')[0] : '/')}` }), f ? f.replaceAll('/', ' / ') : 'Top level');
}
function paintMeta() {
  const n = state.notes.get(state.current); if (!n) return;
  const w = words(n.content);
  $('#meta').textContent = `${w} word${w === 1 ? '' : 's'} · edited ${ago(n.mtime || Date.now())}`;
}

function renderMentions() {
  const t = titleOf(state.current).toLowerCase(), p = state.current.toLowerCase().replace(/\.md$/, '');
  const back = [...state.notes.values()].filter(n => n.path !== state.current && parseLinks(n.content).some(l => { l = l.toLowerCase(); return l === t || l === p; }));
  const box = $('#mentions');
  box.replaceChildren();
  if (!back.length) return;
  box.append(el('h4', {}, `Mentioned in ${back.length} note${back.length > 1 ? 's' : ''}`),
    el('div', { class: 'cards' }, back.map(n => {
      const i = n.content.toLowerCase().search(new RegExp('\\[\\[' + escRe(titleOf(state.current).toLowerCase())));
      const around = i >= 0 ? n.content.slice(Math.max(0, i - 60), i + 80).replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/[=*#>]|\[!\w+\]/g, '').replace(/\s+/g, ' ').trim() : '';
      return el('a', { class: 'mention', href: '#/' + encodeURIComponent(n.path) }, el('b', {}, titleOf(n.path)), around ? el('span', {}, '…' + around + '…') : null);
    })));
}

let saveTimer, savePath;
function scheduleSave() {
  clearTimeout(saveTimer);
  savePath = state.current;
  saveTimer = setTimeout(doSave, 700);
}
async function doSave() {
  saveTimer = null;
  const path = savePath, n = state.notes.get(path);
  if (!n || path !== state.current) return;
  const content = editor.value();
  if (content === n.content) { setStatus('Saved'); return; }
  await saveNote({ ...n, content });
  if (state.current === path) { paintMeta(); }
}
async function flushSave() { if (saveTimer) { clearTimeout(saveTimer); await doSave(); } }

async function newNote(folder) {
  await flushSave();
  folder ??= state.current ? folderOf(state.current) : '';
  const path = await createNote('Untitled', folder);
  location.hash = '#/' + encodeURIComponent(path);
}

async function openToday() {
  const t = today();
  let p = resolve(t);
  if (!p) {
    const folder = allFolders().find(f => /daily|journal/i.test(f)) ?? '';
    p = await createNote(t, folder, `## ${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}\n\n- [ ] \n`);
  }
  location.hash = '#/' + encodeURIComponent(p);
}

async function followLink(target) {
  await flushSave();
  let p = resolve(target);
  if (!p) {
    const folder = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : (state.current ? folderOf(state.current) : '');
    p = await createNote(target.split('/').pop(), folder);
    toast(`Created "${titleOf(p)}"`);
  }
  location.hash = '#/' + encodeURIComponent(p);
}

// ---------- home ----------
function renderHome() {
  const h = new Date().getHours();
  $('#greet').textContent = (h < 5 ? 'Late night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening') + ' · ' + state.notes.size + ' notes';
  const color = groupColor();
  const recent = [...state.notes.values()].sort((a, b) => (b.mtime || 0) - (a.mtime || 0)).slice(0, 8);
  $('#recent').replaceChildren(...recent.map(n => {
    const f = folderOf(n.path);
    const peek = n.content.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').replace(/^\s*(-{3,}|\*{3,})\s*$/gm, '').replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/^>\s?\[![\w-]+\][+-]?/gm, '').replace(/[=*#>`]|^\s*[-*]\s(\[.\])?/gm, '').replace(/\s+/g, ' ').trim().slice(0, 110);
    return el('a', { class: 'tile', href: '#/' + encodeURIComponent(n.path), style: `--c:${color(f ? f.split('/')[0] : '/')}` },
      el('span', { class: 'tile-where' }, f || 'Top level'), el('b', {}, titleOf(n.path)), el('span', { class: 'tile-peek' }, peek || 'Empty'), el('span', { class: 'tile-when' }, ago(n.mtime || 0)));
  }));
  if (!recent.length) $('#recent').append(el('p', { class: 'hint' }, 'Nothing yet.'));
}

// ---------- graph ----------
const graph = createGraph($('#graph-canvas'), {
  onSelect: n => {
    if (n?.isTag) { graph.select(null); return graphCard(null), $('#search').value = '#' + n.title, renderTree(), openRail(); }
    graph.select(n?.id); graphCard(n);
  },
  onTimeline: t => {
    const w = $('#g-when');
    if (t.done) { w.hidden = true; $('#g-play').classList.remove('on'); paintGraphCount(); return; }
    w.hidden = false;
    w.replaceChildren(el('b', {}, t.when ? new Date(t.when).toLocaleDateString(undefined, t.span < 90 * 864e5 ? { day: 'numeric', month: 'short', year: 'numeric' } : { month: 'short', year: 'numeric' }) : '…'), el('span', {}, `${t.count} of ${t.total} · ${t.links} links`));
  },
  onOpen: n => {
    if (n.isTag) { $('#search').value = '#' + n.title; renderTree(); openRail(); return; }
    if (n.missing) return followLink(n.title);
    location.hash = '#/' + encodeURIComponent(n.id);
  },
});

function updateGraph() {
  const o = state.graphOpts, color = groupColor();
  const nodes = new Map(), links = [];
  const group = p => p.includes('/') ? p.split('/')[0] : '/';
  for (const n of state.notes.values()) {
    const g = group(n.path);
    if (o.hidden.has(g)) continue;
    nodes.set(n.path, { id: n.path, title: titleOf(n.path), group: g, color: color(g), when: writtenAt(n) });
  }
  for (const n of state.notes.values()) {
    if (!nodes.has(n.path)) continue;
    for (const target of new Set(parseLinks(n.content))) {
      let r = resolve(target);
      if (!r) {
        r = 'missing:' + target.toLowerCase();
        if (!nodes.has(r)) nodes.set(r, { id: r, title: target, group: '?', color: PALETTE[PALETTE.length - 1], missing: true });
      }
      if (nodes.has(r)) links.push({ s: n.path, t: r });
    }
    if (o.tags) for (const tag of parseTags(n.content)) {
      const id = 'tag:' + tag;
      if (!nodes.has(id)) nodes.set(id, { id, title: tag, group: '#', color: '#8C8A84', isTag: true });
      links.push({ s: n.path, t: id, tag: true });
    }
  }
  let list = [...nodes.values()];
  if (o.local && state.current && nodes.has(state.current)) {
    const keep = new Set([state.current]);
    for (let d = 0; d < 2; d++) for (const l of links) { if (keep.has(l.s)) keep.add(l.t); else if (keep.has(l.t)) keep.add(l.s); }
    list = list.filter(n => keep.has(n.id));
  }
  if (!o.orphans) { const linked = new Set(links.flatMap(l => [l.s, l.t])); list = list.filter(n => linked.has(n.id)); }
  graph.setData(list, links, state.current);
  // Legend: tap a folder to hide or show it, double-tap to see only that folder.
  const counts = new Map(); for (const p of state.notes.keys()) counts.set(group(p), (counts.get(group(p)) || 0) + 1);
  const groups = [...counts.keys()].sort();
  let tapTimer = null;
  const chips = groups.map(g => el('button', {
    class: 'chip' + (o.hidden.has(g) ? ' off' : ''), style: `--c:${color(g)}`, title: 'Tap: hide or show · Double-tap: only this folder',
    onclick: () => { clearTimeout(tapTimer); tapTimer = setTimeout(() => { o.hidden.has(g) ? o.hidden.delete(g) : o.hidden.add(g); updateGraph(); }, 220); },
    ondblclick: () => {
      clearTimeout(tapTimer);
      const only = groups.every(x => x === g ? !o.hidden.has(x) : o.hidden.has(x));
      o.hidden = new Set(only ? [] : groups.filter(x => x !== g)); updateGraph();
    },
  }, [el('span', { class: 'dot' }), g === '/' ? 'Top level' : g, el('small', {}, String(counts.get(g)))]));
  if (o.hidden.size) chips.unshift(el('button', { class: 'chip all', onclick: () => { o.hidden.clear(); updateGraph(); } }, 'Show all'));
  $('#legend').replaceChildren(...chips);
  state.graphCount = `${list.filter(n => !n.isTag && !n.missing).length} notes · ${links.filter(l => !l.tag).length} links`;
  paintGraphCount();
  const sel = $('#g-card').dataset.id;
  if (sel) { const n = list.find(x => x.id === sel); n ? (graph.select(sel), graphCard(n)) : (graph.select(null), graphCard(null)); }
}
function paintGraphCount() { $('#graph-count').textContent = state.graphCount || ''; }

// When a note was first written: its "created"/"date" property if it has one, else its last change.
function writtenAt(n) {
  const fm = /^---\n([\s\S]*?)\n---/.exec(n.content)?.[1] || '';
  const m = /^(?:created|date|created_at)\s*:\s*["']?(\d{4}-\d\d-\d\d[^"'\n]*)/mi.exec(fm);
  const t = m ? Date.parse(m[1]) : NaN;
  return Number.isFinite(t) ? t : (n.mtime || 0);
}

// Tap a point in the graph: a small card with a peek at the note.
function graphCard(n) {
  const card = $('#g-card');
  if (!n) { card.hidden = true; delete card.dataset.id; return; }
  card.dataset.id = n.id; card.hidden = false;
  const close = el('button', { class: 'g-x', title: 'Close', onclick: () => { graph.select(null); graphCard(null); } }, svgIcon('i-close'));
  if (n.missing) {
    card.replaceChildren(close, el('div', { class: 'g-folder' }, [el('span', { class: 'dot', style: `--c:${n.color}` }), 'Not written yet']),
      el('h3', {}, n.title), el('p', { class: 'g-snip' }, 'Other notes link here, but this note doesn’t exist yet.'),
      el('div', { class: 'g-acts' }, el('button', { class: 'btn primary', onclick: () => followLink(n.title) }, 'Create it')));
    return;
  }
  const note = state.notes.get(n.id);
  const lines = plainText(note).split('\n').map(l => l.trim()).filter(l => l && !/^([-*_])\1{2,}$/.test(l));
  if (lines[0] && lines[0].replace(/^[^\p{L}\p{N}]+/u, '').toLowerCase() === n.title.toLowerCase()) lines.shift();
  const text = lines.join(' ').replace(/\s+/g, ' ');
  const near = graph.neighbours(n.id).map(id => ({ id, title: id.startsWith('missing:') ? id.slice(8) : titleOf(id) }));
  const nLinks = near.length;
  card.replaceChildren(close,
    el('div', { class: 'g-folder' }, [el('span', { class: 'dot', style: `--c:${n.color}` }), n.group === '/' ? 'Top level' : folderOf(n.id)]),
    el('h3', {}, n.title),
    el('p', { class: 'g-meta' }, `${words(note.content)} words · ${nLinks} link${nLinks === 1 ? '' : 's'} · edited ${ago(note.mtime)}`),
    el('p', { class: 'g-snip' }, text ? text.slice(0, 240) + (text.length > 240 ? '…' : '') : 'Empty note.'),
    near.length ? el('div', { class: 'g-near' }, near.slice(0, 8).map(m => el('button', { onclick: () => { graph.select(m.id); graph.focusOn(m.id); const x = graph.node?.(m.id); graphCard(x || { id: m.id, title: m.title, color: n.color, group: m.id.includes('/') ? m.id.split('/')[0] : '/', missing: m.id.startsWith('missing:') }); } }, m.title))) : '',
    el('div', { class: 'g-acts' }, el('button', { class: 'btn primary', onclick: () => { location.hash = '#/' + encodeURIComponent(n.id); } }, 'Open note')));
}
function svgIcon(id) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#' + id); s.append(u); return s; }

// ---------- palette (find / create / pick a note to link) ----------
function openPalette({ pick = false, initial = '', done } = {}) {
  const d = $('#palette'), input = $('#pal-input'), list = $('#pal-list');
  let sel = 0, items = [];
  input.placeholder = pick ? 'Link to which note?' : 'Find a note, or type a new title';
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const all = [...state.notes.values()].sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    const byTitle = (q ? all.filter(n => titleOf(n.path).toLowerCase().includes(q) || folderOf(n.path).toLowerCase().includes(q)) : all).slice(0, pick ? 12 : 6);
    items = byTitle.map(n => n.path);
    if (!pick && q.length >= 2) items.push(...searchText(q, new Set(items)).slice(0, 14));
    if (q && !items.some(p => typeof p === 'string' && titleOf(p).toLowerCase() === q)) items.push({ create: input.value.trim() });
    sel = Math.max(0, Math.min(sel, items.length - 1));
    list.replaceChildren(...items.map((p, i) => el('li', { class: i === sel ? 'on' : '', onmousedown: e => { e.preventDefault(); sel = i; go(); } },
      typeof p === 'string' ? [el('span', {}, titleOf(p)), el('small', {}, folderOf(p))]
        : p.hit ? [el('div', { class: 'hit' }, [el('span', {}, titleOf(p.hit)), el('small', {}, folderOf(p.hit)), el('p', { class: 'snip' }, snipNodes(p.snip, p.words))])]
        : [el('span', { class: 'new' }, pick ? 'New note ' : 'Create '), el('b', {}, p.create)])));
  };
  let finished = false;
  const go = () => {
    const it = items[sel]; finished = true; d.close();
    if (!it) return pick && done?.(null);
    if (it.hit) { state.findAfterOpen = it.words; location.hash = '#/' + encodeURIComponent(it.hit); if (state.current === it.hit) showFound(); return; }
    const title = typeof it === 'string' ? titleOf(it) : it.create;
    if (pick) return done(title);
    if (typeof it === 'string') location.hash = '#/' + encodeURIComponent(it);
    else followLink(it.create);
  };
  d.onclose = () => { if (pick && !finished) done?.(null); };
  input.value = initial; input.oninput = () => { sel = 0; paint(); };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); paint(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
    if (e.key === 'Enter') { e.preventDefault(); go(); }
  };
  paint(); d.showModal(); input.focus(); input.select();
}

// ---------- search inside notes ----------
const plainCache = new Map();
function plainText(n) {
  const c = plainCache.get(n.path);
  if (c && c.mtime === n.mtime && c.len === n.content.length) return c.text;
  const text = n.content.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/%%[\s\S]*?%%/g, ' ')
    .replace(/!?\[\[([^\]|#]*)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g, (_, a, b) => b || a)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^\s*> \[![^\]]*\][+-]?/gm, '')
    .replace(/==|\*\*|__|`|^#{1,6}\s+|^\s*[-*+] \[[ xX]\] |^\s*>\s?/gm, '').replace(/[ \t]+/g, ' ');
  plainCache.set(n.path, { mtime: n.mtime, len: n.content.length, text });
  return text;
}
function searchText(q, skip) {
  const words = q.split(/\s+/).filter(w => w.length > 1);
  if (!words.length) return [];
  const out = [];
  for (const n of state.notes.values()) {
    if (skip.has(n.path)) continue;
    const t = plainText(n), low = t.toLowerCase();
    if (!words.every(w => low.includes(w))) continue;
    const at = low.indexOf(words[0]);
    const line = low.lastIndexOf('\n', at) + 1;
    let from = Math.max(line, at - 60);
    if (from > line) { const sp = t.indexOf(' ', from); if (sp >= 0 && sp < at) from = sp + 1; }
    const to = Math.min(t.length, at + 90);
    let snip = t.slice(from, to).split('\n').join(' ').trim();
    if (from > 0 && t[from - 1] !== '\n') snip = '…' + snip;
    if (to < t.length) snip += '…';
    const score = words.reduce((a, w) => a + low.split(w).length - 1, 0);
    out.push({ hit: n.path, snip, words, score });
  }
  return out.sort((a, b) => b.score - a.score);
}
function snipNodes(snip, words) {
  const re = new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  return snip.split(re).map((part, i) => i % 2 ? el('mark', {}, part) : document.createTextNode(part));
}
// After opening a search result: scroll to the first match and light it up.
function showFound() {
  const words = state.findAfterOpen; state.findAfterOpen = null;
  if (!words?.length) return;
  const root = $('#editor'), ranges = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node; (node = walker.nextNode());) {
    const low = node.data.toLowerCase();
    for (const w of words) for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) {
      const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + w.length); ranges.push(r);
    }
  }
  if (!ranges.length) return;
  ranges[0].startContainer.parentElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (window.CSS?.highlights && window.Highlight) {
    CSS.highlights.set('found', new Highlight(...ranges));
    setTimeout(() => CSS.highlights.delete('found'), 4000);
  }
}

// ---------- settings ----------
function paintSettings() {
  $('#account-now').textContent = `Signed in as ${state.store.email}`;
  $('#count').textContent = `${state.notes.size} notes`;
  const t = localStorage.getItem('theme') || 'system';
  for (const b of $('#theme-seg').children) b.classList.toggle('on', b.dataset.theme === t);
}

async function importFiles(files) {
  let n = 0;
  const paths = files.some(f => f.webkitRelativePath) ? importPaths(files.map(f => f.webkitRelativePath || f.name)) : files.map(f => f.name);
  toast('Importing…');
  for (const [i, f] of files.entries()) {
    let path = paths[i];
    if (!path || !/\.md$/i.test(path)) continue;
    if (state.notes.has(path)) path = path.replace(/\.md$/i, ' (imported).md');
    await saveNote({ path, content: await f.text(), mtime: f.lastModified });
    n++;
  }
  reindex(); renderTree(); paintSettings(); if (state.view === 'home') renderHome();
  toast(`Imported ${n} note${n === 1 ? '' : 's'}`);
}

function exportZip() {
  const blob = zip([...state.notes.values()].map(n => ({ path: n.path, content: n.content })));
  const a = el('a', { href: URL.createObjectURL(blob), download: `vault-${today()}.zip` });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

function applyTheme() {
  const t = localStorage.getItem('theme') || 'system';
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  $('meta[name="theme-color"]').content = dark ? '#0E0F12' : '#F6F3EC';
}

// ---------- mobile rail ----------
const openRail = () => document.body.classList.add('rail-open');
function closeRailOnMobile() { if (matchMedia('(max-width: 820px)').matches) document.body.classList.remove('rail-open'); }

// ---------- routing ----------
async function route() {
  await flushSave();
  closeMenu();
  const h = decodeURIComponent(location.hash.slice(1));
  if (h === 'graph') { showView('graph'); return; }
  if (h === 'money') {
    state.current = null; renderTree(); document.title = 'Money · Vault'; showView('money');
    money ||= createMoney($('#money-view'), { store: state.store, toast });
    money.show(); return;
  }
  if (h.startsWith('/') && state.notes.has(h.slice(1))) { openNote(h.slice(1)); return; }
  state.current = null; renderTree();
  document.title = 'Vault';
  renderHome(); showView('home');
}

// ---------- wiring ----------
function wire() {
  $('#new').onclick = () => newNote();
  $('#find').onclick = () => openPalette();
  $('#m-notes').onclick = () => { location.hash = ''; };
  $('#m-graph').onclick = () => { location.hash = state.view === 'graph' && state.current ? '#/' + encodeURIComponent(state.current) : '#graph'; };
  $('#m-today').onclick = openToday;
  $('#m-money').onclick = () => { location.hash = '#money'; };
  $('#home-new').onclick = () => newNote('');
  $('#home-graph').onclick = () => { location.hash = '#graph'; };
  $('#settings-btn').onclick = $('#me').onclick = () => { paintSettings(); $('#settings').showModal(); };
  $('#menu').onclick = () => document.body.classList.toggle('rail-open');
  $('#scrim').onclick = () => document.body.classList.remove('rail-open');
  $('#search').oninput = renderTree;
  $('#search').onkeydown = e => {
    if (e.key === 'Enter') {
      const q = e.target.value.trim(), first = $('#tree a.row');
      if (first) location.hash = first.getAttribute('href');
      else if (q && !q.startsWith('#')) { e.target.value = ''; followLink(q); }
    }
    if (e.key === 'Escape') { e.target.value = ''; renderTree(); }
  };
  $('#tree').addEventListener('contextmenu', treeMenu);
  $('#tree').addEventListener('scroll', closeMenu);
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.ctx')) closeMenu(); });
  addEventListener('blur', closeMenu);

  $('#crumb').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); moveMenu(state.current, r.left, r.bottom + 6); };
  $('#note-more').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); noteMenu(state.current, r.right - 190, r.bottom + 6); };
  const title = $('#title');
  title.onkeydown = e => { if (e.key === 'Enter' || (e.key === 'ArrowDown')) { e.preventDefault(); title.blur(); editor.focusEnd(); } };
  title.onchange = async () => {
    if (!state.current) return;
    await flushSave();
    const p = await renameNote(state.current, title.value || 'Untitled');
    if (state.current === p) title.value = titleOf(p);
  };
  $('#new-folder').onclick = async () => {
    const clean = prompt('New folder name (use / for a folder inside another):')?.split('/').map(cleanTitle).filter(Boolean).join('/');
    if (!clean) return;
    await state.store.addFolder(clean); state.folders.add(clean); renderTree();
  };

  $('#g-search').oninput = e => graph.setQuery(e.target.value);
  for (const k of ['tags', 'orphans', 'local']) {
    const b = $('#g-' + k);
    b.classList.toggle('on', state.graphOpts[k]);
    b.onclick = () => { state.graphOpts[k] = !state.graphOpts[k]; b.classList.toggle('on', state.graphOpts[k]); updateGraph(); };
  }
  $('#g-fit').onclick = () => graph.fit();
  $('#g-play').onclick = () => {
    if (graph.playing) return graph.stopPlay();
    graph.select(null); graphCard(null); $('#g-play').classList.add('on'); graph.play();
  };
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#g-card').hidden) { graph.select(null); graphCard(null); } });

  $('#sign-out').onclick = async () => {
    if (!confirm('Sign out of Vault on this device? Your notes stay safe in Supabase.')) return;
    await flushSave(); await signOut(); location.hash = ''; location.reload();
  };
  $('#import-files').onchange = e => importFiles([...e.target.files]);
  $('#import-folder').onchange = e => importFiles([...e.target.files]);
  $('#export').onclick = exportZip;
  for (const b of $('#theme-seg').children) b.onclick = () => { localStorage.setItem('theme', b.dataset.theme); applyTheme(); paintSettings(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });

  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (document.body.dataset.view === 'signin') return;
    if (mod && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) { e.preventDefault(); openPalette(); }
    else if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); $('#m-graph').click(); }
    else if (mod && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
    else if (e.key === 'Escape') closeMenu();
  });
  addEventListener('hashchange', route);
  addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
}

// ---------- sign in ----------
async function signInScreen() {
  document.body.dataset.view = 'signin';
  const cfg = await config.get();
  if (cfg?.url) { $('#sb-url').value = cfg.url; $('#sb-key').value = cfg.key; } else $('#project').open = true;
  if (cfg?.session?.user?.email) $('#sb-email').value = cfg.session.user.email;
  return new Promise(res => {
    const attempt = async create => {
      const err = $('#signin-error'); err.textContent = '';
      const url = $('#sb-url').value.trim(), key = $('#sb-key').value.trim(), email = $('#sb-email').value.trim(), pw = $('#sb-password').value;
      if (!url || !key) { $('#project').open = true; err.textContent = 'Add your Supabase project URL and key first.'; return; }
      if (!email || !pw) { err.textContent = 'Enter your email and password.'; return; }
      try { const s = await signIn(url, key, email, pw, create); $('#sb-password').value = ''; res(s); }
      catch (e) { err.textContent = e.message; }
    };
    $('#signin-form').onsubmit = e => { e.preventDefault(); attempt(false); };
    $('#signup').onclick = () => attempt(true);
  });
}

// ---------- offline ----------
let wasOffline = false;
function showSync(offline, waiting) {
  const b = $('#sync');
  b.hidden = !offline && !waiting;
  b.textContent = offline ? (waiting ? `Offline · ${waiting} change${waiting > 1 ? 's' : ''} waiting` : 'Offline') : waiting ? 'Syncing…' : '';
  b.title = offline ? 'No connection to Supabase. You can keep writing: changes are kept on this device and sent when you are back online.' : '';
  if (wasOffline && !offline && !waiting) toast('Back online. Everything is saved.');
  if (!wasOffline && offline) toast('Offline. Keep writing — changes will sync later.');
  wasOffline = offline;
}

// ---------- boot ----------
async function boot() {
  state.store = withOffline((await restore()) || (await signInScreen()), showSync);
  document.body.dataset.view = 'loading';
  const email = state.store.email;
  $('#who').textContent = email;
  $('#avatar').textContent = (email[0] || '?').toUpperCase();
  try {
    const { notes, folders } = await state.store.list();
    state.notes = new Map(notes.map(n => [n.path, n]));
    state.folders = new Set(folders);
  } catch (e) {
    console.error(e);
    if (/JWT|Signed out|401/i.test(e.message)) { await signOut(); return location.reload(); }
    toast('Could not load notes: ' + e.message);
  }
  reindex(); renderTree(); route();
}

applyTheme();
wire();
boot();
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !/^(localhost|127.0.0.1)$/.test(location.hostname)) {
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Update ready. Reload to use it.'); });
    });
  });
}
