// Money: a personal finance dashboard worked out from your bank transactions.
// Everything on screen is calculated here from the raw rows, so adding a new
// statement updates every number, chart and insight by itself.
import { pdfLines, parseStatement } from './statement.js';

// ---------- categories ----------
// First match wins. kind: income (money you earned), spend, or transfer
// (moving your own money between accounts — not counted as earning or spending).
export const CATEGORIES = [
  ['Salary', 'income', [/SALARY/, /\bWAGES?\b/, /\bPAYROLL\b/]],
  ['Transfers', 'transfer', [/TRANSFER/, /DISCBANK/]],
  ['Bank fees', 'spend', [/MAINTENANCE FEE/, /CROSS BORDER/, /ALERT SMS/, /INS FUNDS/, /MDS M\/C/, /SERVICE FEE/, /ADMIN FEE/]],
  ['Loans & credit', 'spend', [/NEDBPL/, /NEDCARD/, /MOBICRED/, /PAYFLEX/, /PAYJUSTNOW/]],
  ['Insurance', 'spend', [/BRYTE/, /OUTSURANCE/, /MIWAY/, /SANLAM/, /OLD MUTUAL/, /DISCOVERY/]],
  ['Fuel', 'spend', [/^BP /, /ENGEN/, /^SHELL/, /^TOTAL /, /SASOL/, /CALTEX/, /ASTRON/]],
  ['Car & tolls', 'spend', [/CARTRACK/, /CAR WAS/, /LICENCE/, /TOLL/, /PARKING/, / TAP\d/, / TAP\b/]],
  ['Phone & internet', 'spend', [/MTN/, /VUMA/, /VODACOM/, /TELKOM/, /CELL C/, /AFRIHOST/]],
  ['Subscriptions', 'spend', [/APPLE\.COM/, /ANTHROPIC/, /GOOGLE WORKSPA/, /NETFLIX/, /SPOTIFY/, /EXITLAG/, /SHOWMAX/, /YOUTUBE/, /DISNEY/]],
  ['Games', 'spend', [/STEAM/, /PLAYSTATION/, /XBOX/, /EPIC GAMES/]],
  ['Groceries', 'spend', [/PNP/, /CHECKERS/, /\bSPAR\b/, /WOOLWORTHS/, /SHOPRITE/, /MEATS/, /BUTCHER/]],
  ['Eating out', 'spend', [/KFC/, /\bMCD\b/, /\bMRD\b/, /UBER EATS/, /WAFFLE/, /MILKY LANE/, /ICE CRE/, /\bPUB\b/, /GLORIA JEANS/, /STARBUCKS/, /PANAROTTI/, /SIMPLY ASIA/, /CAFE/, /NANDO/, /STEERS/, /WIMPY/, /\bSPUR\b/, /DEBONAIRS/, /ROMANS/]],
  ['Online shopping', 'spend', [/TAKEALOT/, /TEMU/, /SHEIN/, /ALIEXPRESS/, /AMAZON/]],
  ['Shopping', 'spend', [/BUILD A BEAR/, /LOVISA/, /BODYSHOP/, /CERAMIC/, /CRAFT/, /PARTY/, /HOBBY/]],
  ['Health & care', 'spend', [/SPECSAVERS/, /HAIR/, /CLICKS/, /DIS-?CHEM/, /PHARM/, /DOCTOR/, /DENTIST/]],
  ['Fun & outings', 'spend', [/ZOOLOGIC/, /MUSEUM/, /TICKETPRO/, /CINEMA/, /NU METRO/, /STER-?KINEKOR/]],
  ['Travel', 'spend', [/HOTEL/, /^BKG\*/, /AIRBNB/, /FLYSAFAIR/, /AIRLINK/, /BOOKING\.COM/]],
  ['Tobacco', 'spend', [/TOBACCO/, /SMOKERS/]],
  ['Other income', 'income', [/REBATE/, /REFUND/, /INTEREST/]],
  ['Other', 'spend', []],
];
const KIND = Object.fromEntries(CATEGORIES.map(([n, k]) => [n, k]));

export function merchant(desc) {
  const d = desc.trim();
  const card = d.match(/^\d+K (CC|AM)\s*-\s*\d*?(\d{4})$/i);
  if (card) return (card[1].toUpperCase() === 'AM' ? 'Amex' : 'Credit card') + ' ••' + card[2];
  const known = {'MTN MONTHLY': 'MTN data', 'MTN 1 GB': 'MTN data', NEDBPL: 'Nedbank personal loan', NEDCARD: 'Nedbank credit card', MOBICRED: 'Mobicred', 'CROSS BORDER': 'Cross-border fee', 'PF VUMA': 'Vuma fibre', 'MTN SP': 'MTN contract', 'APPLE.COM': 'Apple', DISCBANK: 'Discovery Bank', BRYTE: 'Bryte insurance', CARTRACK: 'Cartrack', 'MAINTENANCE FEE': 'Account fee' };
  const U = d.toUpperCase().replace(/^(YOCO|S2S)\s*\*\s*/, '');
  for (const [k, v] of Object.entries(known)) if (U.startsWith(k)) return v;
  const cut = /^.{14}\d{4,6}X{3,}/i.test(d); // the bank cuts card-payment names at 14 characters
  let s = d.replace(/\d{4,6}X{3,}\d{3,4}.*$/i, '')
    .replace(/^(S2S|YOCO|PAYFAST|DL|IK|WL|HPY|SMC|BKG|SQ)\s*\*\s*/i, '')
    .replace(/\*.*$/, '')
    .replace(/\s+[-–]?\s*[+\d.*\-]{5,}.*$/, '').replace(/\(\d*$/, '').replace(/\d+$/, '').replace(/[\s-]+$/, '')
    .replace(/\s{2,}/g, ' ').trim() || d;
  const words = s.split(' ');
  if (cut && words.length > 1 && words[words.length - 1].length <= 2 && !KEEP_AS[words[words.length - 1].toUpperCase()]) words.pop();
  return words.map(w => KEEP_AS[w.toUpperCase()] || (/^[a-z]/.test(w) && /[A-Z]/.test(w) ? w : w[0].toUpperCase() + w.slice(1).toLowerCase()))
    .join(' ').replace(/ (And|Of|At|The) /g, m => m.toLowerCase());
}
const KEEP_AS = { PNP: 'PnP', MRD: 'Mr D', MCD: "McDonald's", SA: 'SA', FX: 'FX', BP: 'BP', KFC: 'KFC', MTN: 'MTN', GB: 'GB', UC: 'UC', MOT: 'Motors', SMS: 'SMS' };
const mkey = desc => merchant(desc).toLowerCase();

export function categorise(tx, rules = {}) {
  if (tx.category) return tx.category;
  const r = rules[mkey(tx.description)];
  if (r && KIND[r]) return r;
  const D = tx.description.toUpperCase();
  for (const [name, kind, words] of CATEGORIES) {
    if (!words.length) continue;
    if (kind === 'income' && tx.amount < 0) continue;
    if (words.some(w => w.test(D))) return name;
  }
  return tx.amount > 0 ? 'Other income' : 'Other';
}

// ---------- maths ----------
const DAY = 86400000;
const d0 = s => new Date(s + 'T00:00:00');
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function enrich(rows, rules) {
  return rows.map(r => {
    const t = { ...r, amount: +r.amount, balance: r.balance == null ? null : +r.balance };
    t.cat = categorise(t, rules); t.kind = KIND[t.cat] || 'spend'; t.who = merchant(t.description);
    return t;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
}

// Pay cycles start on each salary day; months are calendar months.
export function periods(tx, mode) {
  if (!tx.length) return [];
  const first = tx[0].date, last = tx[tx.length - 1].date;
  let starts = [];
  if (mode === 'cycle') {
    for (const t of tx) if (t.cat === 'Salary' && t.amount > 0) {
      const prev = starts[starts.length - 1];
      if (!prev || (d0(t.date) - d0(prev)) / DAY > 10) starts.push(t.date);
    }
    if (!starts.length) mode = 'month';
    else if (starts[0] > first) starts.unshift(first);
  }
  if (mode === 'month') {
    const d = d0(first.slice(0, 8) + '01');
    while (iso(d) <= last) { starts.push(iso(d)); d.setMonth(d.getMonth() + 1); }
  }
  return starts.map((s, i) => {
    const endEx = starts[i + 1] || iso(new Date(d0(last).getTime() + DAY));
    const realEnd = iso(new Date(d0(endEx).getTime() - DAY));
    const items = tx.filter(t => t.date >= s && t.date < endEx);
    const fmt = x => d0(x).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });
    const label = mode === 'month'
      ? d0(s).toLocaleDateString('en-ZA', { month: 'short', year: '2-digit' }).replace(/\s(\d\d)$/, " '$1")
      : (i === 0 && starts[0] === first && !tx.some(t => t.date === first && t.cat === 'Salary') ? 'Before ' + fmt(starts[1] || last) : fmt(s));
    const span = `${fmt(items[0]?.date || s)} – ${fmt(items[items.length - 1]?.date || realEnd)}`;
    return { start: s, end: realEnd, endEx, label, span, tx: items, open: !starts[i + 1] };
  }).filter(p => p.tx.length);
}

export function summarise(tx) {
  let income = 0, spend = 0, tin = 0, tout = 0;
  const byCat = new Map(), byWho = new Map();
  for (const t of tx) {
    if (t.kind === 'transfer') { if (t.amount > 0) tin += t.amount; else tout -= t.amount; continue; }
    if (t.kind === 'income') { income += t.amount; continue; }
    const v = -t.amount; spend += v;
    byCat.set(t.cat, (byCat.get(t.cat) || 0) + v);
    const w = byWho.get(t.who) || { who: t.who, cat: t.cat, total: 0, n: 0 };
    w.total += v; w.n++; byWho.set(t.who, w);
  }
  const days = tx.length ? Math.max(1, (d0(tx[tx.length - 1].date) - d0(tx[0].date)) / DAY + 1) : 1;
  const withBal = tx.filter(t => t.balance != null);
  const low = withBal.reduce((m, t) => (!m || t.balance < m.balance ? t : m), null);
  return {
    income, spend, net: income - spend, rate: income ? (income - spend) / income : null, tin, tout, days,
    perDay: spend / days,
    open: withBal.length ? withBal[0].balance - withBal[0].amount : null,
    close: withBal.length ? withBal[withBal.length - 1].balance : null,
    low,
    cats: [...byCat].map(([cat, v]) => ({ cat, v })).filter(c => Math.abs(c.v) > 0.004).sort((a, b) => b.v - a.v),
    who: [...byWho.values()].sort((a, b) => b.total - a.total),
  };
}

// Payments to the same place in at least 2 different months = a regular cost.
export function recurring(tx, mode) {
  const ps = periods(tx, mode);
  const by = new Map();
  ps.forEach((p, i) => {
    for (const t of p.tx) {
      if (t.amount >= 0 || t.kind === 'transfer' || t.cat === 'Bank fees' && t.who === 'Cross-border fee') continue;
      const k = t.who;
      const e = by.get(k) || { who: k, cat: t.cat, periods: new Set(), total: 0, n: 0, last: t, amts: [] };
      e.periods.add(i); e.amts.push(-t.amount); e.total += -t.amount; e.n++; e.last = t; by.set(k, e);
    }
  });
  const full = ps.filter(p => !p.open || ps.length === 1).length || 1;
  const BILLS = new Set(['Loans & credit', 'Insurance', 'Phone & internet', 'Subscriptions', 'Car & tolls', 'Bank fees']);
  return [...by.values()].filter(e => {
    if (e.periods.size < 2 || e.n > e.periods.size * 3) return false;
    if (BILLS.has(e.cat)) return true;
    const mean = e.amts.reduce((a, b) => a + b, 0) / e.amts.length; // otherwise only steady amounts count
    return Math.sqrt(e.amts.reduce((a, b) => a + (b - mean) ** 2, 0) / e.amts.length) / mean < 0.12;
  })
    .map(e => ({ ...e, monthly: e.total / Math.max(e.periods.size, Math.min(full, ps.length)) }))
    .sort((a, b) => b.monthly - a.monthly);
}

// ---------- formatting ----------
const R = (v, cents = false) => (v < 0 ? '−' : '') + 'R' + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
const pct = v => v == null || !isFinite(v) ? '–' : Math.round(v * 100) + '%';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dShort = s => d0(s).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' });

// ---------- the view ----------
export function createMoney(root, { store, toast }) {
  let rows = [], settings = { rules: {}, budgets: {} }, mode = 'cycle', pick = -1, catFilter = null, q = '', loaded = false;

  async function load() {
    const [r, s] = await Promise.all([store.moneyAll(), store.moneySettings()]);
    rows = r; settings = { rules: {}, budgets: {}, ...s }; mode = settings.mode || 'cycle'; loaded = true;
  }
  const save = () => store.saveMoneySettings(settings);

  async function show() {
    if (!loaded) { root.innerHTML = '<div class="m-wrap"><p class="m-quiet">Loading your money…</p></div>'; try { await load(); } catch (e) { root.innerHTML = `<div class="m-wrap"><p class="m-quiet">Couldn't load: ${esc(e.message)}</p></div>`; return; } }
    paint();
  }

  function paint() {
    const tx = enrich(rows, settings.rules);
    if (!tx.length) { root.innerHTML = emptyState(); wireImport(); return; }
    const ps = periods(tx, mode);
    if (pick < 0 || pick >= ps.length) { // the latest finished period; the one still running is a tap away
      pick = ps.length - 1;
      const days = p => (d0(p.tx[p.tx.length - 1].date) - d0(p.tx[0].date)) / DAY;
      if (ps.length > 1 && ps[pick].open && days(ps[pick]) < 14) pick--;
    }
    const P = ps[pick], S = summarise(P.tx), prev = pick > 0 ? summarise(ps[pick - 1].tx) : null;
    const rec = recurring(tx, mode);
    const all = summarise(tx);
    const fullPs = ps.filter(p => !p.open);
    const avgSpend = fullPs.length ? fullPs.reduce((a, p) => a + summarise(p.tx).spend, 0) / fullPs.length : S.spend;

    root.innerHTML = `
    <div class="m-wrap">
      <header class="m-head">
        <div>
          <p class="eyebrow">Money · ${esc(P.span)}${P.open ? ' · so far' : ''}</p>
          <h1>${headline(S, prev)}</h1>
        </div>
        <div class="m-tools">
          <div class="seg" role="tablist" aria-label="Group by">
            <button data-mode="cycle" class="${mode === 'cycle' ? 'on' : ''}" title="From one payday to the next">Pay cycles</button>
            <button data-mode="month" class="${mode === 'month' ? 'on' : ''}">Months</button>
          </div>
          <button class="btn solid" id="m-import"><svg><use href="#i-plus"/></svg>Add statement</button>
          <input type="file" id="m-file" accept=".pdf,.csv,application/pdf,text/csv" multiple hidden>
        </div>
      </header>

      <nav class="m-periods" aria-label="Period">${ps.map((p, i) => `<button data-p="${i}" class="${i === pick ? 'on' : ''}" title="${esc(p.span)}">${esc(p.label)}${p.open ? '<i>now</i>' : ''}</button>`).join('')}</nav>

      <section class="m-stats">
        ${stat('Money in', R(S.income), prev && delta(S.income, prev.income, true), 'in')}
        ${stat('Money out', R(S.spend), prev && delta(S.spend, prev.spend, false), 'out')}
        ${stat('Left over', R(S.net), S.rate == null ? '' : `<span class="m-sub">${S.rate >= 0 ? 'kept' : 'overspent'} ${pct(Math.abs(S.rate))} of income</span>`, S.net >= 0 ? 'good' : 'bad')}
        ${stat('Balance', S.close == null ? '–' : R(S.close), S.open == null ? '' : `<span class="m-sub">started at ${R(S.open)}</span>`)}
      </section>

      <section class="m-grid">
        <article class="m-card m-wide">
          <header><h2>In and out</h2><span class="m-legend"><i class="sw in"></i>Money in<i class="sw out"></i>Money out</span></header>
          <div class="m-chart" id="m-bars"></div>
        </article>
        <article class="m-card m-wide">
          <header><h2>Balance</h2><span class="m-note">${all.low ? `Lowest: <b>${R(all.low.balance, true)}</b> on ${dShort(all.low.date)}` : ''}</span></header>
          <div class="m-chart" id="m-line"></div>
        </article>

        <article class="m-card">
          <header><h2>Where it went</h2><span class="m-note">Tap a row to filter · set budgets</span></header>
          <ul class="m-cats">${catRows(S)}</ul>
        </article>

        <article class="m-card">
          <header><h2>Worth knowing</h2></header>
          <ul class="m-facts">${facts(S, prev, rec, avgSpend, P, ps)}</ul>
        </article>

        <article class="m-card">
          <header><h2>Regular payments</h2><span class="m-note">${rec.length ? `≈ <b>${R(rec.reduce((a, r) => a + r.monthly, 0))}</b> a ${mode === 'cycle' ? 'cycle' : 'month'}` : ''}</span></header>
          <ul class="m-list">${rec.slice(0, 12).map(r => `<li><span><b>${esc(r.who)}</b><small>${esc(r.cat)} · ${r.periods.size} ${mode === 'cycle' ? 'cycles' : 'months'}</small></span><span class="num">${R(r.monthly)}</span></li>`).join('') || '<li class="m-quiet">Needs at least two months of statements.</li>'}</ul>
        </article>

        <article class="m-card">
          <header><h2>Top places</h2></header>
          <ul class="m-list">${S.who.slice(0, 8).map(w => `<li><span><b>${esc(w.who)}</b><small>${w.n}× · ${esc(w.cat)}</small></span><span class="num">${R(w.total)}</span></li>`).join('')}</ul>
        </article>

        <article class="m-card m-wide">
          <header><h2>Transactions</h2>
            <div class="m-filter">
              ${catFilter ? `<button class="chip" id="m-clear">${esc(catFilter)} <svg><use href="#i-close"/></svg></button>` : ''}
              <input type="search" id="m-q" placeholder="Search…" value="${esc(q)}" autocomplete="off">
            </div>
          </header>
          <div class="m-table-wrap"><table class="m-table" id="m-table"></table></div>
        </article>
      </section>
    </div>
    <div class="m-tip" id="m-tip" hidden></div>`;

    paintTable(P);
    barsChart(root.querySelector('#m-bars'), ps, pick);
    lineChart(root.querySelector('#m-line'), tx, P);
    wire(ps, P);
  }

  function headline(S, prev) {
    if (S.income === 0) return `${R(S.spend)} out so far`;
    if (S.net >= 0) return `You kept <em>${R(S.net)}</em>`;
    return `You spent <em class="bad">${R(-S.net)}</em> more than came in`;
  }
  function stat(label, value, extra, tone = '') {
    return `<div class="m-stat ${tone}"><span class="m-label">${label}</span><b class="num">${value}</b>${extra || ''}</div>`;
  }
  function delta(now, before, upIsGood) {
    if (!before) return '';
    const d = (now - before) / before;
    if (!isFinite(d) || Math.abs(d) < 0.005) return '<span class="m-sub">same as before</span>';
    const good = (d > 0) === upIsGood;
    return `<span class="m-sub ${good ? 'good' : 'bad'}">${d > 0 ? '▲' : '▼'} ${pct(Math.abs(d))} vs last</span>`;
  }

  function catRows(S) {
    const max = Math.max(1, ...S.cats.map(c => Math.max(c.v, settings.budgets[c.cat] || 0)));
    const extra = Object.keys(settings.budgets).filter(c => settings.budgets[c] && !S.cats.some(x => x.cat === c)).map(cat => ({ cat, v: 0 }));
    return [...S.cats, ...extra].map(c => {
      const b = settings.budgets[c.cat];
      const over = b && c.v > b;
      return `<li data-cat="${esc(c.cat)}" class="${catFilter === c.cat ? 'on' : ''}">
        <div class="m-cat-top"><span>${esc(c.cat)}</span><span class="num">${R(c.v)}${S.spend > 0 ? ` <small>${pct(c.v / S.spend)}</small>` : ''}</span></div>
        <div class="m-track"><i style="width:${Math.max(0, c.v) / max * 100}%"></i>${b ? `<s style="left:${b / max * 100}%" title="Budget ${R(b)}"></s>` : ''}</div>
        <div class="m-cat-foot">${b ? (over ? `<span class="warn">⚠ Over budget by ${R(c.v - b)}</span>` : `<span>${R(b - c.v)} left of ${R(b)}</span>`) : '<span></span>'}<button class="link" data-budget="${esc(c.cat)}">${b ? 'Change budget' : 'Set budget'}</button></div>
      </li>`;
    }).join('') || '<li class="m-quiet">Nothing spent in this period.</li>';
  }

  function facts(S, prev, rec, avgSpend, P, ps) {
    const out = [];
    const loans = S.cats.find(c => c.cat === 'Loans & credit')?.v || 0;
    const fees = S.cats.find(c => c.cat === 'Bank fees')?.v || 0;
    const top = S.cats[0];
    if (S.income) out.push([`<b>${pct(loans / S.income)}</b> of your income went to loans and credit (${R(loans)}).`, loans / S.income > 0.3 ? 'bad' : '']);
    if (top) out.push([`Biggest category: <b>${esc(top.cat)}</b> at ${R(top.v)}, ${pct(top.v / S.spend)} of spending.`]);
    out.push([`You spend about <b>${R(S.perDay)}</b> a day.${P.open && avgSpend ? ` A typical ${mode === 'cycle' ? 'cycle' : 'month'} costs ${R(avgSpend)}.` : ''}`]);
    const fixed = rec.reduce((a, r) => a + r.monthly, 0);
    if (fixed && S.income) out.push([`Regular payments take about <b>${pct(fixed / S.income)}</b> of your income before you spend anything.`]);
    if (S.low) out.push([`Your balance dipped to <b>${R(S.low.balance, true)}</b> on ${dShort(S.low.date)}.`, S.low.balance < 500 ? 'bad' : '']);
    if (fees) out.push([`Bank fees: <b>${R(fees, true)}</b>.`]);
    if (S.tin || S.tout) out.push([`Moved between your own accounts and cards: <b>${R(S.tin)}</b> in, <b>${R(S.tout)}</b> out (not counted as income or spending).`]);
    if (prev) {
      const changes = S.cats.map(c => ({ cat: c.cat, d: c.v - (prev.cats.find(x => x.cat === c.cat)?.v || 0) })).sort((a, b) => b.d - a.d);
      if (changes[0]?.d > 200) out.push([`<b>${esc(changes[0].cat)}</b> is up ${R(changes[0].d)} on the period before.`]);
    }
    return out.map(([t, tone]) => `<li class="${tone || ''}">${t}</li>`).join('');
  }

  function paintTable(P) {
    const table = root.querySelector('#m-table');
    const words = q.toLowerCase();
    const list = P.tx.filter(t => (!catFilter || t.cat === catFilter) && (!words || (t.who + ' ' + t.description + ' ' + t.cat).toLowerCase().includes(words))).slice().reverse();
    const opts = CATEGORIES.map(([n]) => n);
    table.innerHTML = `<thead><tr><th>Date</th><th>Where</th><th>Category</th><th class="r">Amount</th><th class="r">Balance</th></tr></thead><tbody>` +
      list.map(t => `<tr class="${t.kind}"><td>${dShort(t.date)}</td><td title="${esc(t.description)}">${esc(t.who)}</td>
        <td><select data-id="${esc(t.id)}" aria-label="Category">${opts.map(o => `<option${o === t.cat ? ' selected' : ''}>${o}</option>`).join('')}</select></td>
        <td class="r num ${t.amount > 0 ? 'plus' : ''}">${t.amount > 0 ? '+' : ''}${R(t.amount, true)}</td><td class="r num muted">${t.balance == null ? '' : R(t.balance, true)}</td></tr>`).join('') +
      `</tbody>` + (list.length ? '' : '<caption>No matching transactions.</caption>');
  }

  function wire(ps, P) {
    root.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => { mode = b.dataset.mode; settings.mode = mode; pick = -1; save(); paint(); });
    root.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { pick = +b.dataset.p; paint(); });
    root.querySelectorAll('.m-cats li[data-cat]').forEach(li => li.onclick = e => {
      if (e.target.closest('[data-budget]')) return;
      catFilter = catFilter === li.dataset.cat ? null : li.dataset.cat; paint();
      root.querySelector('#m-table')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    root.querySelectorAll('[data-budget]').forEach(b => b.onclick = () => {
      const cat = b.dataset.budget, cur = settings.budgets[cat];
      const v = prompt(`Budget for ${cat}, per ${mode === 'cycle' ? 'pay cycle' : 'month'} (in rand). Leave empty to remove.`, cur || '');
      if (v === null) return;
      const n = parseFloat(v.replace(/[^\d.]/g, ''));
      if (n > 0) settings.budgets[cat] = n; else delete settings.budgets[cat];
      save(); paint();
    });
    root.querySelector('#m-clear')?.addEventListener('click', () => { catFilter = null; paint(); });
    const qi = root.querySelector('#m-q');
    qi.oninput = () => { q = qi.value; paintTable(P); wireSelects(); };
    wireSelects();
    wireImport();
  }

  function wireSelects() {
    root.querySelectorAll('#m-table select').forEach(sel => sel.onchange = async () => {
      const t = rows.find(r => r.id === sel.dataset.id); if (!t) return;
      const who = merchant(t.description), key = who.toLowerCase();
      const same = rows.filter(r => mkey(r.description) === key).length;
      settings.rules[key] = sel.value;
      await save();
      toast(same > 1 ? `All ${same} payments at ${who} are now “${sel.value}”` : `${who} is now “${sel.value}”`);
      paint();
    });
  }

  function wireImport() {
    const input = root.querySelector('#m-file');
    root.querySelector('#m-import').onclick = () => input.click();
    input.onchange = async () => {
      const files = [...input.files]; input.value = '';
      let added = 0, seen = 0, problems = [];
      for (const f of files) {
        try {
          const found = f.name.toLowerCase().endsWith('.csv') ? fromCsv(await f.text()) : await fromPdf(f);
          if (!found.length) { problems.push(`${f.name}: no transactions found`); continue; }
          const have = new Set(rows.map(r => r.id));
          const fresh = found.filter(r => !have.has(r.id));
          seen += found.length - fresh.length;
          if (fresh.length) { await store.moneyAdd(fresh); rows.push(...fresh); added += fresh.length; }
        } catch (e) { problems.push(`${f.name}: ${e.message}`); }
      }
      toast([added ? `Added ${added} transactions` : 'Nothing new to add', seen ? `${seen} were already here` : '', ...problems].filter(Boolean).join(' · '));
      pick = -1; paint();
    };
  }

  async function fromPdf(file) {
    const s = parseStatement(await pdfLines(new Uint8Array(await file.arrayBuffer())));
    if (!s.tx.length) return [];
    const sum = s.tx.reduce((a, t) => a + t.amount, 0);
    if (s.opening != null && s.closing != null && Math.abs(s.opening + sum - s.closing) > 0.01) throw new Error("the totals don't add up, so nothing was added");
    const base = Date.now() % 1e6;
    return s.tx.map(t => ({ id: `${t.date}|${t.amount.toFixed(2)}|${t.balance.toFixed(2)}`, date: t.date, description: t.description, amount: t.amount, balance: t.balance, seq: base + t.seq, category: null }));
  }

  function fromCsv(text) {
    const lines = text.trim().split(/\r?\n/).map(splitCsv);
    const hi = lines.findIndex(l => l.some(c => /date/i.test(c)));
    if (hi < 0) return [];
    const H = lines[hi].map(h => h.toLowerCase());
    const col = re => H.findIndex(h => re.test(h));
    const cDate = col(/date/), cDesc = col(/desc|narr|detail|reference|payee/), cAmt = col(/^amount|amount$/), cDr = col(/debit|out/), cCr = col(/credit|in$/), cBal = col(/balance/);
    const num = s => +(s || '').replace(/[R\s,]/g, '').replace(/^\((.*)\)$/, '-$1') || 0;
    const out = [];
    lines.slice(hi + 1).forEach((l, i) => {
      const date = toIso(l[cDate]); if (!date) return;
      const amount = cAmt >= 0 ? num(l[cAmt]) : num(l[cCr]) - Math.abs(num(l[cDr]));
      if (!amount) return;
      const balance = cBal >= 0 && l[cBal] ? num(l[cBal]) : null;
      const description = (l[cDesc] || '').trim() || 'Unknown';
      out.push({ id: `${date}|${amount.toFixed(2)}|${balance == null ? description.slice(0, 20) + i : balance.toFixed(2)}`, date, description, amount, balance, seq: i, category: null });
    });
    return out;
  }

  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (loaded && root.offsetParent) paint(); }, 200); });
  return { show, refresh: async () => { loaded = false; await show(); } };
}

function splitCsv(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',' || c === ';') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur); return out.map(s => s.trim());
}
function toIso(s) {
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[-/ ](\d{1,2})[-/ ](\d{4})/); if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s); return isNaN(d) ? null : d.toISOString().slice(0, 10);
}

// ---------- charts (plain SVG, hover tooltips) ----------
function tipAt(e, html) {
  const tip = document.getElementById('m-tip'); if (!tip) return;
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  let x = e.clientX + 14, y = e.clientY - r.height - 10;
  if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
  if (y < 8) y = e.clientY + 16;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
const tipOff = () => { const t = document.getElementById('m-tip'); if (t) t.hidden = true; };
const svgEl = (w, h) => `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none" role="img">`;
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); return Math.ceil(v / p / (v / p > 5 ? 2 : 1)) * p * (v / p > 5 ? 2 : 1); }
const short = v => Math.abs(v) >= 1000 ? 'R' + (v / 1000).toFixed(v >= 10000 ? 0 : 1).replace(/\.0$/, '') + 'k' : 'R' + Math.round(v);

function barsChart(el, ps, pick) {
  const data = ps.map(p => { const s = summarise(p.tx); return { label: p.label, span: p.span, inc: s.income, out: s.spend, open: p.open }; });
  const W = Math.max(320, el.clientWidth || 640), H = 210, padL = 44, padB = 26, padT = 18;
  const max = niceMax(Math.max(...data.map(d => Math.max(d.inc, d.out))));
  const gw = (W - padL) / data.length, bw = Math.min(26, gw * 0.28), gap = 2;
  const y = v => padT + (H - padT - padB) * (1 - v / max);
  const bar = (x, v, cls) => { const top = y(Math.max(v, 0)), bot = y(0); const h = Math.max(0, bot - top); const r = Math.min(4, h); return `<path class="${cls}" d="M${x},${bot}V${top + r}q0,-${r} ${r},-${r}h${bw - 2 * r}q${r},0 ${r},${r}V${bot}z"/>`; };
  let s = svgEl(W, H);
  for (let i = 0; i <= 4; i++) { const v = max / 4 * i; s += `<line class="grid" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`; }
  data.forEach((d, i) => {
    const cx = padL + gw * i + gw / 2;
    s += `<g class="grp${i === pick ? ' sel' : ''}" data-i="${i}"><rect class="hit" x="${padL + gw * i}" y="0" width="${gw}" height="${H - padB}"/>`;
    s += bar(cx - bw - gap / 2, d.inc, 'b-in') + bar(cx + gap / 2, d.out, 'b-out');
    s += `<text class="ax${i === pick ? ' on' : ''}" x="${cx}" y="${H - 8}" text-anchor="middle">${d.label}${d.open ? ' ·' : ''}</text></g>`;
  });
  s += `<line class="base" x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/></svg>`;
  el.innerHTML = s;
  el.querySelectorAll('.grp').forEach(g => {
    const d = data[+g.dataset.i];
    g.onmousemove = e => tipAt(e, `<b>${d.span}${d.open ? ' (so far)' : ''}</b><span><i class="sw in"></i>In <em>${R(d.inc)}</em></span><span><i class="sw out"></i>Out <em>${R(d.out)}</em></span><span>Left over <em>${R(d.inc - d.out)}</em></span>`);
    g.onmouseleave = tipOff;
    g.onclick = () => document.querySelector(`[data-p="${g.dataset.i}"]`)?.click();
  });
}

function lineChart(el, tx, P) {
  const pts = []; // end-of-day balance
  for (const t of tx) if (t.balance != null) { if (pts.length && pts[pts.length - 1].date === t.date) pts[pts.length - 1].v = t.balance; else pts.push({ date: t.date, v: t.balance }); }
  if (pts.length < 2) { el.innerHTML = '<p class="m-quiet">Not enough data yet.</p>'; return; }
  const W = Math.max(320, el.clientWidth || 640), H = 190, padL = 44, padB = 24, padT = 14;
  const t0 = d0(pts[0].date).getTime(), t1 = d0(pts[pts.length - 1].date).getTime() || t0 + DAY;
  const lo = Math.min(0, ...pts.map(p => p.v)), max = niceMax(Math.max(...pts.map(p => p.v)));
  const x = d => padL + (W - padL - 6) * ((d0(d).getTime() - t0) / Math.max(DAY, t1 - t0));
  const y = v => padT + (H - padT - padB) * (1 - (v - lo) / (max - lo));
  let path = '';
  pts.forEach((p, i) => { path += i ? `H${x(p.date)}V${y(p.v)}` : `M${x(p.date)},${y(p.v)}`; });
  let s = svgEl(W, H);
  const sx = x(P.start < pts[0].date ? pts[0].date : P.start), ex = x(P.end > pts[pts.length - 1].date ? pts[pts.length - 1].date : P.end);
  s += `<rect class="band" x="${sx}" y="${padT}" width="${Math.max(2, ex - sx)}" height="${H - padT - padB}" rx="6"/>`;
  for (let i = 0; i <= 3; i++) { const v = lo + (max - lo) / 3 * i; s += `<line class="grid" x1="${padL}" x2="${W}" y1="${y(v)}" y2="${y(v)}"/><text class="ax" x="${padL - 8}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`; }
  s += `<path class="area" d="${path}V${y(lo)}H${x(pts[0].date)}Z"/><path class="ln" d="${path}"/>`;
  const months = new Set(); pts.forEach(p => { const m = p.date.slice(0, 7); if (!months.has(m)) { months.add(m); const d = m + '-01'; if (d >= pts[0].date) s += `<text class="ax" x="${x(d)}" y="${H - 6}" text-anchor="middle">${d0(d).toLocaleDateString('en-ZA', { month: 'short' })}</text>`; } });
  const low = pts.reduce((m, p) => p.v < m.v ? p : m, pts[0]);
  s += `<circle class="dot low" cx="${x(low.date)}" cy="${y(low.v)}" r="4"/>`;
  s += `<line class="cross" id="m-cross" y1="${padT}" y2="${H - padB}" x1="-10" x2="-10"/><circle class="dot" id="m-dot" r="4.5" cx="-10" cy="-10" visibility="hidden"/></svg>`;
  el.innerHTML = s;
  const svg = el.querySelector('svg');
  svg.onmousemove = e => {
    const r = svg.getBoundingClientRect(), mx = (e.clientX - r.left) / r.width * W;
    let best = pts[0]; for (const p of pts) if (Math.abs(x(p.date) - mx) < Math.abs(x(best.date) - mx)) best = p;
    svg.querySelector('#m-cross').setAttribute('x1', x(best.date)); svg.querySelector('#m-cross').setAttribute('x2', x(best.date));
    svg.querySelector('#m-dot').setAttribute('cx', x(best.date)); svg.querySelector('#m-dot').setAttribute('visibility', 'visible'); svg.querySelector('#m-dot').setAttribute('cy', y(best.v));
    tipAt(e, `<b>${d0(best.date).toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short' })}</b><span>Balance <em>${R(best.v, true)}</em></span>`);
  };
  svg.onmouseleave = () => { tipOff(); svg.querySelector('#m-cross').setAttribute('x1', -10); svg.querySelector('#m-cross').setAttribute('x2', -10); svg.querySelector('#m-dot').setAttribute('visibility', 'hidden'); };
}

function emptyState() {
  return `<div class="m-wrap"><header class="m-head"><div><p class="eyebrow">Money</p><h1>See where your money goes</h1></div>
    <div class="m-tools"><button class="btn solid" id="m-import"><svg><use href="#i-plus"/></svg>Add statement</button>
    <input type="file" id="m-file" accept=".pdf,.csv,application/pdf,text/csv" multiple hidden></div></header>
    <p class="m-quiet">Add a bank statement (PDF or CSV). Vault reads every transaction, sorts it into categories and works out the rest. Your statements stay in your own Supabase.</p></div>`;
}
