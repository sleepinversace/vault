// Markdown rendering with [[wikilinks]], #tags and clickable task boxes.
import { Marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';

const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const stripFrontMatter = s => s.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '');

// Remove code so links/tags inside code are not counted.
const stripCode = s => s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

export function parseLinks(content) {
  const out = [];
  const re = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
  for (const m of stripCode(content).matchAll(re)) if (!isAttachment(m[1])) out.push(m[1].trim());
  return out;
}

// Links to images, PDFs etc. Vault stores notes only, so these aren't notes to link to.
export const isAttachment = t => /\.(png|jpe?g|gif|webp|svg|bmp|heic|pdf|mp[34]|m4a|wav|webm|mov|zip|docx?|xlsx?|pptx?|canvas|excalidraw)$/i.test(t.trim());

export function parseTags(content) {
  const out = new Set();
  for (const m of stripCode(stripFrontMatter(content)).matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)) {
    if (!/^\d+$/.test(m[1])) out.add(m[1].toLowerCase());
  }
  return [...out];
}

// Obsidian %%comments%% are hidden when reading (code blocks are left alone).
const stripComments = s => s.replace(/(```[\s\S]*?```|`[^`\n]*`)|%%[\s\S]*?%%/g, (all, code) => code || '');

// Obsidian callout types (and their aliases) grouped by colour.
const CALLOUT_KIND = {};
for (const [kind, names] of Object.entries({
  note: 'note', info: 'info todo', abstract: 'abstract summary tldr', tip: 'tip hint important',
  success: 'success check done', question: 'question help faq', warning: 'warning caution attention',
  danger: 'failure fail missing danger error bug', example: 'example', quote: 'quote cite',
})) for (const n of names.split(' ')) CALLOUT_KIND[n] = kind;

export function makeRenderer(resolve) {
  // resolve(title) -> path or null
  const marked = new Marked({ gfm: true, breaks: true });
  let taskIndex = 0;
  marked.use({
    extensions: [
      {
        name: 'wikilink', level: 'inline',
        start: src => src.match(/!?\[\[/)?.index,
        tokenizer(src) {
          const m = /^!?\[\[([^\]|#\n]+)(#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/.exec(src);
          if (m) return { type: 'wikilink', raw: m[0], target: m[1].trim(), alias: m[3]?.trim() };
        },
        renderer(t) {
          if (isAttachment(t.target)) return `<span class="attachment" title="Attachments stay in your Obsidian folder">📎 ${esc(t.alias || t.target)}</span>`;
          const path = resolve(t.target);
          return `<a class="wl${path ? '' : ' missing'}" data-target="${esc(t.target)}" href="#">${esc(t.alias || t.target)}</a>`;
        },
      },
      {
        // Obsidian ==highlight==
        name: 'highlight', level: 'inline',
        start: src => src.match(/==[^=\s]/)?.index,
        tokenizer(src) {
          const m = /^==([^=\n](?:[^\n]*?[^=\s])?)==/.exec(src);
          if (m) return { type: 'highlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) };
        },
        renderer(t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; },
      },
      {
        name: 'tag', level: 'inline',
        start: src => { const m = src.match(/(^|\s)#[\p{L}_]/u); return m ? m.index + m[1].length : undefined; },
        tokenizer(src) {
          const m = /^#([\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/u.exec(src);
          if (m) return { type: 'tag', raw: m[0], tag: m[1] };
        },
        renderer: t => `<a class="tag" data-tag="${esc(t.tag.toLowerCase())}" href="#">#${esc(t.tag)}</a>`,
      },
    ],
    renderer: {
      checkbox({ checked }) {
        return `<input type="checkbox" class="task" data-i="${taskIndex++}"${checked ? ' checked' : ''}> `;
      },
      // Obsidian callouts: > [!tip] Optional title   (add + or - after ] to make it foldable)
      blockquote({ tokens }) {
        const body = this.parser.parse(tokens);
        const m = /^<p>\[!([\w-]+)\]([+-]?)[ \t]*([^\n]*?)[ \t]*(?:<br>\n?|\n|(<\/p>))/.exec(body);
        if (!m) return `<blockquote>\n${body}</blockquote>\n`;
        const type = m[1].toLowerCase(), fold = m[2];
        const title = m[3].trim() || type[0].toUpperCase() + type.slice(1);
        let rest = body.slice(m[0].length);
        rest = m[4] ? rest : '<p>' + rest;
        rest = rest.replace(/^<p>\s*<\/p>\n?/, '');
        const kind = CALLOUT_KIND[type] || 'note';
        const head = `<span class="callout-title">${title}</span>`;
        return fold
          ? `<details class="callout" data-kind="${kind}"${fold === '+' ? ' open' : ''}><summary>${head}</summary><div class="callout-body">${rest}</div></details>\n`
          : `<div class="callout" data-kind="${kind}"><div class="callout-head">${head}</div><div class="callout-body">${rest}</div></div>\n`;
      },
    },
  });
  return content => {
    taskIndex = 0;
    const html = marked.parse(stripComments(stripFrontMatter(content)));
    return DOMPurify.sanitize(html, { ADD_ATTR: ['data-target', 'data-tag', 'data-i', 'data-kind'] });
  };
}

// Flip the n-th task box in the source text.
export function toggleTask(content, n) {
  let i = 0;
  const body = stripFrontMatter(content);
  const fm = content.slice(0, content.length - body.length);
  return fm + body.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/gm, (all, a, x, b) =>
    i++ === n ? a + (x === ' ' ? 'x' : ' ') + b : all);
}
