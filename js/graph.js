// Graph view: force layout on a canvas, nodes glow in their folder colour,
// links curve and carry travelling pulses, hover lights a neighbourhood.

export const PALETTE = ['#F0A35E', '#5FC7B8', '#A98BF0', '#E3B451', '#5FAEE3', '#EC7A9B', '#9CC76A', '#EC6E68', '#8C9BF0', '#8C8A84'];

export function createGraph(canvas, { onOpen, onSelect, onTimeline }) {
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
  let selected = null, tl = null;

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
    selected = selected ? byId.get(selected.id) || null : null;
    if (tl) play();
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
  // Time-lapse: notes appear in the order they were written.
  const visible = n => !tl || n.rank < tl.shown;
  function play() {
    const order = [...nodes].sort((a, b) => (a.when || 0) - (b.when || 0));
    order.forEach((n, i) => { n.rank = i; n.seen = false; });
    tl = { start: performance.now() + 400, dur: Math.min(14000, Math.max(5000, nodes.length * 140)), order, shown: 0 };
    alpha = Math.max(alpha, 0.3); fit(); start();
  }
  function stepTimeline(now) {
    const p = Math.min(1, Math.max(0, (now - tl.start) / tl.dur));
    const shown = Math.ceil(p * tl.order.length);
    if (shown !== tl.shown) {
      for (let i = tl.shown; i < shown; i++) { const n = tl.order[i]; n.born = now; n.flash = now; }
      tl.shown = shown;
      const last = tl.order[shown - 1];
      onTimeline?.({ when: last?.when, span: (tl.order.at(-1)?.when || 0) - (tl.order[0]?.when || 0), count: shown, total: tl.order.length, links: links.filter(l => visible(l.s) && visible(l.t) && !l.tag).length, done: false });
    }
    if (p >= 1 && now - tl.start > tl.dur + 1200) { tl = null; onTimeline?.({ done: true }); }
  }

  function focusSet() {
    const f = hover || drag?.node || selected;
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

  // Background: a deep gradient, colour clouds behind each folder, and twinkling stars in two depths.
  const stars = Array.from({ length: 220 }, () => ({
    x: Math.random(), y: Math.random(), z: Math.random() < 0.7 ? 0.15 : 0.4,
    s: 0.4 + Math.random() * 1.1, ph: Math.random() * 7, sp: 0.4 + Math.random() * 1.4,
  }));
  const clouds = new Map();
  function cloud(color) {
    if (clouds.has(color)) return clouds.get(color);
    const s = document.createElement('canvas'); s.width = s.height = 256;
    const g = s.getContext('2d');
    const grd = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grd.addColorStop(0, color + '30'); grd.addColorStop(0.5, color + '10'); grd.addColorStop(1, color + '00');
    g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
    clouds.set(color, s); return s;
  }

  function backdrop(now, dark) {
    const core = css('--graph-core') || '#171B2C', edge = css('--graph-bg') || '#07080B';
    const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, core); g.addColorStop(1, edge);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    // folder clouds, slowly breathing
    const groups = new Map();
    for (const n of nodes) {
      if (n.isTag) continue;
      const k = groups.get(n.group) || { x: 0, y: 0, c: 0, color: n.color, n: [] };
      k.x += n.x; k.y += n.y; k.c++; k.n.push(n); groups.set(n.group, k);
    }
    ctx.globalCompositeOperation = dark ? 'screen' : 'source-over';
    let i = 0;
    for (const k of groups.values()) {
      const cx = k.x / k.c, cy = k.y / k.c;
      let spread = 0; for (const n of k.n) spread = Math.max(spread, Math.hypot(n.x - cx, n.y - cy));
      const p = toScreen(cx, cy);
      const breathe = reduced ? 1 : 1 + 0.08 * Math.sin(now / 2600 + i * 1.7);
      const r = (spread + 110) * cam.k * 1.5 * breathe;
      ctx.globalAlpha = dark ? 0.7 : 0.45;
      ctx.drawImage(cloud(k.color), p.x - r, p.y - r, r * 2, r * 2);
      i++;
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';

    // stars (parallax with the camera, gentle twinkle)
    ctx.fillStyle = dark ? '#ffffff' : '#6b5a3c';
    for (const s of stars) {
      const x = ((s.x * W - cam.x * cam.k * s.z) % W + W) % W;
      const y = ((s.y * H - cam.y * cam.k * s.z) % H + H) % H;
      const tw = reduced ? 0.6 : 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now / 1000 * s.sp + s.ph));
      ctx.globalAlpha = tw * (dark ? (s.z > 0.3 ? 0.55 : 0.3) : 0.18);
      ctx.beginPath(); ctx.arc(x, y, s.s * (s.z > 0.3 ? 1.2 : 0.8), 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // soft vignette keeps the edges calm
    const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, dark ? 'rgba(0,0,0,0.45)' : 'rgba(120,90,40,0.10)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }

  function draw(now) {
    const dark = document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
    const bg = css('--graph-core') || '#171B2C', fg = css('--text') || '#eee';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Each node drifts a little around its resting place, so the graph never sits frozen.
    for (const n of nodes) {
      if (n.ph === undefined) n.ph = Math.random() * 7;
      const d = reduced || n === drag?.node ? 0 : 2.2;
      n.px = n.x + Math.sin(now / 2300 + n.ph) * d;
      n.py = n.y + Math.cos(now / 2900 + n.ph * 1.3) * d;
    }

    backdrop(now, dark);

    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.scale(cam.k, cam.k); ctx.translate(-cam.x, -cam.y);

    const focus = focusSet();
    const dimmed = n => (focus && !focus.has(n)) || (query && !matches(n));
    const C = l => { const mx = (l.s.px + l.t.px) / 2, my = (l.s.py + l.t.py) / 2, dx = l.t.px - l.s.px, dy = l.t.py - l.s.py; return { cx: mx - dy * 0.12, cy: my + dx * 0.12 }; };

    // links
    ctx.lineCap = 'round';
    for (const l of links) {
      if (!visible(l.s) || !visible(l.t)) continue;
      const lit = focus && focus.has(l.s) && focus.has(l.t) && (l.s === (hover || drag?.node) || l.t === (hover || drag?.node));
      const dim = (focus && !lit) || (query && !(matches(l.s) || matches(l.t)));
      const { cx, cy } = C(l);
      const g = ctx.createLinearGradient(l.s.px, l.s.py, l.t.px, l.t.py);
      const a = dim ? '12' : lit ? 'ee' : dark ? '48' : '88';
      g.addColorStop(0, l.s.color + a); g.addColorStop(1, l.t.color + a);
      ctx.strokeStyle = g;
      ctx.lineWidth = (lit ? 2.2 : dark ? 1 : 1.3) / Math.sqrt(cam.k);
      ctx.beginPath(); ctx.moveTo(l.s.px, l.s.py); ctx.quadraticCurveTo(cx, cy, l.t.px, l.t.py); ctx.stroke();
    }

    // pulses: little comets that travel along links and make the node they reach flash
    if (!reduced && links.length) {
      const pool = (focus ? links.filter(l => focus.has(l.s) && focus.has(l.t)) : links).filter(l => visible(l.s) && visible(l.t));
      const want = Math.min(focus ? pool.length * 3 : 14 + links.length * 0.45, 110);
      for (let k = 0; k < 2; k++) if (pulses.length < want && Math.random() < 0.7 && pool.length) {
        const l = pool[(Math.random() * pool.length) | 0];
        pulses.push({ l, t: 0, dir: Math.random() < 0.5, speed: 0.004 + Math.random() * 0.009 });
      }
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over';
      pulses = pulses.filter(p => {
        p.t += p.speed;
        if (p.t >= 1) { (p.dir ? p.l.t : p.l.s).flash = now; return false; }
        return true;
      });
      for (const p of pulses) {
        const { l } = p; const { cx, cy } = C(l);
        if (query && !(matches(l.s) || matches(l.t))) continue;
        const col = (p.dir ? l.t : l.s).color;
        const base = Math.sin(p.t * Math.PI) * (focus && !(focus.has(l.s) && focus.has(l.t)) ? 0.08 : 0.95);
        for (let j = 0; j < 5; j++) {
          const tt = p.t - j * p.speed * 2.2; if (tt < 0) break;
          const t = p.dir ? tt : 1 - tt;
          const x = bez(l.s.px, cx, l.t.px, t), y = bez(l.s.py, cy, l.t.py, t);
          ctx.globalAlpha = base * (1 - j / 5) * (j ? 0.6 : 1);
          const s = (j ? 4 : 7) / Math.sqrt(cam.k) * (1 - j * 0.12);
          ctx.drawImage(sprite(col), x - s, y - s, s * 2, s * 2);
          if (!j) { ctx.fillStyle = dark ? '#fff' : col; ctx.beginPath(); ctx.arc(x, y, (dark ? 1 : 1.6) / Math.sqrt(cam.k), 0, 7); ctx.fill(); }
        }
      }
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    }

    // nodes
    for (const n of nodes) {
      if (!visible(n)) continue;
      const grow = Math.min(1, Math.max(0, (now - n.born) / 500));
      if (grow <= 0) continue;
      const e = 1 - Math.pow(1 - grow, 3);
      const dim = dimmed(n);
      const flash = n.flash ? Math.max(0, 1 - (now - n.flash) / 700) : 0;
      const r = n.r * e * (n === hover ? 1.35 : 1) * (1 + flash * 0.25);
      ctx.globalAlpha = dim ? 0.15 : 1;
      if (!n.isTag) {
        const breathe = reduced ? 1 : 1 + 0.14 * Math.sin(now / 1100 + n.ph);
        const gr = r * (dark ? 4.6 : 4) * breathe * (1 + flash * 0.6);
        ctx.drawImage(sprite(n.color), n.px - gr, n.py - gr, gr * 2, gr * 2);
      }
      ctx.fillStyle = n.isTag ? bg : n.color;
      ctx.strokeStyle = n.color; ctx.lineWidth = n.isTag ? 1.4 : 0;
      ctx.beginPath(); ctx.arc(n.px, n.py, r, 0, Math.PI * 2); ctx.fill();
      if (n.isTag) ctx.stroke();
      if (n.missing) { ctx.fillStyle = bg; ctx.beginPath(); ctx.arc(n.px, n.py, r * 0.55, 0, 7); ctx.fill(); }
      if (!n.isTag && !n.missing && dark) { // bright core
        ctx.fillStyle = '#ffffff'; ctx.globalAlpha = (dim ? 0.1 : 0.55) + flash * 0.4;
        ctx.beginPath(); ctx.arc(n.px, n.py, r * 0.42, 0, 7); ctx.fill();
        ctx.globalAlpha = dim ? 0.15 : 1;
      }
      if (n === current || n === hover || n === selected) {
        const ph = (now / 1400) % 1;
        ctx.strokeStyle = n.color; ctx.lineWidth = 1.5 / cam.k;
        ctx.globalAlpha = (1 - ph) * (dim ? 0.2 : 0.9);
        ctx.beginPath(); ctx.arc(n.px, n.py, r + 3 + ph * 18, 0, 7); ctx.stroke();
        if (n === current) { ctx.globalAlpha = dim ? 0.15 : 1; ctx.beginPath(); ctx.arc(n.px, n.py, r + 3, 0, 7); ctx.stroke(); }
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // labels in screen space so they stay crisp
    ctx.font = '500 12px "Vault Sans", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.shadowColor = dark ? 'rgba(0,0,0,0.9)' : 'rgba(251,248,241,0.95)'; ctx.shadowBlur = 6;
    for (const n of nodes) {
      if (!visible(n)) continue;
      const important = n === selected || n.isTag || n === hover || n === current || (focus && focus.has(n)) || (query && matches(n));
      let a = important ? 1 : Math.min(1, Math.max(0, (cam.k * (0.6 + n.r / 12) - 0.5) * 2.5));
      if (focus && !focus.has(n)) a *= 0.15;
      if (query && !matches(n)) a *= 0.2;
      if (a < 0.03) continue;
      const p = toScreen(n.px, n.py);
      if (p.x < -100 || p.x > W + 100 || p.y < -40 || p.y > H + 40) continue;
      const label = n.isTag ? '#' + n.title : n.title;
      ctx.globalAlpha = a * (important ? 1 : 0.85);
      ctx.fillStyle = fg; ctx.fillText(label, p.x, p.y + n.r * cam.k + 6);
    }
    ctx.shadowBlur = 0; ctx.shadowColor = 'transparent';
    ctx.globalAlpha = 1;
  }

  function frame(now) {
    if (alpha > 0.021 || drag) tick();
    if (tl) stepTimeline(now);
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
    if (drag?.node && !moved) (onSelect ? onSelect(drag.node) : onOpen(drag.node));
    else if (drag?.pan && !moved && e.type === 'pointerup') onSelect?.(null);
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
  canvas.addEventListener('dblclick', e => { const p = local(e), n = nodeAt(p.x, p.y); if (n) onOpen(n); else fit(); });

  const ro = new ResizeObserver(resize); ro.observe(canvas); resize();

  return {
    setData, fit, start, stop,
    setQuery(q) { query = q.trim().toLowerCase(); },
    select(id) { selected = id ? byId.get(id) || null : null; },
    node(id) { const n = byId.get(id); return n && { id: n.id, title: n.title, color: n.color, group: n.group, missing: n.missing, isTag: n.isTag }; },
    neighbours(id) { const n = byId.get(id); return n ? [...(adj.get(n) || [])].map(m => m.id) : []; },
    play, stopPlay() { if (tl) { tl = null; onTimeline?.({ done: true }); } },
    get playing() { return !!tl; },
    focusOn(id) {
      const n = byId.get(id); if (n) camTarget = { x: n.x, y: n.y, k: Math.max(cam.k, 1.4) };
    },
    destroy() { stop(); ro.disconnect(); },
  };
}
