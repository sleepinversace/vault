// Markdown rendering with [[wikilinks]], #tags and clickable task boxes.
import { Marked } from '../vendor/marked.js';
import DOMPurify from '../vendor/purify.js';

const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const stripFrontMatter = s => s.replace(/^---\n[\s\S]*?\n---\n?/, '');

// Remove code so links/tags inside code are not counted.
const stripCode = s => s.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

export function parseLinks(content) {
  const out = [];
  const re = /!?\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
  for (const m of stripCode(content).matchAll(re)) out.push(m[1].trim());
  return out;
}

export function parseTags(content) {
  const out = new Set();
  for (const m of stripCode(stripFrontMatter(content)).matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gu)) {
    if (!/^\d+$/.test(m[1])) out.add(m[1].toLowerCase());
  }
  return [...out];
}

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
          const path = resolve(t.target);
          return `<a class="wl${path ? '' : ' missing'}" data-target="${esc(t.target)}" href="#">${esc(t.alias || t.target)}</a>`;
        },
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
    },
  });
  return content => {
    taskIndex = 0;
    const html = marked.parse(stripFrontMatter(content));
    return DOMPurify.sanitize(html, { ADD_ATTR: ['data-target', 'data-tag', 'data-i'] });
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
