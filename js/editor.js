// The page you write on. Always editable, no codes on screen:
//   @            link to a note (pick from the list, or create one)
//   select text  toolbar: bold, italic, highlight, link, heading, list, box
//   quick starts "# " heading, "- " list, "[] " tick box, "> " quote, "!! " box
// Everything is saved back to Markdown by md.js.
import { toEditor, fromEditor, tableMd, BOX_KINDS } from './md.js';

const KIND_LABEL = { note: 'Note', info: 'Info', tip: 'Tip', success: 'Done', question: 'Question', warning: 'Careful', danger: 'Problem', example: 'Example', quote: 'Quote', abstract: 'Summary' };

export function createEditor(root, { resolve, titles, onChange, onOpen, onPickNote, onImage, fileUrl }) {
  let frontMatter = '', loading = false;
  document.execCommand('defaultParagraphSeparator', false, 'p');

  const changed = () => { if (!loading) onChange(); };
  const sel = () => getSelection();
  const inRoot = n => n && root.contains(n.nodeType === 1 ? n : n.parentNode);
  const blockOf = n => { while (n && n.parentNode !== root) n = n.parentNode; return n; };

  function load(markdown) {
    loading = true;
    const r = toEditor(markdown, resolve);
    frontMatter = r.frontMatter;
    root.innerHTML = r.html;
    decorate(root);
    loading = false;
    closePop(); hideBar();
  }
  const value = () => fromEditor(root, frontMatter);

  // ---------- links (chips) ----------
  function chip(target, label) {
    const a = document.createElement('a');
    a.className = 'link' + (resolve(target) ? '' : ' new');
    a.contentEditable = 'false';
    a.dataset.target = target; a.dataset.anchor = '';
    if (label && label !== target) a.dataset.alias = label;
    a.href = '#'; a.textContent = label || target;
    return a;
  }
  function refreshLinks() {
    for (const a of root.querySelectorAll('a.link')) a.classList.toggle('new', !resolve(a.dataset.target));
  }

  root.addEventListener('click', e => {
    const a = e.target.closest('a.link');
    if (a) { e.preventDefault(); onOpen(a.dataset.target); return; }
    const ext = e.target.closest('a[href]');
    if (ext && /^https?:/.test(ext.getAttribute('href')) && (e.ctrlKey || e.metaKey)) { open(ext.href, '_blank', 'noopener'); return; }
    const tag = e.target.closest('.tag');
    if (tag && (e.ctrlKey || e.metaKey)) { onOpen('#' + tag.dataset.tag); return; }
    const box = e.target.closest('.box-title');
    if (box && e.offsetX < 22) { cycleKind(box.parentNode); return; }
    if (e.target.matches('input.task')) {
      e.target.toggleAttribute('checked', e.target.checked);
      e.target.closest('li')?.classList.toggle('done', e.target.checked);
      changed();
    }
  });
  root.addEventListener('dblclick', e => {
    const lock = e.target.closest('.locked');
    if (lock) rawEdit(lock, lock.dataset.md);
  });
  // Code (or a table, on request): edit as plain text in place, shown nicely again on leaving.
  function rawEdit(el, md) {
    const pre = document.createElement('pre');
    pre.className = 'raw'; pre.contentEditable = 'true'; pre.textContent = md;
    pre.dataset.raw = '1';
    el.replaceWith(pre); pre.focus();
    pre.addEventListener('blur', () => {
      const t = document.createElement('div');
      t.innerHTML = toEditor(pre.textContent, resolve).html;
      decorate(t);
      pre.replaceWith(...t.childNodes); changed();
    }, { once: true });
  }

  // ---------- tables ----------
  const TOOLS = [['row', '+ Row'], ['col', '+ Column'], ['delrow', '− Row'], ['delcol', '− Column'], ['text', 'Edit as text']];
  let lastCell = null;
  function decorate(scope) {
    for (const t of scope.querySelectorAll('.tbl')) {
      if (t.querySelector('.tbl-tools')) continue;
      const bar = document.createElement('div'); bar.className = 'tbl-tools';
      for (const [act, label] of TOOLS) {
        const b = document.createElement('button'); b.type = 'button'; b.dataset.act = act; b.textContent = label; bar.append(b);
      }
      t.append(bar);
    }
    for (const p of scope.querySelectorAll('.pic[data-file]')) showPic(p);
  }
  const newCell = tag => { const c = document.createElement(tag); c.contentEditable = 'true'; return c; };
  const cellsOf = tr => [...tr.children].filter(c => c.matches('td,th'));
  const rowsOf = t => [...t.querySelectorAll('tr')];
  function addRow(t, after) {
    const n = cellsOf(rowsOf(t)[0]).length, tr = document.createElement('tr');
    for (let i = 0; i < n; i++) tr.append(newCell('td'));
    let body = t.querySelector('tbody');
    if (!body) { body = document.createElement('tbody'); t.querySelector('table').append(body); }
    if (after && after.parentNode === body) after.after(tr); else body.prepend(tr);
    return tr;
  }
  document.addEventListener('selectionchange', () => { const c = closest(sel().anchorNode, 'td,th'); if (c && root.contains(c)) lastCell = c; });
  root.addEventListener('mousedown', e => {
    const b = e.target.closest('.tbl-tools button'); if (!b) return;
    e.preventDefault();
    const t = b.closest('.tbl');
    const here = closest(sel().anchorNode, 'td,th');
    const cell = here && t.contains(here) ? here : lastCell && t.contains(lastCell) ? lastCell : t.querySelector('td,th');
    const tr = cell.parentNode, ci = cellsOf(tr).indexOf(cell);
    let focus = null;
    if (b.dataset.act === 'row') focus = cellsOf(addRow(t, tr.closest('thead') ? null : tr))[ci];
    if (b.dataset.act === 'col') for (const r of rowsOf(t)) { const c = newCell(r.closest('thead') ? 'th' : 'td'); cellsOf(r)[ci].after(c); if (r === tr) focus = c; }
    if (b.dataset.act === 'delrow') {
      if (tr.closest('thead')) { for (const c of cellsOf(tr)) c.textContent = ''; focus = cell; }
      else { const near = tr.previousElementSibling || tr.nextElementSibling; tr.remove(); focus = near ? cellsOf(near)[ci] : t.querySelector('th'); }
    }
    if (b.dataset.act === 'delcol') {
      if (cellsOf(tr).length < 2) { const p = document.createElement('p'); p.append(document.createElement('br')); t.replaceWith(p); caretIn(p); changed(); return; }
      for (const r of rowsOf(t)) cellsOf(r)[ci]?.remove();
      focus = cellsOf(tr)[Math.max(0, ci - 1)];
    }
    if (b.dataset.act === 'text') { rawEdit(t, tableMd(t)); return; }
    if (focus) { focus.focus(); caretIn(focus, true); }
    changed();
  });
  // Inside a cell: Tab / Enter move between cells (and add a row at the end), never break the table.
  root.addEventListener('keydown', e => {
    const cell = e.target.closest?.('td,th');
    if (!cell || !root.contains(cell) || (pick && !pop.hidden)) return;
    if (e.key !== 'Tab' && e.key !== 'Enter') return;
    e.preventDefault(); e.stopPropagation();
    const t = cell.closest('.tbl'), all = [...t.querySelectorAll('td,th')], tr = cell.parentNode, ci = cellsOf(tr).indexOf(cell);
    let next;
    if (e.key === 'Tab') next = all[all.indexOf(cell) + (e.shiftKey ? -1 : 1)] || (e.shiftKey ? null : cellsOf(addRow(t, tr.closest('thead') ? null : tr))[0]);
    else {
      const rows = rowsOf(t), below = rows[rows.indexOf(tr) + 1];
      next = below ? cellsOf(below)[ci] : cellsOf(addRow(t, tr))[ci];
    }
    if (next) { next.focus(); caretIn(next, true); changed(); }
  }, true);
  function newTable(p) {
    const t = document.createElement('div');
    t.innerHTML = toEditor('|  |  |\n| --- | --- |\n|  |  |\n', resolve).html;
    decorate(t);
    const tbl = t.firstElementChild;
    const after = document.createElement('p'); after.append(document.createElement('br'));
    p.replaceWith(tbl, after);
    const first = tbl.querySelector('th'); first.focus(); caretIn(first);
  }

  // ---------- pictures ----------
  function showPic(span) {
    const name = span.dataset.file; if (!name || !fileUrl) return;
    span.classList.add('loading');
    fileUrl(name).then(url => {
      const img = new Image(); img.src = url; img.alt = span.textContent; img.draggable = false;
      span.replaceChildren(img); span.classList.remove('loading'); span.classList.add('ready');
    }).catch(() => { span.classList.remove('loading'); span.classList.add('missing'); span.title = 'This picture isn’t in your Vault storage'; });
  }
  async function addImages(files, range) {
    for (const f of files) {
      const span = document.createElement('span');
      span.className = 'att pic loading'; span.contentEditable = 'false'; span.dataset.md = ''; span.textContent = 'Adding picture…';
      if (range && inRoot(range.startContainer) && !range.startContainer.parentElement?.closest('.tbl')) { range.insertNode(span); range.setStartAfter(span); range.collapse(true); }
      else root.append(span);
      try {
        const name = await onImage(f);
        span.dataset.md = `![[${name}]]`; span.dataset.file = name; span.textContent = name;
        showPic(span); changed();
      } catch (err) { span.remove(); }
    }
  }
  root.addEventListener('dragover', e => { if ([...e.dataTransfer.items].some(i => i.kind === 'file')) e.preventDefault(); });
  root.addEventListener('drop', e => {
    const files = [...e.dataTransfer.files].filter(f => f.type.startsWith('image/'));
    if (!files.length || !onImage) return;
    e.preventDefault();
    const r = document.caretRangeFromPoint?.(e.clientX, e.clientY) || (sel().rangeCount ? sel().getRangeAt(0) : null);
    addImages(files, r);
  });

  function cycleKind(box) {
    const i = BOX_KINDS.indexOf(box.dataset.kind);
    const k = BOX_KINDS[(i + 1) % BOX_KINDS.length];
    const title = box.querySelector('.box-title');
    if (title.textContent.trim() === (KIND_LABEL[box.dataset.kind] || '')) title.textContent = KIND_LABEL[k];
    box.dataset.kind = k; box.dataset.type = k;
    changed();
  }

  // ---------- @ picker ----------
  const pop = document.createElement('div');
  pop.className = 'pop'; pop.hidden = true; document.body.append(pop);
  let pick = null; // { node, start, items, i }

  function caretRect() {
    const r = sel().rangeCount && sel().getRangeAt(0).cloneRange();
    if (!r) return null;
    let rect = r.getBoundingClientRect();
    if (!rect.width && !rect.height) { const s = document.createElement('span'); s.textContent = '​'; r.insertNode(s); rect = s.getBoundingClientRect(); s.remove(); }
    return rect;
  }

  function checkAt() {
    const s = sel();
    if (!s.isCollapsed || !s.rangeCount) return closePop();
    const node = s.anchorNode, off = s.anchorOffset;
    if (node?.nodeType !== 3 || !inRoot(node)) return closePop();
    const before = node.data.slice(0, off);
    const m = /(^|[\s(])@([^@\n]{0,40})$/.exec(before);
    if (!m || /\s\s$/.test(m[2])) return closePop();
    const q = m[2].toLowerCase();
    const all = titles();
    let items = all.filter(t => t.toLowerCase().includes(q))
      .sort((a, b) => (b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q)) || a.localeCompare(b)).slice(0, 7);
    if (m[2].trim() && !all.some(t => t.toLowerCase() === q.trim())) items.push({ create: m[2].trim() });
    if (!items.length) return closePop();
    pick = { node, start: off - m[2].length - 1, end: off, items, i: 0 };
    paintPop();
  }
  function paintPop() {
    pop.replaceChildren(...pick.items.map((it, i) => {
      const b = document.createElement('button');
      b.className = 'pop-item' + (i === pick.i ? ' on' : '');
      if (typeof it === 'string') { b.textContent = it; }
      else { b.innerHTML = '<span class="pop-new">New note</span> '; b.append(it.create); }
      b.onmousedown = e => { e.preventDefault(); pick.i = i; acceptPick(); };
      return b;
    }));
    const r = caretRect();
    pop.hidden = false;
    if (r) {
      const w = pop.offsetWidth, h = pop.offsetHeight;
      pop.style.left = Math.min(r.left, innerWidth - w - 12) + 'px';
      pop.style.top = (r.bottom + h + 8 > innerHeight ? r.top - h - 6 : r.bottom + 6) + 'px';
    }
  }
  function closePop() { pop.hidden = true; pick = null; }
  function acceptPick() {
    const it = pick.items[pick.i], title = typeof it === 'string' ? it : it.create;
    const r = document.createRange();
    r.setStart(pick.node, pick.start); r.setEnd(pick.node, pick.end);
    r.deleteContents();
    const a = chip(title), space = document.createTextNode(' ');
    r.insertNode(space); r.insertNode(a);
    const s = sel(); s.removeAllRanges(); const c = document.createRange(); c.setStart(space, 1); c.collapse(true); s.addRange(c);
    closePop(); changed();
  }

  // ---------- selection toolbar ----------
  const bar = document.createElement('div');
  bar.className = 'bar'; bar.hidden = true;
  const tools = [
    ['bold', 'B', 'Bold (Ctrl+B)'], ['italic', 'I', 'Italic (Ctrl+I)'], ['mark', '', 'Highlight (Ctrl+Shift+H)'],
    ['link', '', 'Link to a note'], '|', ['h', 'H', 'Heading'], ['list', '', 'List'], ['box', '', 'Put in a box'],
  ];
  for (const t of tools) {
    if (t === '|') { bar.append(Object.assign(document.createElement('span'), { className: 'bar-sep' })); continue; }
    const b = document.createElement('button');
    b.className = 'bar-btn b-' + t[0]; b.title = t[2]; b.dataset.cmd = t[0];
    b.innerHTML = t[1] || `<svg><use href="#i-${t[0]}"/></svg>`;
    b.onmousedown = e => { e.preventDefault(); run(t[0]); };
    bar.append(b);
  }
  document.body.append(bar);

  function showBar() {
    const s = sel();
    if (!s.rangeCount || s.isCollapsed || !inRoot(s.anchorNode) || !inRoot(s.focusNode) || !s.toString().trim()) return hideBar();
    const r = s.getRangeAt(0).getBoundingClientRect();
    bar.hidden = false;
    const w = bar.offsetWidth;
    bar.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 8)) + 'px';
    bar.style.top = Math.max(8, r.top - bar.offsetHeight - 10) + 'px';
    const inMark = !!closest(s.anchorNode, 'mark');
    bar.querySelector('.b-mark').classList.toggle('on', inMark);
    bar.querySelector('.b-bold').classList.toggle('on', document.queryCommandState('bold'));
    bar.querySelector('.b-italic').classList.toggle('on', document.queryCommandState('italic'));
  }
  function hideBar() { bar.hidden = true; }
  const closest = (n, s) => (n?.nodeType === 3 ? n.parentNode : n)?.closest?.(s);
  document.addEventListener('selectionchange', () => requestAnimationFrame(showBar));
  root.addEventListener('blur', () => setTimeout(() => { if (!bar.matches(':hover')) hideBar(); }, 120));

  function run(cmd) {
    const s = sel(); if (!s.rangeCount) return;
    const range = s.getRangeAt(0);
    if (cmd === 'bold' || cmd === 'italic') document.execCommand(cmd);
    else if (cmd === 'mark') {
      const m = closest(s.anchorNode, 'mark');
      if (m && root.contains(m)) m.replaceWith(...m.childNodes);
      else {
        const mark = document.createElement('mark');
        mark.append(range.extractContents()); range.insertNode(mark);
        s.removeAllRanges(); const r = document.createRange(); r.selectNodeContents(mark); s.addRange(r);
      }
    }
    else if (cmd === 'link') {
      const text = s.toString().trim(), saved = range.cloneRange();
      onPickNote(text, target => {
        if (!target) return;
        saved.deleteContents();
        const a = chip(target, text); saved.insertNode(a);
        const r = document.createRange(); r.setStartAfter(a); r.collapse(true); s.removeAllRanges(); s.addRange(r);
        root.focus(); changed();
      });
      return hideBar();
    }
    else if (cmd === 'h') {
      const b = closest(range.startContainer, 'p,h1,h2,h3,h4');
      if (b && root.contains(b) && !b.closest('li')) setBlock(b, { H2: 'h3', H3: 'p', H1: 'h2' }[b.tagName] || 'h2');
    }
    else if (cmd === 'list') {
      const li = closest(range.startContainer, 'li');
      if (li && root.contains(li)) unlist(li);
      else { const p = closest(range.startContainer, 'p,h1,h2,h3,h4'); if (p && root.contains(p)) setBlock(p.tagName === 'P' ? p : setBlock(p, 'p'), 'ul'); }
    }
    else if (cmd === 'box') toggleBox(range);
    changed(); showBar();
  }

  function toggleBox(range) {
    const inBox = closest(range.startContainer, '.box');
    if (inBox && root.contains(inBox)) {
      const body = inBox.querySelector('.box-body');
      inBox.replaceWith(...body.childNodes); return;
    }
    const first = blockOf(range.startContainer), last = blockOf(range.endContainer);
    if (!first) return;
    const box = document.createElement('div');
    box.className = 'box'; box.dataset.kind = 'note'; box.dataset.type = 'note'; box.dataset.fold = '';
    box.innerHTML = `<div class="box-title">${KIND_LABEL.note}</div><div class="box-body"></div>`;
    first.before(box);
    const body = box.querySelector('.box-body');
    let n = first;
    while (n) { const nx = n === last ? null : n.nextSibling; body.append(n); n = nx; }
  }

  // ---------- typing ----------
  root.addEventListener('keydown', e => {
    if (pick && !pop.hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pick.i = (pick.i + (e.key === 'ArrowDown' ? 1 : -1) + pick.items.length) % pick.items.length; paintPop(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); acceptPick(); return; }
      if (e.key === 'Escape') { e.preventDefault(); closePop(); return; }
    }
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'h') { e.preventDefault(); run('mark'); return; }
    if (mod && e.key.toLowerCase() === 'k' && !sel().isCollapsed) { e.preventDefault(); e.stopPropagation(); run('link'); return; }
    if (e.key === 'Tab') { e.preventDefault(); document.execCommand(e.shiftKey ? 'outdent' : 'indent'); changed(); return; }
    const s = sel();
    if (!s.isCollapsed || !inRoot(s.anchorNode)) return;
    const li = closest(s.anchorNode, 'li');
    const empty = el => !el.textContent.replace(/​/g, '').trim() && !el.querySelector('.link,.att,img');
    if (e.key === 'Enter' && !e.shiftKey && li && root.contains(li) && empty(li)) { e.preventDefault(); unlist(li); changed(); return; }
    if (e.key === 'Backspace' && li && root.contains(li) && atStart(li, s)) { e.preventDefault(); unlist(li); changed(); return; }
    const p = closest(s.anchorNode, 'p');
    const body = p?.parentNode?.classList?.contains('box-body') ? p.parentNode : null;
    if (e.key === 'Enter' && !e.shiftKey && body && p === body.lastElementChild && empty(p) && body.children.length > 1) {
      e.preventDefault(); body.closest('.box').after(p); caretIn(p); changed(); return;
    }
    if (e.key === 'Backspace' && p && p.parentNode === root && atStart(p, s)) {
      const h = p.previousElementSibling; // keep the browser from merging into a box/list oddly
      if (h?.classList.contains('box') || h?.classList.contains('locked') || h?.classList.contains('tbl')) { e.preventDefault(); if (empty(p)) { p.remove(); changed(); } return; }
    }
  });
  function atStart(el, s) {
    const r = document.createRange(); r.selectNodeContents(el); r.setEnd(s.anchorNode, s.anchorOffset);
    return !r.toString().replace(/​/g, '').length;
  }

  // "# " heading, "- " list, "1. " numbered, "[] " tick box, "> " quote, "!! " box — at the start of a line.
  // Runs right after the space is typed (works with every keyboard, including phones).
  function quickStart() {
    const s = sel(); if (!s.isCollapsed) return false;
    const node = s.anchorNode; if (node?.nodeType !== 3) return false;
    const block = paraOf(node); if (!block || block.firstChild !== node) return false;
    const before = node.data.slice(0, s.anchorOffset);
    if (!/[  ]$/.test(before)) return false;
    const rule = { '#': 'h1', '##': 'h2', '###': 'h3', '-': 'ul', '*': 'ul', '1.': 'ol', '[]': 'task', '>': 'blockquote', '!!': 'box', '||': 'table' }[before.slice(0, -1)];
    if (!rule) return false;
    if (rule === 'table') { node.data = node.data.slice(before.length); newTable(block); changed(); return true; }
    node.data = node.data.slice(before.length);
    setBlock(block, rule);
    return true;
  }

  // The paragraph the caret is in, if it sits directly on the page or in a box.
  function paraOf(n) {
    const p = closest(n, 'p');
    return p && root.contains(p) && (p.parentNode === root || p.parentNode.classList?.contains('box-body')) ? p : null;
  }
  const caretIn = (el, atEnd = false) => {
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(!atEnd);
    const s = sel(); s.removeAllRanges(); s.addRange(r);
  };
  const filled = el => { if (!el.textContent && !el.querySelector('br,img,.link,.att')) el.append(document.createElement('br')); return el; };

  // Turn one paragraph into a heading, list item, tick box, quote or box.
  function setBlock(p, kind) {
    const kids = [...p.childNodes];
    if (/^h\d$/.test(kind) || kind === 'p') {
      const h = document.createElement(kind); h.append(...kids); p.replaceWith(filled(h)); caretIn(h); return h;
    }
    if (kind === 'ul' || kind === 'ol' || kind === 'task') {
      const tag = kind === 'ol' ? 'OL' : 'UL';
      const li = document.createElement('li'); li.append(...kids); filled(li);
      if (kind === 'task') addTick(li);
      const prev = p.previousElementSibling, next = p.nextElementSibling;
      if (prev?.tagName === tag) { prev.append(li); p.remove(); }
      else if (next?.tagName === tag) { next.prepend(li); p.remove(); }
      else { const list = document.createElement(tag); list.append(li); p.replaceWith(list); }
      const r = document.createRange();
      const tick = li.querySelector(':scope > .tick');
      if (tick) r.setStartAfter(tick); else r.setStart(li, 0);
      r.collapse(true); sel().removeAllRanges(); sel().addRange(r);
      return li;
    }
    if (kind === 'blockquote') {
      const q = document.createElement('blockquote'); const inner = document.createElement('p'); inner.append(...kids);
      q.append(filled(inner)); p.replaceWith(q); caretIn(inner); return q;
    }
    if (kind === 'box') {
      filled(p);
      const r = document.createRange(); r.selectNodeContents(p); toggleBox(r); caretIn(p); return p;
    }
  }

  // Lift a list item back out into a plain paragraph.
  function unlist(li) {
    const list = li.parentNode, p = document.createElement('p');
    li.querySelector(':scope > .tick')?.remove();
    p.append(...li.childNodes); filled(p);
    const after = [...list.children].slice([...list.children].indexOf(li) + 1);
    if (after.length) { const rest = document.createElement(list.tagName); rest.append(...after); list.after(rest); }
    list.after(p); li.remove();
    if (!list.children.length) list.remove();
    caretIn(p); return p;
  }
  function addTick(li) {
    if (!li || li.querySelector(':scope > .tick')) return;
    const t = document.createElement('span');
    t.className = 'tick'; t.contentEditable = 'false';
    t.innerHTML = '<input type="checkbox" class="task">';
    li.prepend(t);
  }

  root.addEventListener('input', e => {
    if (e.inputType === 'insertText' && / | /.test(e.data || '')) quickStart();
    // New line in a tick-box list gets its own box.
    if (e.inputType === 'insertParagraph') {
      const li = closest(sel().anchorNode, 'li');
      if (li?.previousElementSibling?.querySelector(':scope > .tick')) {
        addTick(li);
        const tick = li.querySelector(':scope > .tick'), box = tick.querySelector('input');
        box.checked = false; box.removeAttribute('checked'); li.classList.remove('done');
        if (!li.textContent.trim()) { const r = document.createRange(); r.setStartAfter(tick); r.collapse(true); sel().removeAllRanges(); sel().addRange(r); }
      }
    }
    if (!root.firstChild) root.innerHTML = '<p><br></p>';
    checkAt();
    changed();
  });
  root.addEventListener('keyup', e => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) checkAt(); });

  // Paste as plain text (keeps notes clean); a pasted URL over selected text becomes a link.
  root.addEventListener('paste', e => {
    const pics = [...e.clipboardData.files].filter(f => f.type.startsWith('image/'));
    if (pics.length && onImage) { e.preventDefault(); addImages(pics, sel().rangeCount ? sel().getRangeAt(0) : null); return; }
    e.preventDefault();
    let text = e.clipboardData.getData('text/plain');
    if (e.target.closest?.('td,th')) text = text.replace(/\s*\n\s*/g, ' ');
    const s = sel();
    if (/^https?:\/\/\S+$/.test(text.trim()) && !s.isCollapsed) document.execCommand('createLink', false, text.trim());
    else document.execCommand('insertText', false, text);
  });

  return {
    load, value, refreshLinks,
    focusEnd() { root.focus(); const r = document.createRange(); r.selectNodeContents(root); r.collapse(false); sel().removeAllRanges(); sel().addRange(r); },
    isEmpty: () => !root.textContent.trim() && !root.querySelector('.locked,.link,img,.tbl,.pic'),
  };
}
