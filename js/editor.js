// The page you write on. Always editable, no codes on screen:
//   @            link to a note (pick from the list, or create one)
//   select text  toolbar: bold, italic, highlight, link, heading, list, box
//   quick starts "# " heading, "- " list, "[] " tick box, "> " quote, "!! " box
// Everything is saved back to Markdown by md.js.
import { toEditor, fromEditor, BOX_KINDS } from './md.js';

const KIND_LABEL = { note: 'Note', info: 'Info', tip: 'Tip', success: 'Done', question: 'Question', warning: 'Careful', danger: 'Problem', example: 'Example', quote: 'Quote', abstract: 'Summary' };

export function createEditor(root, { resolve, titles, onChange, onOpen, onPickNote }) {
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
    if (!lock) return;
    // Tables / code: edit as plain text in place.
    const pre = document.createElement('pre');
    pre.className = 'raw'; pre.contentEditable = 'true'; pre.textContent = lock.dataset.md;
    pre.dataset.raw = '1';
    lock.replaceWith(pre); pre.focus();
    pre.addEventListener('blur', () => {
      const d = document.createElement('div');
      d.className = 'locked'; d.contentEditable = 'false'; d.dataset.md = pre.textContent;
      d.innerHTML = toEditor(pre.textContent, resolve).html;
      const inner = d.querySelector('.locked'); if (inner) d.innerHTML = inner.innerHTML;
      pre.replaceWith(d); changed();
    }, { once: true });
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
      if (h?.classList.contains('box') || h?.classList.contains('locked')) { e.preventDefault(); if (empty(p)) { p.remove(); changed(); } return; }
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
    const rule = { '#': 'h1', '##': 'h2', '###': 'h3', '-': 'ul', '*': 'ul', '1.': 'ol', '[]': 'task', '>': 'blockquote', '!!': 'box' }[before.slice(0, -1)];
    if (!rule) return false;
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
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const s = sel();
    if (/^https?:\/\/\S+$/.test(text.trim()) && !s.isCollapsed) document.execCommand('createLink', false, text.trim());
    else document.execCommand('insertText', false, text);
  });

  return {
    load, value, refreshLinks,
    focusEnd() { root.focus(); const r = document.createRange(); r.selectNodeContents(root); r.collapse(false); sel().removeAllRanges(); sel().addRange(r); },
    isEmpty: () => !root.textContent.trim() && !root.querySelector('.locked,.link,img'),
  };
}
