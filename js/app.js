import { loadStore, useFolder, useBrowser, useSupabase, supabaseConfig, BrowserStore, FolderStore, SupabaseStore, meta, zip } from './store.js';
import { makeRenderer, parseLinks, parseTags, toggleTask } from './md.js';
import { createGraph, PALETTE } from './graph.js';
import { SEED } from './seed.js';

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

const state = {
  store: null,
  notes: new Map(),     // path -> note
  folders: new Set(),
  current: null,        // path
  mode: 'read',
  view: 'empty',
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
const render = makeRenderer(resolve);

function groupColor() {
  const groups = [...new Set([...state.folders].map(f => f.split('/')[0]).concat([...state.notes.keys()].map(p => p.includes('/') ? p.split('/')[0] : '/')))].sort();
  return g => PALETTE[groups.indexOf(g) % (PALETTE.length - 1)] || PALETTE[PALETTE.length - 1];
}

function toast(msg) {
  const t = el('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('out'), 2200);
  setTimeout(() => t.remove(), 2600);
}

// ---------- persistence ----------
async function saveNote(note) {
  note.mtime = Date.now();
  state.notes.set(note.path, note);
  try { await state.store.write(note); $('#status').textContent = 'Saved'; }
  catch (e) { console.error(e); toast('Could not save: ' + e.message); }
}

async function createNote(title, folder, content = '') {
  title = cleanTitle(title) || 'Untitled';
  let path = joinPath(folder, title), i = 2;
  while (state.notes.has(path)) path = joinPath(folder, `${title} ${i++}`);
  const note = { path, content, mtime: Date.now() };
  await saveNote(note);
  if (folder) state.folders.add(folder);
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
  // Point links at the new name.
  if (newTitle !== oldTitle) {
    const re = new RegExp('(!?\\[\\[)' + escRe(oldTitle) + '(?=[#|\\]])', 'gi');
    let n = 0;
    for (const other of state.notes.values()) {
      if (re.test(other.content)) {
        re.lastIndex = 0;
        await saveNote({ ...other, content: other.content.replace(re, `$1${newTitle}`) }); n++;
      }
    }
    if (n) toast(`Updated links in ${n} note${n > 1 ? 's' : ''}`);
  }
  if (state.current === oldPath) { state.current = newPath; history.replaceState(null, '', '#/' + encodeURIComponent(newPath)); }
  reindex(); renderTree();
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

  const folders = [...state.folders];
  for (const p of state.notes.keys()) { let f = folderOf(p); while (f) { folders.push(f); f = folderOf(f); } }
  const all = [...new Set(folders)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const color = groupColor();

  const build = (parent, depth) => {
    const frag = [];
    for (const f of all.filter(f => folderOf(f) === parent)) {
      const open = !state.collapsed.has(f);
      const kids = build(f, depth + 1);
      frag.push(el('div', { class: 'folder' + (open ? ' open' : '') },
        el('button', {
          class: 'row folder-row', style: `--d:${depth}`, title: f,
          onclick: () => { open ? state.collapsed.add(f) : state.collapsed.delete(f); localStorage.setItem('collapsed', JSON.stringify([...state.collapsed])); renderTree(); },
        },
          el('span', { class: 'chev' }), el('span', { class: 'dot', style: `--c:${color(f.split('/')[0])}` }),
          el('span', { class: 'name' }, f.split('/').pop()),
          el('span', { class: 'add', title: 'New note here', role: 'button', onclick: e => { e.stopPropagation(); newNote(f); } }, '+')),
        open ? el('div', { class: 'kids' }, kids) : null));
    }
    const notes = [...state.notes.keys()].filter(p => folderOf(p) === parent)
      .sort((a, b) => titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true }));
    for (const p of notes) {
      frag.push(el('a', { class: 'row note-row' + (p === state.current ? ' active' : ''), style: `--d:${depth}`, href: '#/' + encodeURIComponent(p), title: p }, el('span', { class: 'name' }, titleOf(p))));
    }
    return frag;
  };
  tree.append(...build('', 0));
  if (!state.notes.size) tree.append(el('p', { class: 'hint' }, 'No notes yet.'));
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
  if (!hits.length) tree.append(el('p', { class: 'hint' }, 'Nothing found. Press Enter to create it.'));
  for (const { n, ci } of hits.slice(0, 100)) {
    let snip = null;
    if (ci >= 0) {
      const s = Math.max(0, ci - 30), text = n.content.slice(s, ci + q.length + 60).replace(/\n/g, ' ');
      const at = ci - s;
      snip = el('span', { class: 'snip' }, (s ? '…' : '') + text.slice(0, at), el('mark', {}, text.slice(at, at + q.length)), text.slice(at + q.length));
    }
    tree.append(el('a', { class: 'row result' + (n.path === state.current ? ' active' : ''), href: '#/' + encodeURIComponent(n.path) },
      el('span', { class: 'name' }, titleOf(n.path)), el('span', { class: 'where' }, folderOf(n.path)), snip));
  }
}

// ---------- right-click menu (sidebar) ----------
function closeMenu() { document.querySelector('.ctx')?.remove(); }

function showMenu(x, y, items) {
  closeMenu();
  const menu = el('div', { class: 'ctx', role: 'menu' }, items.map(it => it === '-' ? el('hr') :
    el('button', { role: 'menuitem', class: it.danger ? 'danger' : '', onclick: () => { closeMenu(); it.run(); } }, it.label)));
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  menu.querySelector('button')?.focus();
}

const allFolders = () => {
  const f = new Set(state.folders);
  for (const p of state.notes.keys()) { let d = folderOf(p); while (d) { f.add(d); d = folderOf(d); } }
  return [...f].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
};

async function moveNote(path) {
  const options = ['', ...allFolders()].filter(f => f !== folderOf(path));
  const list = options.map((f, i) => `${i + 1}. ${f || '(top level)'}`).join('\n');
  const pick = prompt(`Move "${titleOf(path)}" to which folder? Type its number.\n\n${list}`);
  const f = options[+pick - 1];
  if (pick == null || f === undefined) return;
  await flushSave();
  await renameNote(path, titleOf(path), f);
  if (state.current) renderFolderPicker();
  toast(`Moved to ${f || 'top level'}`);
}

async function renameFolder(folder) {
  const name = prompt('Rename folder:', folder);
  const clean = name?.split('/').map(cleanTitle).filter(Boolean).join('/');
  if (!clean || clean === folder) return;
  if (allFolders().includes(clean)) { toast(`"${clean}" already exists`); return; }
  await flushSave();
  const inside = [...state.notes.keys()].filter(p => p.startsWith(folder + '/'));
  for (const p of inside) await renameNote(p, titleOf(p), clean + folderOf(p).slice(folder.length));
  for (const f of [...state.folders].filter(f => f === folder || f.startsWith(folder + '/'))) {
    const nf = clean + f.slice(folder.length);
    await state.store.addFolder(nf); state.folders.add(nf); state.folders.delete(f);
  }
  try { await state.store.removeFolder(folder); } catch {}
  renderTree();
  toast(`Renamed to ${clean}`);
}

async function deleteFolder(folder) {
  const inside = [...state.notes.keys()].filter(p => p.startsWith(folder + '/'));
  const msg = inside.length
    ? `Delete the folder "${folder}" and the ${inside.length} note${inside.length > 1 ? 's' : ''} inside it? This cannot be undone.`
    : `Delete the empty folder "${folder}"?`;
  if (!confirm(msg)) return;
  for (const p of inside) await deleteNote(p);
  for (const f of [...state.folders]) if (f === folder || f.startsWith(folder + '/')) state.folders.delete(f);
  try { await state.store.removeFolder(folder); } catch (e) { console.error(e); }
  renderTree();
  toast(`Deleted ${folder}`);
}

function treeMenu(e) {
  const note = e.target.closest('a.row'), folderRow = e.target.closest('.folder-row');
  if (!note && !folderRow) return;
  e.preventDefault();
  if (note) {
    const path = decodeURIComponent(note.getAttribute('href').slice(2));
    showMenu(e.clientX, e.clientY, [
      { label: 'Open', run: () => { location.hash = '#/' + encodeURIComponent(path); } },
      { label: 'Rename…', run: async () => { const t = prompt('Rename note:', titleOf(path)); if (t) { await flushSave(); await renameNote(path, t); if (state.current) $('#title').value = titleOf(state.current); } } },
      { label: 'Move to folder…', run: () => moveNote(path) },
      '-',
      { label: 'Delete', danger: true, run: async () => { if (confirm(`Delete "${titleOf(path)}"? This cannot be undone.`)) await deleteNote(path); } },
    ]);
  } else {
    const folder = folderRow.title;
    showMenu(e.clientX, e.clientY, [
      { label: 'New note here', run: () => newNote(folder) },
      { label: 'New subfolder…', run: async () => {
        const n = prompt(`New folder inside "${folder}":`)?.split('/').map(cleanTitle).filter(Boolean).join('/');
        if (n) { await state.store.addFolder(folder + '/' + n); state.folders.add(folder + '/' + n); state.collapsed.delete(folder); renderTree(); }
      } },
      { label: 'Rename…', run: () => renameFolder(folder) },
      '-',
      { label: 'Delete folder', danger: true, run: () => deleteFolder(folder) },
    ]);
  }
}

// ---------- note view ----------
const editor = () => $('#editor');

function showView(v) {
  state.view = v;
  document.body.dataset.view = v;
  if (v === 'graph') { graph.start(); updateGraph(); } else graph.stop();
  closeSidebarOnMobile();
}

function openNote(path, mode) {
  const note = state.notes.get(path);
  if (!note) { showView('empty'); return; }
  state.current = path;
  state.mode = mode || (note.content.trim() ? 'read' : 'edit');
  showView('note');
  $('#title').value = titleOf(path);
  renderFolderPicker();
  editor().value = note.content;
  paintNote();
  renderTree();
  $('#status').textContent = '';
  document.title = titleOf(path) + ' · Vault';
  $('#main').scrollTop = 0;
  if (state.mode === 'edit') requestAnimationFrame(() => { if (!note.content) $('#title').select(); else editor().focus(); autosize(); });
}

function paintNote() {
  const note = state.notes.get(state.current);
  if (!note) return;
  document.body.dataset.mode = state.mode;
  $('#mode').textContent = state.mode === 'edit' ? 'Done' : 'Edit';
  if (state.mode === 'read') {
    $('#view').innerHTML = note.content.trim() ? render(note.content) : '<p class="hint">Empty note. Press Edit or double-click to write.</p>';
  } else autosize();
  renderBacklinks();
}

function renderBacklinks() {
  const t = titleOf(state.current).toLowerCase(), p = state.current.toLowerCase().replace(/\.md$/, '');
  const back = [...state.notes.values()].filter(n => n.path !== state.current && parseLinks(n.content).some(l => { l = l.toLowerCase(); return l === t || l === p; }));
  const box = $('#backlinks');
  box.replaceChildren();
  const outs = [...new Set(parseLinks(state.notes.get(state.current).content))];
  if (!back.length && !outs.length) return;
  if (back.length) box.append(el('h4', {}, `Linked from ${back.length}`), el('div', { class: 'chips' }, back.map(n => el('a', { class: 'chip', href: '#/' + encodeURIComponent(n.path) }, titleOf(n.path)))));
  if (outs.length) box.append(el('h4', {}, `Links to ${outs.length}`), el('div', { class: 'chips' }, outs.map(o => {
    const r = resolve(o);
    return r ? el('a', { class: 'chip', href: '#/' + encodeURIComponent(r) }, o) : el('a', { class: 'chip missing', href: '#', 'data-target': o }, o);
  })));
}

function renderFolderPicker() {
  const sel = $('#folder');
  const folders = new Set(['', ...state.folders]);
  for (const p of state.notes.keys()) folders.add(folderOf(p));
  sel.replaceChildren(...[...folders].sort().map(f => el('option', { value: f, selected: f === folderOf(state.current) }, f || '(top level)')));
}

function setMode(m) {
  state.mode = m; paintNote();
  if (m === 'edit') { editor().focus(); autosize(); }
}

function autosize() { const e = editor(); e.style.height = 'auto'; e.style.height = e.scrollHeight + 'px'; }

let saveTimer;
function onEdit() {
  autosize();
  $('#status').textContent = 'Editing…';
  clearTimeout(saveTimer);
  const path = state.current, content = editor().value;
  saveTimer = setTimeout(async () => {
    const n = state.notes.get(path); if (!n) return;
    await saveNote({ ...n, content });
    if (state.current === path) renderBacklinks();
  }, 400);
  suggest();
}
async function flushSave() {
  if (!saveTimer || !state.current) return;
  clearTimeout(saveTimer); saveTimer = null;
  const n = state.notes.get(state.current);
  if (n && n.content !== editor().value) await saveNote({ ...n, content: editor().value });
}

async function newNote(folder) {
  await flushSave();
  folder ??= state.current ? folderOf(state.current) : (state.folders.has('00-Inbox') ? '00-Inbox' : '');
  const path = await createNote('Untitled', folder);
  location.hash = '#/' + encodeURIComponent(path);
  openNote(path, 'edit');
}

async function openDaily() {
  const t = today();
  let p = resolve(t);
  if (!p) {
    const folder = [...state.folders].find(f => /daily/i.test(f)) ?? '';
    p = await createNote(t, folder, `# ${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}\n\n- [ ] \n`);
  }
  location.hash = '#/' + encodeURIComponent(p);
}

async function followLink(target) {
  await flushSave();
  let p = resolve(target);
  if (!p) {
    const folder = target.includes('/') ? target.slice(0, target.lastIndexOf('/')) : (state.folders.has('00-Inbox') ? '00-Inbox' : '');
    p = await createNote(target.split('/').pop(), folder);
    toast(`Created "${titleOf(p)}"`);
  }
  location.hash = '#/' + encodeURIComponent(p);
}

// ---------- [[ suggestions ----------
let sugg = { items: [], i: 0, start: 0 };
function caretXY(ta) {
  const m = el('div', { class: 'mirror' });
  const cs = getComputedStyle(ta);
  for (const k of ['font', 'lineHeight', 'padding', 'border', 'letterSpacing', 'whiteSpace', 'wordWrap', 'tabSize', 'boxSizing']) m.style[k] = cs[k];
  m.style.width = ta.clientWidth + 'px';
  m.textContent = ta.value.slice(0, ta.selectionStart);
  const mark = el('span', {}, '​'); m.append(mark);
  document.body.append(m);
  const r = ta.getBoundingClientRect(), x = r.left + mark.offsetLeft, y = r.top + mark.offsetTop + mark.offsetHeight;
  m.remove();
  return { x, y };
}
function suggest() {
  const ta = editor(), box = $('#suggest');
  const before = ta.value.slice(0, ta.selectionStart);
  const m = /\[\[([^\]\n|#]*)$/.exec(before);
  if (!m) { box.hidden = true; return; }
  const q = m[1].toLowerCase();
  const titles = [...state.notes.keys()].map(titleOf);
  const items = titles.filter(t => t.toLowerCase().includes(q))
    .sort((a, b) => (b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q)) || a.localeCompare(b)).slice(0, 8);
  if (q && !titles.some(t => t.toLowerCase() === q)) items.push({ create: m[1] });
  if (!items.length) { box.hidden = true; return; }
  sugg = { items, i: 0, start: ta.selectionStart - m[1].length };
  box.replaceChildren(...items.map((it, i) => el('button', { class: 'sug' + (i === 0 ? ' on' : ''), onmousedown: e => { e.preventDefault(); accept(i); } },
    typeof it === 'string' ? it : el('span', {}, 'New note ', el('b', {}, it.create)))));
  const { x, y } = caretXY(ta);
  box.style.left = Math.min(x, innerWidth - 260) + 'px'; box.style.top = (y + 4) + 'px';
  box.hidden = false;
}
function accept(i) {
  const ta = editor(), it = sugg.items[i];
  const title = typeof it === 'string' ? it : it.create;
  const after = ta.value.slice(ta.selectionStart).startsWith(']]') ? ta.selectionStart + 2 : ta.selectionStart;
  ta.setRangeText(title + ']]', sugg.start, after, 'end');
  $('#suggest').hidden = true;
  onEdit();
}

function editorKeys(e) {
  const box = $('#suggest');
  if (!box.hidden) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sugg.i = (sugg.i + (e.key === 'ArrowDown' ? 1 : -1) + sugg.items.length) % sugg.items.length;
      [...box.children].forEach((c, i) => c.classList.toggle('on', i === sugg.i)); return;
    }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); accept(sugg.i); return; }
    if (e.key === 'Escape') { box.hidden = true; return; }
  }
  const ta = e.target;
  if (e.key === 'Tab') {
    e.preventDefault();
    const s = ta.selectionStart, ls = ta.value.lastIndexOf('\n', s - 1) + 1;
    if (e.shiftKey) { if (ta.value.slice(ls, ls + 2) === '  ') ta.setRangeText('', ls, ls + 2, 'end'); }
    else ta.setRangeText('  ', ls, ls, 'end');
    ta.selectionStart = ta.selectionEnd = Math.max(ls, s + (e.shiftKey ? -2 : 2));
    onEdit(); return;
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    // continue lists and task lists
    const s = ta.selectionStart, ls = ta.value.lastIndexOf('\n', s - 1) + 1, line = ta.value.slice(ls, s);
    const m = /^(\s*)([-*+]|(\d+)[.)])\s(\[[ xX]\]\s)?/.exec(line);
    if (m) {
      e.preventDefault();
      if (line.trim() === m[0].trim()) { ta.setRangeText('', ls, s, 'end'); onEdit(); return; }
      const bullet = m[3] ? `${+m[3] + 1}${m[2].slice(-1)}` : m[2];
      ta.setRangeText(`\n${m[1]}${bullet} ${m[4] ? '[ ] ' : ''}`, s, ta.selectionEnd, 'end');
      onEdit();
    }
  }
}

// ---------- graph ----------
const graph = createGraph($('#graph-canvas'), {
  onOpen: n => {
    if (n.isTag) { $('#search').value = '#' + n.title; renderTree(); openSidebar(); return; }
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
    nodes.set(n.path, { id: n.path, title: titleOf(n.path), group: g, color: color(g) });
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
      if (!nodes.has(id)) nodes.set(id, { id, title: tag, group: '#', color: '#B9B4A8', isTag: true });
      links.push({ s: n.path, t: id, tag: true });
    }
  }
  let list = [...nodes.values()];
  if (o.local && state.current && nodes.has(state.current)) {
    const keep = new Set([state.current]);
    for (let d = 0; d < 2; d++) for (const l of links) { if (keep.has(l.s)) keep.add(l.t); else if (keep.has(l.t)) keep.add(l.s); }
    list = list.filter(n => keep.has(n.id));
  }
  if (!o.orphans) {
    const linked = new Set(links.flatMap(l => [l.s, l.t]));
    list = list.filter(n => linked.has(n.id));
  }
  graph.setData(list, links, state.current);

  // legend
  const groups = [...new Set([...state.notes.keys()].map(group))].sort();
  $('#legend').replaceChildren(...groups.map(g => el('button', {
    class: 'legend-item' + (o.hidden.has(g) ? ' off' : ''), style: `--c:${color(g)}`,
    onclick: () => { o.hidden.has(g) ? o.hidden.delete(g) : o.hidden.add(g); updateGraph(); },
  }, el('span', { class: 'dot' }), g === '/' ? 'Top level' : g)));
  $('#graph-count').textContent = `${list.filter(n => !n.isTag && !n.missing).length} notes · ${links.filter(l => !l.tag).length} links`;
}

// ---------- quick switcher ----------
function openSwitcher() {
  const d = $('#switcher'), input = $('#sw-input'), list = $('#sw-list');
  let sel = 0, items = [];
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const all = [...state.notes.values()].sort((a, b) => b.mtime - a.mtime);
    items = (q ? all.filter(n => titleOf(n.path).toLowerCase().includes(q)) : all).slice(0, 12).map(n => n.path);
    if (q && !items.some(p => titleOf(p).toLowerCase() === q)) items.push({ create: input.value.trim() });
    sel = Math.min(sel, items.length - 1);
    list.replaceChildren(...items.map((p, i) => el('li', { class: i === sel ? 'on' : '', onmousedown: e => { e.preventDefault(); sel = i; go(); } },
      typeof p === 'string' ? [el('span', {}, titleOf(p)), el('small', {}, folderOf(p))] : [el('span', {}, 'Create '), el('b', {}, p.create)])));
  };
  const go = async () => {
    const it = items[sel]; d.close();
    if (!it) return;
    if (typeof it === 'string') location.hash = '#/' + encodeURIComponent(it);
    else followLink(it.create);
  };
  input.value = ''; input.oninput = () => { sel = 0; paint(); };
  input.onkeydown = e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(sel + 1, items.length - 1); paint(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(sel - 1, 0); paint(); }
    if (e.key === 'Enter') { e.preventDefault(); go(); }
  };
  paint(); d.showModal(); input.focus();
}

// ---------- settings: storage, import, export, theme ----------
const storageText = s => ({ folder: `Folder on this computer: ${s.label}`, cloud: `Supabase, signed in as ${s.label}` }[s.kind] || 'This browser (private to this device)');

async function paintSettings() {
  const s = state.store;
  $('#storage-now').textContent = storageText(s);
  $('#use-folder').hidden = !FolderStore.supported();
  $('#folder-unsupported').hidden = FolderStore.supported();
  $('#use-browser').hidden = s.kind === 'browser';
  $('#use-browser').textContent = s.kind === 'cloud' ? 'Sign out and use browser storage' : 'Switch to browser storage';
  $('#cloud-section').hidden = s.kind === 'cloud';
  const cfg = await supabaseConfig();
  if (cfg && !$('#sb-url').value) { $('#sb-url').value = cfg.url; $('#sb-key').value = cfg.key; }
  $('#sb-error').textContent = '';
  $('#theme').value = localStorage.getItem('theme') || 'system';
  $('#count').textContent = `${state.notes.size} notes`;
}

async function pickFolder() {
  let handle;
  try { handle = await showDirectoryPicker({ id: 'vault', mode: 'readwrite' }); } catch { return; }
  const target = new FolderStore(handle);
  const existing = await target.list();
  if (state.notes.size && state.store.kind === 'browser') {
    const copy = confirm(`Copy your ${state.notes.size} notes from this browser into "${handle.name}"?\n\nFiles with the same name in the folder are kept, not overwritten.`);
    if (copy) {
      const have = new Set(existing.notes.map(n => n.path));
      for (const n of state.notes.values()) if (!have.has(n.path)) await target.write(n);
    }
  }
  await useFolder(handle);
  await boot();
  toast(`Using folder "${handle.name}"`);
}

async function connectSupabase(kind) {
  const url = $('#sb-url').value, key = $('#sb-key').value.trim(), email = $('#sb-email').value.trim(), pw = $('#sb-password').value;
  const err = $('#sb-error');
  err.textContent = '';
  if (!url.trim() || !key || !email || !pw) { err.textContent = 'Fill in all four boxes.'; return; }
  if (!/^(https:\/\/\S+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?)$/.test(url.trim())) { err.textContent = 'The project URL should look like https://xxxx.supabase.co'; return; }
  let cfg, existing;
  try {
    cfg = await SupabaseStore.auth(url, key, kind, email, pw);
    existing = await new SupabaseStore(cfg).list(); // also checks the tables exist
  } catch (e) {
    err.textContent = /relation|schema cache|does not exist/i.test(e.message) ? 'Signed in, but the notes table is missing. Run supabase.sql in the Supabase SQL editor first.' : e.message;
    return;
  }
  const target = new SupabaseStore(cfg);
  if (state.notes.size && state.store.kind !== 'cloud') {
    const copy = confirm(`Copy your ${state.notes.size} notes from ${storageText(state.store).toLowerCase()} into Supabase?\n\nNotes with the same name already in Supabase are kept, not overwritten.`);
    if (copy) {
      const have = new Set(existing.notes.map(n => n.path));
      for (const f of state.folders) await target.addFolder(f);
      for (const n of state.notes.values()) if (!have.has(n.path)) await target.write(n);
    }
  }
  $('#sb-password').value = '';
  await useSupabase(cfg);
  $('#settings').close();
  await boot();
  toast(`Signed in as ${cfg.session.user.email}`);
}

async function importFiles(files) {
  let n = 0;
  for (const f of files) {
    if (!/\.md$/i.test(f.name)) continue;
    const rel = (f.webkitRelativePath || f.name).split('/');
    if (f.webkitRelativePath) rel.shift(); // drop the picked folder's own name
    if (rel.some(part => part.startsWith('.'))) continue;
    let path = rel.join('/');
    if (state.notes.has(path)) path = path.replace(/\.md$/i, ' (imported).md');
    await saveNote({ path, content: await f.text(), mtime: f.lastModified });
    if (folderOf(path)) state.folders.add(folderOf(path));
    n++;
  }
  reindex(); renderTree(); paintSettings();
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
  $('meta[name="theme-color"]').content = dark ? '#262624' : '#FAF9F5';
}

// ---------- mobile sidebar ----------
const openSidebar = () => document.body.classList.add('side-open');
function closeSidebarOnMobile() { if (matchMedia('(max-width: 800px)').matches) document.body.classList.remove('side-open'); }

// ---------- routing ----------
async function route() {
  await flushSave();
  const h = decodeURIComponent(location.hash.slice(1));
  if (h === 'graph') { showView('graph'); return; }
  if (h.startsWith('/') && state.notes.has(h.slice(1))) { openNote(h.slice(1)); if (state.view === 'graph') updateGraph(); return; }
  state.current = null; renderTree();
  document.title = 'Vault';
  showView('empty');
}

// ---------- wiring ----------
function wire() {
  $('#new').onclick = () => newNote();
  $('#daily').onclick = openDaily;
  $('#graph-btn').onclick = () => { location.hash = state.view === 'graph' && state.current ? '#/' + encodeURIComponent(state.current) : '#graph'; };
  $('#empty-new').onclick = () => newNote();
  $('#empty-graph').onclick = () => { location.hash = '#graph'; };
  $('#settings-btn').onclick = () => { paintSettings(); $('#settings').showModal(); };
  $('#menu').onclick = () => document.body.classList.toggle('side-open');
  $('#scrim').onclick = () => document.body.classList.remove('side-open');
  $('#search').oninput = renderTree;
  $('#tree').addEventListener('contextmenu', treeMenu);
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.ctx')) closeMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });
  addEventListener('blur', closeMenu);
  $('#tree').addEventListener('scroll', closeMenu);
  $('#search').onkeydown = async e => {
    if (e.key === 'Enter') {
      const q = e.target.value.trim();
      const first = $('#tree a.row');
      if (first) location.hash = first.getAttribute('href');
      else if (q && !q.startsWith('#')) { e.target.value = ''; followLink(q); }
    }
    if (e.key === 'Escape') { e.target.value = ''; renderTree(); }
  };

  $('#mode').onclick = () => setMode(state.mode === 'edit' ? 'read' : 'edit');
  $('#view').ondblclick = e => { if (!e.target.closest('a,input')) setMode('edit'); };
  $('#view').onclick = async e => {
    const a = e.target.closest('a');
    if (a?.dataset.target) { e.preventDefault(); followLink(a.dataset.target); return; }
    if (a?.dataset.tag) { e.preventDefault(); $('#search').value = '#' + a.dataset.tag; renderTree(); openSidebar(); return; }
    if (a && /^https?:/.test(a.getAttribute('href') || '')) { a.target = '_blank'; a.rel = 'noopener'; }
    if (e.target.matches('input.task')) {
      const n = state.notes.get(state.current);
      await saveNote({ ...n, content: toggleTask(n.content, +e.target.dataset.i) });
      editor().value = state.notes.get(state.current).content;
    }
  };
  $('#backlinks').onclick = e => { const a = e.target.closest('a[data-target]'); if (a) { e.preventDefault(); followLink(a.dataset.target); } };
  editor().addEventListener('input', onEdit);
  editor().addEventListener('keydown', editorKeys);
  editor().addEventListener('blur', () => setTimeout(() => { $('#suggest').hidden = true; }, 150));
  editor().addEventListener('click', suggest);

  const title = $('#title');
  title.onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); title.blur();
    if (state.mode === 'edit') editor().focus();
  };
  title.onchange = async () => {
    if (!state.current) return;
    await flushSave();
    const p = await renameNote(state.current, title.value);
    if (state.current === p) title.value = titleOf(p);
  };
  $('#folder').onchange = async e => { await flushSave(); await renameNote(state.current, titleOf(state.current), e.target.value); renderFolderPicker(); };
  $('#delete').onclick = async () => { if (confirm(`Delete "${titleOf(state.current)}"? This cannot be undone.`)) await deleteNote(state.current); };
  $('#new-folder').onclick = async () => {
    const name = prompt('New folder name (use / for a subfolder):');
    const clean = name?.split('/').map(cleanTitle).filter(Boolean).join('/');
    if (!clean) return;
    await state.store.addFolder(clean); state.folders.add(clean); renderTree();
  };

  // graph controls
  $('#g-search').oninput = e => graph.setQuery(e.target.value);
  for (const k of ['tags', 'orphans', 'local']) {
    const b = $('#g-' + k);
    b.setAttribute('aria-pressed', state.graphOpts[k]);
    b.onclick = () => { state.graphOpts[k] = !state.graphOpts[k]; b.setAttribute('aria-pressed', state.graphOpts[k]); updateGraph(); };
  }
  $('#g-fit').onclick = () => graph.fit();

  // settings
  $('#use-folder').onclick = pickFolder;
  $('#use-browser').onclick = async () => {
    const where = state.store.kind === 'cloud' ? 'Your notes stay in Supabase' : 'Your folder stays on disk untouched';
    if (!confirm(`Switch back to browser storage? ${where}; the app will show the notes stored in this browser.`)) return;
    await useBrowser(); await boot(); paintSettings();
  };
  $('#sb-signin').onclick = () => connectSupabase('signin');
  $('#sb-signup').onclick = () => connectSupabase('signup');
  $('#import-files').onchange = e => importFiles([...e.target.files]);
  $('#import-folder').onchange = e => importFiles([...e.target.files]);
  $('#export').onclick = exportZip;
  $('#theme').onchange = e => { localStorage.setItem('theme', e.target.value); applyTheme(); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });

  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openSwitcher(); }
    else if (mod && e.key.toLowerCase() === 'e' && state.view === 'note') { e.preventDefault(); setMode(state.mode === 'edit' ? 'read' : 'edit'); }
    else if (mod && e.key.toLowerCase() === 'g') { e.preventDefault(); $('#graph-btn').click(); }
    else if (mod && e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newNote(); }
    else if (e.key === 'Escape' && state.mode === 'edit' && state.view === 'note' && $('#suggest').hidden && !document.querySelector('dialog[open]')) setMode('read');
  });
  addEventListener('hashchange', route);
  addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
}

// ---------- boot ----------
async function boot() {
  const { store, needsPermission, needsSignIn } = await loadStore();
  state.store = store;
  if (needsSignIn) {
    document.body.dataset.view = 'signin';
    $('#si-email').value = store.cfg.session?.user?.email || '';
    await new Promise(res => {
      $('#signin-form').onsubmit = async e => {
        e.preventDefault();
        try {
          const cfg = await SupabaseStore.auth(store.cfg.url, store.cfg.key, 'signin', $('#si-email').value.trim(), $('#si-password').value);
          await useSupabase(cfg);
          $('#si-password').value = ''; $('#si-error').textContent = '';
          state.store = new SupabaseStore(cfg); res();
        } catch (err) { $('#si-error').textContent = err.message; }
      };
      $('#signin-browser').onclick = async () => { await useBrowser(); state.store = new BrowserStore(); res(); };
    });
  }
  if (needsPermission) {
    $('#reconnect-name').textContent = store.label;
    document.body.dataset.view = 'reconnect';
    await new Promise(res => {
      $('#reconnect').onclick = async () => { if (await store.askPermission()) res(); };
      $('#reconnect-browser').onclick = async () => { await useBrowser(); state.store = new BrowserStore(); res(); };
    });
  }
  $('#storage-label').textContent = { folder: '📁 ' + state.store.label, cloud: '☁ ' + state.store.label }[state.store.kind] || 'Stored in this browser';
  let notes, folders;
  try { ({ notes, folders } = await state.store.list()); }
  catch (e) {
    console.error(e);
    toast('Could not load notes: ' + e.message);
    ({ notes, folders } = { notes: [], folders: [] });
  }
  state.notes = new Map(notes.map(n => [n.path, n]));
  state.folders = new Set(folders);

  if (!state.notes.size && state.store.kind === 'browser' && !(await meta.get('seeded'))) {
    for (const f of SEED.folders) { await state.store.addFolder(f); state.folders.add(f); }
    for (const [path, content] of Object.entries(SEED.notes)) await saveNote({ path, content });
    await meta.set('seeded', true);
    if (!location.hash) location.hash = '#/' + encodeURIComponent('00-Inbox/Welcome.md');
  }
  reindex(); renderTree(); route();
}

applyTheme();
wire();
boot();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('Update ready. Reload to use it.'); });
    });
  });
}
