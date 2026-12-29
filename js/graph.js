// 街の記録のグラフ。1か月に1回の記録（city.hist）を、4つの折れ線で見せる
const W = 340, H = 150, L = 50, R = 14, T = 12, B = 24; // 絵の大きさと、まわりのすきま
const NS = 'http://www.w3.org/2000/svg';
const el = (n, a, t) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (t !== undefined) e.textContent = t; return e; };
const tag = (n, c, t) => { const e = document.createElement(n); if (c) e.className = c; if (t !== undefined) e.textContent = t; return e; };

/** 目もりの間かく。1・2・5 のきりのよい数にする */
function step(span) { const p = 10 ** Math.floor(Math.log10(span / 3 || 1)), v = span / 3 / p; return (v > 5 ? 10 : v > 2 ? 5 : v > 1 ? 2 : 1) * p; }
const short = v => { const a = Math.abs(v); return a >= 1e4 ? +(v / 1e4).toFixed(1) + '万' : Math.round(v).toLocaleString(); };
const oku = v => { const a = Math.abs(v); return !v ? '0' : a >= 1e4 ? +(v / 1e4).toFixed(1) + '億' : Math.round(v).toLocaleString() + '万'; };

/** box の中にグラフを作る。yen はお金の書き方 */
export function drawGraph(box, city, yen) {
  const all = city.hist, first = city.month - all.length;
  const date = i => { const m = first + i + 3; return `${Math.floor(m / 12) + 1}年目 ${m % 12 + 1}月`; };
  const diff = v => (v > 0 ? '+' : '') + oku(v);
  const signed = v => (v > 0 ? '+' : '') + yen(v * 1e4);
  const K = [
    { n: '人口', k: 0, f: v => v.toLocaleString() + '人', d: v => (v > 0 ? '+' : '') + v.toLocaleString() + '人', ax: short },
    { n: '満足度', k: 2, f: v => String(v), d: v => (v > 0 ? '+' : '') + v, ax: v => String(v), max: 100 },
    { n: 'お金', k: 1, f: v => yen(v * 1e4), d: diff, ax: oku },
    { n: '毎月のもうけ', k: 3, f: signed, d: diff, ax: oku },
  ];
  let range = all.length > 60 ? 60 : all.length > 12 ? 60 : 12, table = false;
  const bar = tag('div', 'seg'), body = tag('div'), foot = tag('div', 'row');
  const more = tag('button', 'btn'); foot.append(more); more.onclick = () => { table = !table; show(); };
  for (const [v, n] of [[12, '1年'], [60, '5年'], [240, '全部']]) { const b = tag('button', '', n); b.onclick = () => { range = v; show(); }; b.dataset.v = v; bar.append(b); }
  box.append(bar, body, foot);

  const chart = (S, from, all2) => {
    const D = S.map(a => a[all2.k]), n = D.length, card = tag('div', 'gcard'), head = tag('div', 'ghead'), val = tag('b'), sub = tag('small');
    head.append(tag('span', '', all2.n), val, sub); card.append(head);
    let lo = Math.min(0, ...D), hi = all2.max || Math.max(1, ...D); const st = all2.max ? 50 : step(hi - lo); lo = Math.floor(lo / st) * st; hi = Math.ceil(hi / st) * st;
    const x = i => L + (W - L - R) * i / (n - 1), y = v => T + (H - T - B) * (hi - v) / (hi - lo);
    const g = el('svg', { viewBox: `0 0 ${W} ${H}`, tabindex: 0, role: 'img', 'aria-label': `${all2.n}のグラフ。${date(from)}は${all2.f(D[0])}、${date(from + n - 1)}は${all2.f(D[n - 1])}` });
    for (let v = lo; v <= hi + st / 2; v += st) { g.append(el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: Math.abs(v) < st / 1e3 ? 'g0' : 'g1' }), el('text', { x: L - 7, y: y(v) + 4, 'text-anchor': 'end' }, all2.ax(Math.round(v)))); }
    g.append(el('text', { x: L, y: H - 5 }, date(from)), el('text', { x: W - R, y: H - 5, 'text-anchor': 'end' }, date(from + n - 1)));
    g.append(el('polyline', { points: D.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' '), class: 'gl' }));
    const hair = el('line', { y1: T, y2: H - B, class: 'gh' }), dot = el('circle', { r: 5, class: 'gd' }); g.append(hair, dot); card.append(g);
    /** i 番目の月を指す。null なら、いちばん新しい月 */
    const point = i => { const at = i === null ? n - 1 : i; dot.setAttribute('cx', x(at)); dot.setAttribute('cy', y(D[at])); hair.setAttribute('x1', x(at)); hair.setAttribute('x2', x(at)); hair.style.opacity = i === null ? 0 : 1; val.textContent = all2.f(D[at]); sub.textContent = i === null ? `${n - 1}か月で ${all2.d(D[n - 1] - D[0])}` : date(from + at); };
    return { card, g, point, find: e => { const r = g.getBoundingClientRect(); return Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / r.width * W - L) / (W - L - R) * (n - 1)))); } };
  };

  function show() {
    for (const b of bar.children) b.classList.toggle('on', +b.dataset.v === range);
    body.textContent = ''; const S = all.slice(-range - 1), from = all.length - S.length, n = S.length;
    foot.hidden = bar.hidden = n < 2; more.textContent = table ? 'グラフで見る' : '数字で見る';
    if (n < 2) { body.append(tag('p', '', '記録は、ゲームの中で1か月たつたびに1つふえます。2か月くらいたったら、また見に来てね。')); return; }
    if (table) {
      const t = tag('table', 'gt'), h = tag('tr'); for (const s of ['いつ', ...K.map(k => k.n)]) h.append(tag('th', '', s)); t.append(h);
      const every = n > 26 ? 6 : 1; for (let i = n - 1; i >= 0; i -= every) { const r = tag('tr'); r.append(tag('td', '', date(from + i))); for (const k of K) r.append(tag('td', '', k.f(S[i][k.k]))); t.append(r); }
      const w = tag('div', 'gtw'); w.append(t); body.append(w); return;
    }
    const grid = tag('div', 'graphs'), C = K.map(k => chart(S, from, k)); let cur = null;
    const all4 = i => { cur = i; for (const c of C) c.point(i); }; all4(null); // 4つのグラフが、いっしょに同じ月を指す
    for (const c of C) {
      c.g.onpointermove = c.g.onpointerdown = e => all4(c.find(e)); c.g.onpointerleave = e => { if (e.pointerType === 'mouse') all4(null); }; c.g.onblur = () => all4(null);
      c.g.onkeydown = e => { const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (d) { e.preventDefault(); all4(Math.max(0, Math.min(n - 1, (cur === null ? n - 1 : cur) + d))); } };
      grid.append(c.card);
    }
    body.append(grid, tag('p', 'gnote', 'グラフをなぞると、その月の数字が見られるよ'));
  }
  show();
}
