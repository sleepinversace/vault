// Notes are stored as plain Markdown (so they stay portable and easy to edit
// from anywhere), but you never see the codes: this file turns Markdown into
// the clean, editable page, and turns the page back into Markdown on save.
//
//   toEditor(markdown, resolve)  -> { html, frontMatter }
//   fromEditor(element)          -> markdown
//
// Links between notes are stored as [[Title]] / [[Title|label]], highlights as
// ==text==, boxes as "> [!tip] Title" — all invisible while you write.
import { Marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const FM = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/;
export const stripFrontMatter = s => s.replace(FM, '');
const stripCode = s => s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

// Links to images, PDFs etc. — notes only live here, so these aren't notes.
export const isImage = t => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(t.trim());
export const isAttachment =t => /\.(png|jpe?g|gif|webp|svg|bmp|heic|pdf|mp[34]|m4a|wav|webm|mov|zip|docx?|xlsx?|pptx?|canvas|excalidraw)$/i.test(t.trim());

export function parseLinks(content) {
  const out = [];
  const re = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
  for (const m of stripCode(content).matchAll(re)) if (!isAttachment(m[1])) out.push(m[1].trim());
  return out;
}

export function parseTags(content) {
  const out = new Set();
  for (const m of stripCode(stripFrontMatter(content)).matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)) {
    if (!/^\d+$/.test(m[1])) out.add(m[1].toLowerCase());
  }
  return [...out];
}

// Box types (and their aliases) grouped by colour.
export const BOX_KINDS = ['note', 'info', 'tip', 'success', 'question', 'warning', 'danger', 'example', 'quote', 'abstract'];
const KIND = {};
for (const [kind, names] of Object.entries({
  note: 'note', info: 'info todo', abstract: 'abstract summary tldr', tip: 'tip hint important',
  success: 'success check done', question: 'question help faq', warning: 'warning caution attention',
  danger: 'failure fail missing danger error bug', example: 'example', quote: 'quote cite',
})) for (const n of names.split(' ')) KIND[n] = kind;
const cap = s => s[0].toUpperCase() + s.slice(1);

// ---------- Markdown -> page ----------
function build({ editor, resolve }) {
  const marked = new Marked({ gfm: true, breaks: true });
  marked.use({
    extensions: [
      {
        name: 'wikilink', level: 'inline',
        start: src => src.match(/!?\[\[/)?.index,
        tokenizer(src) {
          const m = /^!?\[\[([^\]|#\n]+)(#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/.exec(src);
          if (m) return { type: 'wikilink', raw: m[0], target: m[1].trim(), anchor: m[2] || '', alias: m[3]?.trim() };
        },
        renderer(t) {
          if (t.raw[0] === '!' && isImage(t.target)) return `<span class="att pic" contenteditable="false" data-md="${esc(t.raw)}" data-file="${esc(t.target)}">${esc(t.alias || t.target)}</span>`;
          if (isAttachment(t.target)) return `<span class="att" contenteditable="false" data-md="${esc(t.raw)}">${esc(t.alias || t.target)}</span>`;
          const ok = resolve(t.target);
          return `<a class="link${ok ? '' : ' new'}" contenteditable="false" data-target="${esc(t.target)}" data-anchor="${esc(t.anchor)}"${t.alias ? ` data-alias="${esc(t.alias)}"` : ''} href="#">${esc(t.alias || t.target)}</a>`;
        },
      },
      {
        name: 'highlight', level: 'inline',
        start: src => src.match(/==[^=\s]/)?.index,
        tokenizer(src) {
          const m = /^==([^=\n](?:[^\n]*?[^=\s])?)==/.exec(src);
          if (m) return { type: 'highlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
        },
        renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; },
      },
      {
        name: 'hidden', level: 'inline',
        start: src => src.indexOf('') >= 0 ? src.indexOf('') : undefined,
        tokenizer(src) { const m = /^(\d+)/.exec(src); if (m) return { type: 'hidden', raw: m[0], n: +m[1] }; },
        renderer: t => `${t.n}`,
      },
      {
        name: 'tag', level: 'inline',
        start: src => { const m = src.match(/(^|\s)#[\p{L}_]/u); return m ? m.index + m[1].length : undefined; },
        tokenizer(src) {
          const m = /^#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/u.exec(src);
          if (m) return { type: 'tag', raw: m[0], tag: m[1] };
        },
        renderer: t => `<span class="tag" data-tag="${esc(t.tag.toLowerCase())}">#${esc(t.tag)}</span>`,
      },
    ],
    renderer: {
      checkbox({ checked }) {
        return editor
          ? `<span class="tick" contenteditable="false"><input type="checkbox" class="task"${checked ? ' checked' : ''}></span>`
          : `<input type="checkbox" class="task"${checked ? ' checked' : ''}> `;
      },
      blockquote({ tokens }) {
        const body = this.parser.parse(tokens);
        const m = /^<p>\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*?)[ \t]*(?:<br>\n?|\n|(<\/p>))/.exec(body);
        if (!m) return `<blockquote>\n${body}</blockquote>\n`;
        const type = m[1].toLowerCase(), kind = KIND[type] || 'note', title = m[3].trim();
        let rest = body.slice(m[0].length);
        rest = (m[4] ? rest : '<p>' + rest).replace(/^<p>\s*<\/p>\n?/, '') || '<p><br></p>';
        return `<div class="box" data-kind="${kind}" data-type="${esc(m[1])}" data-fold="${m[2]}"${title ? '' : ' data-untitled'}>`
          + `<div class="box-title">${title || cap(type)}</div><div class="box-body">${rest}</div></div>\n`;
      },
    },
  });
  return marked;
}

const LOCKED = new Set(['code', 'html']);
// Tables are edited cell by cell: each cell is its own small editable area.
const tableHtml = html => `<div class="tbl" contenteditable="false">${html.replace(/<(t[hd])(?=[\s>])/g, '<$1 contenteditable="true"')}</div>`;
const editorMarked = new Map(); // resolve fn -> Marked

export function toEditor(markdown, resolve) {
  const fm = (markdown.match(FM) || [''])[0];
  let body = markdown.slice(fm.length);
  // %%comments%% stay hidden but are kept exactly as written.
  const hidden = [];
  body = body.replace(/(`[^`\n]*`)|%%[\s\S]*?%%/g, (all, code) => code || `${hidden.push(all) - 1}`);
  if (!editorMarked.has(resolve)) editorMarked.set(resolve, build({ editor: true, resolve }));
  const marked = editorMarked.get(resolve);
  const tokens = marked.lexer(body);
  let html = '';
  for (const t of tokens) {
    if (t.type === 'space') continue;
    const one = Object.assign([t], { links: tokens.links });
    if (LOCKED.has(t.type)) {
      const raw = t.raw.replace(/(\d+)/g, (_, n) => hidden[n]).replace(/\n+$/, '');
      html += `<div class="locked" contenteditable="false" data-md="${esc(raw)}" title="Edit this part as text: double-click">${marked.parser(one)}</div>`;
    } else if (t.type === 'table') html += tableHtml(marked.parser(one));
    else html += marked.parser(one);
  }
  html = html.replace(/(\d+)/g, (_, n) => `<span class="hid" contenteditable="false" data-md="${esc(hidden[n])}" title="Hidden note (not shown when reading)">…</span>`);
  html = DOMPurify.sanitize(html || '<p><br></p>', { ADD_ATTR: ['contenteditable', 'data-untitled'] });
  return { html, frontMatter: fm };
}

// Plain read-only HTML (used to check that saving never changes a note's meaning).
export function render(markdown) {
  const marked = build({ editor: false, resolve: () => true });
  return DOMPurify.sanitize(marked.parse(stripFrontMatter(markdown)));
}

// ---------- page -> Markdown ----------
const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'HR', 'TABLE']);

function inline(node) {
  let out = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) { out += n.data.replace(/ /g, ' ').replace(/​/g, ''); continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName, inner = () => inline(n);
    if (n.dataset.md != null) out += n.dataset.md;
    else if (n.classList.contains('link')) {
      const label = n.textContent.trim(), target = n.dataset.target;
      const alias = label && label !== target ? label : n.dataset.alias;
      out += `[[${target}${n.dataset.anchor || ''}${alias && alias !== target ? '|' + alias : ''}]]`;
    }
    else if (n.classList.contains('tick') || tag === 'INPUT') continue;
    else if (tag === 'BR') out += '\n';
    else if (tag === 'STRONG' || tag === 'B') out += wrap(inner(), '**');
    else if (tag === 'EM' || tag === 'I') out += wrap(inner(), '*');
    else if (tag === 'MARK') out += wrap(inner(), '==');
    else if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') out += wrap(inner(), '~~');
    else if (tag === 'CODE') out += '`' + n.textContent + '`';
    else if (tag === 'A') out += `[${inner()}](${n.getAttribute('href') || ''})`;
    else if (tag === 'IMG') out += `![${n.getAttribute('alt') || ''}](${n.getAttribute('src') || ''})`;
    else if (BLOCK.has(tag)) out += (out && !out.endsWith('\n') ? '\n' : '') + inline(n);
    else out += inner();
  }
  return out;
}
// Keep spaces outside the markers: "** bold**" wouldn't count as bold.
function wrap(s, m) {
  if (!s.trim()) return s;
  const [, a, mid, b] = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
  return `${a}${m}${mid}${m}${b}`;
}
const trimLines = s => s.replace(/\n+$/, '').replace(/^\n+/, '');

function list(el, depth) {
  const ordered = el.tagName === 'OL';
  let i = +(el.getAttribute('start') || 1);
  const items = [...el.children].filter(c => c.tagName === 'LI');
  const loose = items.some(li => [...li.children].some(c => c.tagName === 'P'));
  return items.map(li => {
    const marker = ordered ? `${i++}. ` : '- ';
    const box = li.querySelector(':scope > .tick input, :scope > input.task, :scope > p > .tick input, :scope > p > input.task');
    const pad = ' '.repeat(marker.length);
    const parts = [];
    let text = '';
    for (const c of li.childNodes) {
      if (c.nodeType === 1 && (c.tagName === 'UL' || c.tagName === 'OL')) {
        if (text.trim()) parts.push(text); text = '';
        parts.push(list(c, depth + 1));
      } else if (c.nodeType === 1 && c.tagName === 'P') {
        if (text.trim()) parts.push(text); text = '';
        parts.push(inline(c));
      } else if (c.nodeType === 1 && BLOCK.has(c.tagName)) {
        if (text.trim()) parts.push(text); text = '';
        parts.push(blocks(c.parentNode === li ? wrapOne(c) : c));
      } else {
        const tmp = document.createElement('span'); tmp.append(c.cloneNode(true)); text += inline(tmp);
      }
    }
    if (text.trim() || !parts.length) parts.push(text);
    const head = (box ? `[${box.checked ? 'x' : ' '}] ` : '') + trimLines(parts.shift() || '').replace(/^\s+/, '');
    const rest = parts.map(p => p.split('\n').map(l => l ? pad + l : l).join('\n'));
    const sep = loose ? '\n\n' : '\n';
    return marker + head.split('\n').join('\n' + pad) + (rest.length ? sep + rest.join(sep) : '');
  }).join(loose ? '\n\n' : '\n');
}
const wrapOne = c => { const d = document.createElement('div'); d.append(c.cloneNode(true)); return d; };

// A paragraph line that merely starts like a heading/list/quote stays plain text.
const plain = t => t.split('\n').map(l => l.replace(/^(\s*)(#{1,6}(?=\s)|[-*+](?=\s)|\d+[.)](?=\s)|>)/, '$1\\$2')).join('\n');

function blocks(root) {
  const out = [];
  let loose = '';
  const flush = () => { if (loose.trim()) out.push(trimLines(loose)); loose = ''; };
  for (const n of root.childNodes) {
    if (n.nodeType === 3) { loose += n.data; continue; }
    if (n.nodeType !== 1) continue;
    const tag = n.tagName;
    if (!BLOCK.has(tag) && !n.classList.contains('locked') && !n.classList.contains('box')) {
      const tmp = document.createElement('span'); tmp.append(n.cloneNode(true)); loose += inline(tmp); continue;
    }
    flush();
    if (n.classList.contains('tbl')) { const t = tableMd(n); if (t) out.push(t); }
    else if (n.classList.contains('locked')) out.push(n.dataset.md);
    else if (n.classList.contains('box')) {
      const titleEl = n.querySelector('.box-title');
      const title = titleEl ? inline(titleEl).replace(/\n/g, ' ').trim() : '';
      const type = n.dataset.type || n.dataset.kind || 'note';
      const keepTitle = !(n.hasAttribute('data-untitled') && title === cap(type.toLowerCase()));
      const body = blocks(n.querySelector('.box-body') || document.createElement('div'));
      const head = `> [!${type}]${n.dataset.fold || ''}${keepTitle && title ? ' ' + title : ''}`;
      out.push([head, ...(body ? body.split('\n').map(l => l ? '> ' + l : '>') : [])].join('\n'));
    }
    else if (/^H[1-6]$/.test(tag)) { const t = inline(n).replace(/\n/g, ' ').trim(); if (t) out.push('#'.repeat(+tag[1]) + ' ' + t); }
    else if (tag === 'UL' || tag === 'OL') out.push(list(n, 0));
    else if (tag === 'BLOCKQUOTE') { const b = blocks(n); out.push(b.split('\n').map(l => l ? '> ' + l : '>').join('\n')); }
    else if (tag === 'PRE') { const lang = (n.querySelector('code')?.className.match(/language-(\S+)/) || [])[1] || ''; out.push('```' + lang + '\n' + n.textContent.replace(/\n$/, '') + '\n```'); }
    else if (tag === 'HR') out.push('---');
    else if (tag === 'DIV' && [...n.children].some(c => BLOCK.has(c.tagName) || c.classList.contains('box') || c.classList.contains('locked'))) { const b = blocks(n); if (b) out.push(b); }
    else { const t = trimLines(inline(n)); if (t.trim()) out.push(plain(t)); }
  }
  flush();
  return out.join('\n\n');
}

export function tableMd(t) {
  const rows = [...t.querySelectorAll('tr')];
  if (!rows.length) return '';
  const cell = c => (c ? inline(c) : '').replace(/\s*\n\s*/g, ' ').replace(/(^|[^\\])\|/g, '$1\\|').trim();
  const head = [...rows[0].children];
  const line = cs => '| ' + cs.join(' | ') + ' |';
  const sep = head.map(c => ({ center: ':---:', right: '---:', left: ':---' })[c.getAttribute('align') || c.style.textAlign] || '---');
  return [line(head.map(cell)), line(sep), ...rows.slice(1).map(r => line(head.map((_, i) => cell(r.children[i]))))].join('\n');
}

export function fromEditor(root, frontMatter = '') {
  const md = blocks(root).replace(/\s+$/, '');
  return frontMatter + (md ? md + '\n' : '');
}
