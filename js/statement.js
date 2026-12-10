// Reads a bank statement PDF in the browser: pulls out the text lines,
// then finds the transactions. Works for statements that list
// date · description · amount · running balance (Nedbank and similar).

// ---- PDF text ----
export async function pdfLines(bytes, inflate = browserInflate) {
  const raw = latin1(bytes);
  const pages = [];
  const re = /stream\r?\n/g; let m;
  while ((m = re.exec(raw))) {
    const start = m.index + m[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    const dict = raw.slice(Math.max(0, raw.lastIndexOf('<<', m.index)), m.index);
    let data = bytes.subarray(start, end);
    if (/FlateDecode/.test(dict)) { try { data = await inflate(trimEol(data)); } catch { continue; } }
    else if (/\/Filter/.test(dict)) continue;
    const text = latin1(data);
    if (!/\bT[jJ]\b/.test(text)) continue;
    pages.push(linesOf(text));
    re.lastIndex = end;
  }
  return pages.flat();
}

function trimEol(b) { let e = b.length; while (e && (b[e - 1] === 10 || b[e - 1] === 13)) e--; return b.subarray(0, e); }
function latin1(b) { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; }
async function browserInflate(b) {
  const ds = new DecompressionStream('deflate');
  const out = new Response(new Blob([b]).stream().pipeThrough(ds));
  return new Uint8Array(await out.arrayBuffer());
}

// Tokenise a content stream and place each shown string at its x/y.
function linesOf(src) {
  const chars = [];
  let tx = 0, ty = 0, lx = 0, ly = 0, size = 10;
  const stack = [];
  const tok = /\((?:\\.|[^\\)])*\)|\[[^\]]*\]|\/[^\s\/\[\]()<>]+|-?\d*\.?\d+|[A-Za-z'"*]+/g;
  let t;
  while ((t = tok.exec(src))) {
    const v = t[0];
    if (/^-?\d*\.?\d+$/.test(v)) { stack.push(+v); continue; }
    if (v[0] === '/' ) { stack.push(v); continue; }
    if (v[0] === '(' ) { stack.push(unescape(v.slice(1, -1))); continue; }
    if (v[0] === '[' ) { stack.push((v.match(/\((?:\\.|[^\\)])*\)/g) || []).map(s => unescape(s.slice(1, -1))).join('')); continue; }
    switch (v) {
      case 'BT': tx = ty = lx = ly = 0; break;
      case 'Tf': size = +stack[stack.length - 1] || size; break;
      case 'Td': case 'TD': { const y = stack[stack.length - 1], x = stack[stack.length - 2]; lx += x; ly += y; tx = lx; ty = ly; break; }
      case 'Tm': { const f = stack.slice(-6); lx = tx = f[4]; ly = ty = f[5]; break; }
      case 'T*': ly -= size * 1.2; tx = lx; ty = ly; break;
      case 'Tj': case 'TJ': case "'": { const s = stack[stack.length - 1]; if (typeof s === 'string') chars.push({ x: tx, y: ty, s, size }); break; }
    }
    if (/^[A-Za-z'"*]+$/.test(v)) stack.length = 0;
  }
  // group by line (same y), left to right; a wide gap becomes a tab (column break)
  const rows = new Map();
  for (const c of chars) { const k = Math.round(c.y); (rows.get(k) || rows.set(k, []).get(k)).push(c); }
  return [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, cs]) => {
    cs.sort((a, b) => a.x - b.x);
    let out = '', prev = null;
    for (const c of cs) {
      if (prev) {
        const gap = c.x - prev.x;
        if (gap > prev.size * 2.2) out += '\t';
      }
      out += c.s; prev = c;
    }
    return out.replace(/ *\t */g, '\t').trim();
  });
}
function unescape(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[e] ?? String.fromCharCode(parseInt(e, 8))));
}

// ---- Transactions ----
const money = s => +s.replace(/[R,\s*]/g, '');

export function parseStatement(lines) {
  const out = { opening: null, closing: null, from: null, to: null, tx: [], bank: /nedbank/i.test(lines.join(' ')) ? 'Nedbank' : '' };
  const period = lines.join('\n').match(/(\d\d\/\d\d\/\d{4})[^\d\n\t]{1,5}(\d\d\/\d\d\/\d{4})/);
  if (period) { out.from = iso(period[1]); out.to = iso(period[2]); }
  let bal = null, seq = 0;
  for (const line of lines) {
    const cells = line.split('\t').map(s => s.trim()).filter(Boolean)
      .reduce((a, c) => { if (c === '*' && a.length) a[a.length - 1] += ' *'; else a.push(c); return a; }, []);
    const di = cells.findIndex(c => /^\d\d\/\d\d\/\d{4}$/.test(c));
    if (di < 0) {
      const cl = line.match(/^Closing\s*balance\tR?([\d,]+\.\d\d)$/i);
      if (cl) out.closing = money(cl[1]);
      continue;
    }
    const rest = cells.slice(di + 1);
    if (/^Opening\s*balance$/i.test(rest[0]) && rest.length >= 2) { bal = out.opening = money(rest[rest.length - 1]); continue; }
    const nums = []; while (rest.length > 1 && /^[\d,]+\.\d\d( ?\*)?$/.test(rest[rest.length - 1])) nums.unshift(rest.pop());
    if (nums.length < 2 || bal === null) continue;
    const newBal = money(nums[nums.length - 1]);
    const amount = Math.round((newBal - bal) * 100) / 100;
    const shown = money(nums[nums.length - 2]);
    out.tx.push({
      date: iso(cells[di]), description: rest.join(' ').replace(/\s+/g, ' '), amount,
      balance: newBal, fee: /\*$/.test(nums[nums.length - 2]), seq: seq++,
      check: Math.abs(Math.abs(amount) - shown) < 0.005,
    });
    bal = newBal;
  }
  if (out.closing === null && out.tx.length) out.closing = out.tx[out.tx.length - 1].balance;
  return out;
}
const iso = d => { const [dd, mm, yy] = d.split('/'); return `${yy}-${mm}-${dd}`; };
