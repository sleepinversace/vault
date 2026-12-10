// Graph view: force layout on a canvas, nodes glow in their folder colour,
// links curve and carry travelling pulses, hover lights a neighbourhood.

export const PALETTE = ['#D97757', '#6A9BCC', '#9AAE6F', '#C79BD8', '#D4A27F', '#5FB3A6', '#E0B85C', '#E07A9B', '#8F8DE0', '#A3A3A3'];

export function createGraph(canvas, { onOpen }) {
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, H = 0, dpr = 1;
  let nodes = [], links = [], byId = new Map(), adj = new Map();
  let cam = { x: 0, y: 0, k: 1 }, camTarget = null;
  let alpha = 1, hover = null, drag = null, current = null, query = '';
  let pulses = [], raf = 0, t0 = performance.now(), fitted = false;
  const sprites = new Map();
  const pointers = new Map();
  let pinch = null, moved = false, downAt = null;

  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

  function sprite(color) {
    if (sprites.has(color)) return sprites.get(color);
    const s = document.createElement('canvas'); s.width = s.height = 128;
    const g = s.getContext('2d');
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, color + 'dd'); grd.addColorStop(0.22, color + '66'); grd.addColorStop(1, color + '00');
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    sprites.set(color, s); return s;
  }

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const r = canvas.getBoundingClientRect();
    W = r.width; H = r.height;
    canvas.width = W * dpr; canvas.height = H * dpr;
  }

  function setData(newNodes, newLinks, currentId) {
    const old = byId;
    byId = new Map();
    nodes = newNodes.map((n, i) => {
      const o = old.get(n.id);
      const a = i * 2.39996, r = 8 * Math.sqrt(i);
      const node = { ...n, x: o?.x ?? Math.cos(a) * r, y: o?.y ?? Math.sin(a) * r, vx: 0, vy: 0, deg: 0, born: o?.born ?? performance.now() + i * 6 };
      byId.set(n.id, node); return node;
    });
    links = newLinks.filter(l => byId.has(l.s) && byId.has(l.t) && l.s !== l.t)
      .map(l => ({ s: byId.get(l.s), t: byId.get(l.t), tag: l.tag }));
    adj = new Map(nodes.map(n => [n, new Set()]));
    for (const l of links) { l.s.deg++; l.t.deg++; adj.get(l.s).add(l.t); adj.get(l.t).add(l.s); }
    for (const n of nodes) n.r = n.isTag ? 3 : 3.5 + Math.sqrt(n.deg) * 2.1;
    // Folder anchors on a ring, so each folder forms its own soft cluster.
    const groups = [...new Set(nodes.map(n => n.group))];
    const R = 60 + Math.sqrt(nodes.length) * 14;
    groups.forEach((g, i) => {
      const a = (i / groups.length) * Math.PI * 2;
      for (const n of nodes) if (n.group === g) { n.ax = Math.cos(a) * R * (groups.length > 1 ? 1 : 0); n.ay = Math.sin(a) * R * (groups.length > 1 ? 1 : 0); }
    });
    current = currentId ? byId.get(currentId) : null;
    pulses = [];
    alpha = old.size ? Math.max(alpha, 0.5) : 1;
    if (!old.size || Math.abs(old.size - nodes.length) > 2) { fitted = false; t0 = performance.now(); }
    start();
  }

  function tick() {
    const n = nodes.length;
    // repulsion
    for (let i = 0; i < n; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 > 160000) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const f = (900 * alpha) / d2;
        a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
      }
    }
    // springs
    for (const l of links) {
      const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y, d = Math.hypot(dx, dy) || 1;
      const rest = l.tag ? 40 : 70;
      const f = ((d - rest) / d) * 0.04 * alpha;
      l.s.vx += dx * f; l.s.vy += dy * f; l.t.vx -= dx * f; l.t.vy -= dy * f;
    }
    // folder anchors + centre
    for (const a of nodes) {
      a.vx += ((a.ax || 0) - a.x) * 0.004 * alpha + -a.x * 0.002 * alpha;
      a.vy += ((a.ay || 0) - a.y) * 0.004 * alpha + -a.y * 0.002 * alpha;
      if (a === drag?.node) { a.vx = a.vy = 0; continue; }
      a.vx *= 0.82; a.vy *= 0.82;
      a.x += a.vx; a.y += a.vy;
    }
    alpha = Math.max(alpha * 0.992, 0.02);
  }

  function fit(animate = true) {
    if (!nodes.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) { x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x); y1 = Math.max(y1, n.y); }
    const k = Math.min(2, Math.min(W / (x1 - x0 + 160), H / (y1 - y0 + 160)));
    const target = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, k };
    if (animate) camTarget = target; else cam = target;
  }

  const toWorld = (sx, sy) => ({ x: (sx - W / 2) / cam.k + cam.x, y: (sy - H / 2) / cam.k + cam.y });
  const toScreen = (x, y) => ({ x: (x - cam.x) * cam.k + W / 2, y: (y - cam.y) * cam.k + H / 2 });

  function nodeAt(sx, sy) {
    const p = toWorld(sx, sy);
    let best = null, bd = Infinity;
    for (const n of nodes) {
      if (!visible(n)) continue;
      const d = Math.hypot(n.x - p.x, n.y - p.y);
      const hit = n.r + 6 / cam.k;
      if (d < hit && d < bd) { best = n; bd = d; }
    }
    return best;
  }

  const matches = n => !query || n.title.toLowerCase().includes(query);
  const visible = () => true;

  function focusSet() {
    const f = hover || drag?.node;
    if (!f) return null;
    const s = new Set([f]); for (const m of adj.get(f) || []) s.add(m);
    return s;
  }

  function curve(l) {
    const mx = (l.s.x + l.t.x) / 2, my = (l.s.y + l.t.y) / 2;
    const dx = l.t.x - l.s.x, dy = l.t.y - l.s.y;
    return { cx: mx - dy * 0.12, cy: my + dx * 0.12 };
  }
  const bez = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;

  function draw(now) {
    const dark = document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const bg = css('--graph-bg') || '#1a1917', fg = css('--text') || '#eee';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    // parallax dot field
    ctx.fillStyle = dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.06)';
    const gs = 28, ox = ((-cam.x * cam.k * 0.5) % gs + gs) % gs, oy = ((-cam.y * cam.k * 0.5) % gs + gs) % gs;
    for (let x = ox; x < W; x += gs) for (let y = oy; y < H; y += gs) ctx.fillRect(x, y, 1.2, 1.2);

    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.scale(cam.k, cam.k); ctx.translate(-cam.x, -cam.y);

    const focus = focusSet();
    const dimmed = n => (focus && !focus.has(n)) || (query && !matches(n));

    // links
    ctx.lineCap = 'round';
    for (const l of links) {
      const lit = focus && focus.has(l.s) && focus.has(l.t) && (l.s === (hover || drag?.node) || l.t === (hover || drag?.node));
      const dim = (focus && !lit) || (query && !(matches(l.s) || matches(l.t)));
      const { cx, cy } = curve(l);
      const g = ctx.createLinearGradient(l.s.x, l.s.y, l.t.x, l.t.y);
      const a = dim ? '14' : lit ? 'ee' : dark ? '55' : '99';
      g.addColorStop(0, l.s.color + a); g.addColorStop(1, l.t.color + a);
      ctx.strokeStyle = g;
      ctx.lineWidth = (lit ? 2 : dark ? 1 : 1.3) / Math.sqrt(cam.k);
      ctx.beginPath(); ctx.moveTo(l.s.x, l.s.y); ctx.quadraticCurveTo(cx, cy, l.t.x, l.t.y); ctx.stroke();
    }

    // pulses
    if (!reduced && links.length) {
      const pool = focus ? links.filter(l => focus.has(l.s) && focus.has(l.t)) : links;
      const want = Math.min(focus ? pool.length * 2 : 40 + links.length * 0.15, 160);
      if (pulses.length < want && Math.random() < 0.6 && pool.length) {
        const l = pool[(Math.random() * pool.length) | 0];
        pulses.push({ l, t: 0, dir: Math.random() < 0.5, speed: 0.006 + Math.random() * 0.01 });
      }
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
      pulses = pulses.filter(p => (p.t += p.speed) < 1);
      for (const p of pulses) {
        const { l } = p; const { cx, cy } = curve(l);
        const t = p.dir ? p.t : 1 - p.t;
        const x = bez(l.s.x, cx, l.t.x, t), y = bez(l.s.y, cy, l.t.y, t);
        const col = (p.dir ? l.t : l.s).color;
        const fade = Math.sin(p.t * Math.PI);
        if (query && !(matches(l.s) || matches(l.t))) continue;
        ctx.globalAlpha = fade * (focus && !(focus.has(l.s) && focus.has(l.t)) ? 0.1 : 0.9);
        const s = 9 / Math.sqrt(cam.k);
        ctx.drawImage(sprite(col), x - s, y - s, s * 2, s * 2);
        ctx.fillStyle = dark ? '#fff' : col; ctx.beginPath(); ctx.arc(x, y, dark ? 0.9 : 1.6 / Math.sqrt(cam.k), 0, 7); ctx.fill();
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }

    // nodes
    for (const n of nodes) {
      const grow = Math.min(1, Math.max(0, (now - n.born) / 500));
      if (grow <= 0) continue;
      const e = 1 - Math.pow(1 - grow, 3);
      const dim = dimmed(n);
      const r = n.r * e * (n === hover ? 1.35 : 1);
      ctx.globalAlpha = dim ? 0.15 : 1;
      if (!n.isTag) {
        const gr = r * (dark ? 4.4 : 4);
        ctx.drawImage(sprite(n.color), n.x - gr, n.y - gr, gr * 2, gr * 2);
      }
      ctx.fillStyle = n.isTag ? bg : n.color;
      ctx.strokeStyle = n.color; ctx.lineWidth = n.isTag ? 1.4 : 0;
      ctx.beginPath(); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); ctx.fill();
      if (n.isTag) ctx.stroke();
      if (n.missing) { ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(n.x, n.y, r * 0.55, 0, 7); ctx.fill(); }
      if (n === current) {
        const ph = (now / 1400) % 1;
        ctx.strokeStyle = n.color; ctx.lineWidth = 1.5 / cam.k;
        ctx.globalAlpha = (1 - ph) * (dim ? 0.2 : 0.9);
        ctx.beginPath(); ctx.arc(n.x, n.y, r + 3 + ph * 16, 0, 7); ctx.stroke();
        ctx.globalAlpha = dim ? 0.15 : 1;
        ctx.beginPath(); ctx.arc(n.x, n.y, r + 3, 0, 7); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // labels in screen space so they stay crisp
    ctx.font = '500 12px "Vault Sans", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const n of nodes) {
      const important = n.isTag || n === hover || n === current || (focus && focus.has(n)) || (query && matches(n));
      let a = important ? 1 : Math.min(1, Math.max(0, (cam.k * (0.6 + n.r / 12) - 0.5) * 2.5));
      if (focus && !focus.has(n)) a *= 0.15;
      if (query && !matches(n)) a *= 0.2;
      if (a < 0.03) continue;
      const p = toScreen(n.x, n.y);
      if (p.x < -100 || p.x > W + 100 || p.y < -40 || p.y > H + 40) continue;
      const label = n.isTag ? '#' + n.title : n.title;
      ctx.globalAlpha = a;
      ctx.fillStyle = bg; // halo
      ctx.lineWidth = 3; ctx.strokeStyle = bg; ctx.strokeText(label, p.x, p.y + n.r * cam.k + 5);
      ctx.fillStyle = fg; ctx.fillText(label, p.x, p.y + n.r * cam.k + 5);
    }
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (alpha > 0.021 || drag) tick();
    if (!fitted && (alpha < 0.35 || now - t0 > 1500)) { fitted = true; fit(); }
    if (camTarget) {
      cam.x += (camTarget.x - cam.x) * 0.12; cam.y += (camTarget.y - cam.y) * 0.12; cam.k += (camTarget.k - cam.k) * 0.12;
      if (Math.abs(camTarget.k - cam.k) < 0.001 && Math.abs(camTarget.x - cam.x) < 0.1) camTarget = null;
    }
    draw(now);
    raf = requestAnimationFrame(frame);
  }
  function start() { if (!raf) { t0 = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  // ---- input ----
  const local = e => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    const p = local(e); pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: cam.k }; drag = null; return;
    }
    moved = false; downAt = p; camTarget = null;
    const n = nodeAt(p.x, p.y);
    drag = n ? { node: n } : { pan: true, x: p.x, y: p.y, cx: cam.x, cy: cam.y };
    if (n) alpha = Math.max(alpha, 0.3);
  });
  canvas.addEventListener('pointermove', e => {
    const p = local(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      cam.k = Math.min(6, Math.max(0.15, pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)); return;
    }
    if (downAt && Math.hypot(p.x - downAt.x, p.y - downAt.y) > 4) moved = true;
    if (drag?.node && moved) { const w = toWorld(p.x, p.y); drag.node.x = w.x; drag.node.y = w.y; alpha = Math.max(alpha, 0.3); }
    else if (drag?.pan) { cam.x = drag.cx - (p.x - drag.x) / cam.k; cam.y = drag.cy - (p.y - drag.y) / cam.k; }
    else { hover = nodeAt(p.x, p.y); canvas.style.cursor = hover ? 'pointer' : 'grab'; }
  });
  const up = e => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (drag?.node && !moved) onOpen(drag.node);
    drag = null; downAt = null;
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { if (!drag) hover = null; });
  canvas.addEventListener('wheel', e => {
    e.preventDefault(); camTarget = null;
    const p = local(e), before = toWorld(p.x, p.y);
    cam.k = Math.min(6, Math.max(0.15, cam.k * Math.exp(-e.deltaY * 0.0015)));
    const after = toWorld(p.x, p.y);
    cam.x += before.x - after.x; cam.y += before.y - after.y;
  }, { passive: false });
  canvas.addEventListener('dblclick', () => fit());

  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

  return {
    setData, fit, start, stop,
    setQuery(q) { query = q.trim().toLowerCase(); },
    focusOn(id) {
      const n = byId.get(id); if (n) camTarget = { x: n.x, y: n.y, k: Math.max(cam.k, 1.4) };
    },
    destroy() { stop(); ro.disconnect(); },
  };
}
