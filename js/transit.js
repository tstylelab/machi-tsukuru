// バスと電車。路線・乗りかえ・こみぐあい・電車の動き
import { pointAt } from './roads.js';
import { inMap, isFlat, HALF, OUT } from './terrain.js';

export const RAIL_Y = 8.4, LEVEL = 6.8;      // 線路の高さ。ほかの線路と交わる時は、もう1段上を通る
export const CAR_L = 13, PLAT = 40;          // 電車1両の長さ / ホームの長さの半分
export const TRANSIT = {
  // stop=停留所の値段 / unit=1台（1両）の値段 / keep=毎月の費用 / seat=ゆったり乗れる人数 / reach=歩いて行く広さ / fare=1回のお金（1か月ぶん）
  bus: { name: 'バス', stop: 3e6, unit: 2.5e7, keep: 9e5, stopKeep: 3e4, seat: 3, reach: 320, fare: 2400, max: 20 },
  rail: { name: '電車', stop: 2e8, meter: 5e5, unit: 4e7, keep: 9e5, stopKeep: 1.2e6, meterKeep: 2500, seat: 3, reach: 480, fare: 3400, max: 8, need: 2000 },
};
export const LINES = 24;                     // 路線の数の上限（バスと電車を合わせて）
export const GAP = 20;                       // バスや電車の間は、これより短くならない（秒）
export const COLORS = [['あお線', 0x1f6fc4], ['みどり線', 0x2c9a4b], ['だいだい線', 0xe5781e], ['あか線', 0xcf3339], ['むらさき線', 0x7f4db3], ['みずいろ線', 0x18a5b8], ['ももいろ線', 0xd95c93], ['きいろ線', 0xd9a514]];
const WALK = 0.54;                            // 1m歩く「めんどうさ」（秒）
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const num = (v, a, b, d) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);

/** 点をなめらかにつないだ線。at[i]＝i番目の点までのきょり */
function curve(P) {
  const n = P.length, D = P.map((p, i) => { const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)], l = dist(a, b) || 1; return { x: (b.x - a.x) / l, z: (b.z - a.z) / l }; });
  const pts = [{ x: P[0].x, z: P[0].z }], cum = [0], at = [0];
  for (let i = 0; i + 1 < n; i++) {
    const a = P[i], b = P[i + 1], L = dist(a, b), m = Math.max(2, Math.ceil(L / 7));
    for (let k = 1; k <= m; k++) {
      const t = k / m, t2 = t * t, t3 = t2 * t, h1 = 2 * t3 - 3 * t2 + 1, h2 = t3 - 2 * t2 + t, h3 = -2 * t3 + 3 * t2, h4 = t3 - t2;
      const p = { x: h1 * a.x + h2 * L * D[i].x + h3 * b.x + h4 * L * D[i + 1].x, z: h1 * a.z + h2 * L * D[i].z + h3 * b.z + h4 * L * D[i + 1].z };
      cum.push(cum[cum.length - 1] + dist(p, pts[pts.length - 1])); pts.push(p);
    }
    at.push(cum[cum.length - 1]);
  }
  return { pts, cum, len: cum[cum.length - 1], at };
}

export class Transit {
  constructor(roads, lots) {
    this.roads = roads; this.lots = lots; this.lines = []; this.version = 0; this.nextId = 1; this.nodes = []; this.cache = new Map();
    this.onLost = () => {};
  }
  get rails() { return this.lines.filter(l => l.kind === 'rail'); }

  // ---------- 計画 ----------
  /** バス停を順番に回って、同じ道をもどってくる道じゅん */
  busPlan(stops) {
    const R = this.roads, P = { kind: 'bus', ok: false, reason: '', stops, steps: [], stopAt: [], times: [], cycle: 0, cost: 0 };
    const S = stops.map(s => { const r = R.nearestEdge(s.x, s.z, 14); return r && !r.e.fixed ? { x: r.x, z: r.z, e: r.e.id, s: r.s } : null; });
    if (S.some(s => !s)) { P.reason = '道の上をタップしてね'; return P; }
    P.stops = S; P.cost = S.length * TRANSIT.bus.stop + TRANSIT.bus.unit;
    if (S.length < 2) { P.reason = 'バス停を2つ以上置いてね'; return P; }
    const order = [...S.keys(), ...[...S.keys()].reverse().slice(1)], fwd = [], back = [];
    P.stopAt.push({ k: 0, i: 0, s: null });
    for (let j = 0; j + 1 < order.length; j++) {
      const a = S[order[j]], b = S[order[j + 1]], r = R.route({ e: a.e, s: a.s }, { e: b.e, s: b.s });
      if (!r) { P.reason = '道がつながっていないよ'; return P; }
      r.steps.forEach((st, i) => { const last = P.steps[P.steps.length - 1]; if (i === 0 && last && last.e === st.e && last.dir === st.dir) return; P.steps.push({ e: st.e, dir: st.dir }); });
      const e = R.edges[b.e], d = P.steps[P.steps.length - 1].dir;
      P.stopAt.push({ k: order[j + 1], i: P.steps.length - 1, s: d ? e.len - b.s : b.s });
      (j < S.length - 1 ? fwd : back).push(r.time + 6);
    }
    back.reverse();
    P.times = fwd.map((t, i) => (t + back[i]) / 2);
    P.cycle = fwd.concat(back).reduce((a, b) => a + b, 0);
    P.ok = true; return P;
  }
  /** となり町に近い方のはしを、線路の始まりにする */
  link(pts) {
    const S = pts.filter(p => p.st); if (!S.length) return { pts, side: '' };
    const a = S[0], b = S[S.length - 1], o = [[a.x + HALF, 'w', 0], [HALF - a.x, 'e', 0], [b.x + HALF, 'w', 1], [HALF - b.x, 'e', 1]].sort((p, q) => p[0] - q[0])[0];
    return { pts: o[2] ? pts.slice().reverse() : pts, side: o[1] };
  }
  /** 線路の計画。pts=[{x,z,st}]（st=駅） side=となり町へつながる向き（''ならつながない） */
  railPlan(pts, side, lvl = null) {
    const T = TRANSIT.rail, P = { kind: 'rail', ok: false, reason: '', pts, side, cost: 0, stops: [], times: [], cycle: 0, lvl: 0 };
    const S = pts.filter(p => p.st), full = pts.map(p => ({ x: p.x, z: p.z, st: p.st }));
    P.cost = S.length * T.stop + 2 * 2 * T.unit;
    if (side) { const f = full[0], sg = side === 'w' ? -1 : 1, z = f.z; if (Math.abs(f.x - sg * (HALF + 40)) > 120) full.unshift({ x: sg * (HALF + 40), z }); full.unshift({ x: sg * OUT, z, out: true }); }
    if (full.length < 2) { P.reason = '駅を2つ以上置いてね'; P.stops = S; return P; }
    const ext = (a, b) => { const l = dist(a, b) || 1; return { x: a.x + (a.x - b.x) / l * 46, z: a.z + (a.z - b.z) / l * 46 }; };
    if (!side) full.unshift(ext(full[0], full[1]));
    full.push(ext(full[full.length - 1], full[full.length - 2]));
    const L = P.poly = curve(full);
    P.stops = full.map((p, i) => ({ x: p.x, z: p.z, s: p.out ? 30 : L.at[i], out: !!p.out, st: p.st })).filter(p => p.st || p.out);
    P.cost += (L.len - (side ? 440 : 0)) * T.meter;
    if (S.length < 2 && !side) { P.reason = '駅を2つ以上置いてね'; return P; }
    for (let i = 2; i < L.pts.length; i++) {
      const p = L.pts[i - 2], q = L.pts[i - 1], r = L.pts[i], a = Math.atan2(r.z - q.z, r.x - q.x) - Math.atan2(q.z - p.z, q.x - p.x);
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / dist(q, r) > 0.03) { P.bend = true; P.reason = '線路のカーブが急すぎるよ'; return P; }
    }
    if (lvl == null && this.roads.airport && L.pts.some(p => this.roads.airport.inside(p.x, p.z, 14))) { P.bend = true; P.reason = '線路は、空港の上を通れないよ'; return P; }
    // ほかの線路とぶつからない高さをさがす
    const hit = k => this.roads.hitsHigh(L.pts, RAIL_Y + k * LEVEL, 6) || this.rails.some(o => o.lvl === k && o.poly.pts.some(a => Math.abs(a.x) < HALF + 100 && L.pts.some(b => Math.abs(a.x - b.x) < 13 && dist(a, b) < 13)));
    if (lvl == null) { P.lvl = [0, 1, 2].find(k => !hit(k)); if (P.lvl === undefined) { P.reason = 'ほかの線路や高速道路が多すぎて、通れないよ'; return P; } } else P.lvl = lvl;
    P.y = RAIL_Y + P.lvl * LEVEL;
    P.half = L.pts.map((_, i) => (i && P.stops.some(s => !s.out && Math.abs((L.cum[i] + L.cum[i - 1]) / 2 - s.s) < PLAT + 5) ? 8.6 : 5.2));
    for (let i = 1; i < P.stops.length; i++) P.times.push((P.stops[i].s - P.stops[i - 1].s) / 15 + 10);
    P.cycle = P.times.reduce((a, b) => a + b, 0) * 2;
    P.ok = true; return P;
  }
  /** ここに駅を置けるか。だめなら理由 */
  stationCheck(x, z) {
    if (!inMap(x, z)) return 'ここは街の外だよ';
    if (this.roads.land && !this.roads.land.owned(x, z)) return 'まだ買っていない土地だよ';
    if (this.roads.airport && this.roads.airport.inside(x, z, 20)) return 'ここは空港だよ。空港のすぐ外に、駅を置こう';
    if (!isFlat(x, z)) return '駅は、平らな場所に置いてね';
    return '';
  }

  // ---------- 路線をふやす・へらす ----------
  add(P, o = {}) {
    const rail = P.kind === 'rail', used = new Set(this.lines.filter(l => l.kind === P.kind).map(l => l.c));
    let c = COLORS.findIndex((_, i) => !used.has(i)); if (c < 0) { const n = COLORS.map((_, i) => this.lines.filter(l => l.kind === P.kind && l.c === i).length); c = n.indexOf(Math.min(...n)); } // 全部使ったら、少ない色から
    if (Number.isInteger(o.c)) c = o.c;
    const has = t => this.lines.some(l => l.name === t); let no = this.lines.filter(l => l.kind === 'bus').length + 1, name = `${no}番バス`;
    if (rail) { name = COLORS[c][0]; for (let k = 2; has(name); k++) name = COLORS[c][0] + k; } else while (has(name)) name = `${++no}番バス`; // 同じ名前にしない
    const l = Object.assign(P, { id: this.nextId++, c, name, n: rail ? 2 : 1, cars: 2, month: 0, last: null, load: 0, peak: 0, trains: [], wait: 0 }, o);
    l.flow = l.times.map(() => [0, 0]); l.acc = l.times.map(() => [0, 0]);
    this.lines.push(l); this.change(); return l;
  }
  remove(l) { this.lines = this.lines.filter(k => k !== l); this.change(); }
  change() { this.version++; this.prep(); }
  /** 道が変わった時：バスの道じゅんを調べ直す */
  roadsChanged() {
    let change = false;
    for (const l of this.lines.slice()) if (l.kind === 'bus') {
      const st = l.stops.filter(s => { const r = this.roads.nearestEdge(s.x, s.z, 14); return r && !r.e.fixed; }), P = this.busPlan(st);
      if (P.ok) { const { steps, stopAt, times, cycle } = P; if (times.length !== l.times.length) { l.flow = times.map(() => [0, 0]); l.acc = times.map(() => [0, 0]); } Object.assign(l, { steps, stopAt, times, cycle, stops: P.stops, off: false }); }
      else if (st.length < 2) { this.lines = this.lines.filter(k => k !== l); this.onLost(l); } else l.off = true; // 道がつながるまでお休み
      change = true;
    }
    if (change) this.change();
  }

  // ---------- 1時間ごとの計算 ----------
  /** 1時間に、ゆったり運べる人数（片方向） */
  room(l) { return 3600 / Math.max(GAP, l.cycle / l.n) * TRANSIT[l.kind].seat * (l.kind === 'rail' ? l.cars : 1); }
  tick() {
    for (const l of this.lines) {
      let top = 0; const room = this.room(l);
      l.flow.forEach((f, i) => { for (const d of [0, 1]) { f[d] = f[d] * 0.4 + l.acc[i][d] * 0.6; l.acc[i][d] = 0; top = Math.max(top, f[d]); } });
      l.load = top / room; l.peak = Math.max(l.load, l.peak * 0.975);
      if (l.kind === 'bus' && !l.off) { const P = this.busPlan(l.stops); if (P.ok) { l.times = P.times; l.cycle = P.cycle; } } // 渋滞すると、バスもおくれる
    }
    this.prep();
  }
  prep() {
    this.nodes = []; this.cache.clear();
    for (const l of this.lines) {
      l.first = this.nodes.length; l.wait = Math.min(150, l.cycle / l.n / 2);
      if (l.off) continue;
      l.stops.forEach((s, i) => this.nodes.push({ l, i, x: s.x, z: s.z, out: !!s.out, r: TRANSIT[l.kind].reach }));
    }
    if (this.hopV === this.version) return;
    // 歩いて乗りかえられる駅。路線が変わった時だけ調べる（毎回調べると、路線が多い街で重くなる）
    const N = this.nodes; this.hopV = this.version; this.hops = N.map(() => []);
    for (let u = 0; u < N.length; u++) if (!N[u].out) for (let v = 0; v < N.length; v++) if (N[v].l !== N[u].l && !N[v].out) { const d = dist(N[u], N[v]); if (d < 170) this.hops[u].push(v, d); }
  }
  /** この駅から、ほかの駅への一番楽な行き方 */
  from(a) {
    let o = this.cache.get(a); if (o) return o;
    const N = this.nodes, n = N.length, D = new Float64Array(n).fill(1e9), V = new Int32Array(n).fill(-1), done = new Uint8Array(n); D[a] = 0;
    for (;;) {
      let u = -1; for (let i = 0; i < n; i++) if (!done[i] && D[i] < 1e9 && (u < 0 || D[i] < D[u])) u = i;
      if (u < 0) break;
      done[u] = 1; const p = N[u], l = p.l, go = (v, c) => { if (D[u] + c < D[v]) { D[v] = D[u] + c; V[v] = u; } };
      if (p.i > 0) go(u - 1, l.times[p.i - 1] + this.squeeze(l, p.i - 1, 1));
      if (p.i < l.stops.length - 1) go(u + 1, l.times[p.i] + this.squeeze(l, p.i, 0));
      for (let k = 0, H = this.hops[u]; k < H.length; k += 2) go(H[k], H[k + 1] * WALK + N[H[k]].l.wait * 0.8 + 12);
    }
    o = { D, V }; this.cache.set(a, o); return o;
  }
  /** こんでいると乗りたくなくなる */
  squeeze(l, i, d) { return Math.max(0, l.flow[i][d] / this.room(l) - 1) * 40; }
  /** 乗り物で行く方法。なければ null */
  trip(a, b) {
    const N = this.nodes; if (!N.length || (a.outside && b.outside)) return null;
    const near = p => { const o = []; for (let i = 0; i < N.length; i++) { const n = N[i]; if (p.outside ? n.out : !n.out) { const d = p.outside ? 0 : dist(n, p); if (d <= n.r) o.push([i, d]); } } return o.sort((x, y) => x[1] - y[1]).slice(0, 5); };
    const A = near(a); if (!A.length) return null;
    const B = near(b); if (!B.length) return null;
    let best = null;
    for (const [i, d] of A) { const F = this.from(i), c = d * WALK + N[i].l.wait * 0.8; for (const [j, e] of B) if (i !== j && F.D[j] < 1e9) { const t = c + F.D[j] + e * WALK; if (!best || t < best.time) best = { time: t, i, j, walk: d + e, ride: F.D[j] + N[i].l.wait }; } }
    return best;
  }
  /** 本当に乗った。何人ぶんかを路線に足し、いちばんこんでいた所のこみぐあいを返す */
  ride(T, w) {
    const F = this.from(T.i), N = this.nodes, seen = new Set(); let v = T.j, top = 0;
    while (v !== T.i) {
      const u = F.V[v]; if (u < 0) break;
      if (N[u].l === N[v].l) { const l = N[u].l, d = N[v].i > N[u].i ? 0 : 1, k = Math.min(N[u].i, N[v].i); l.acc[k][d] += w; top = Math.max(top, l.flow[k][d] / this.room(l)); if (!seen.has(l)) { seen.add(l); l.month += w; } }
      v = u;
    }
    return top;
  }
  /** 駅やバス停の近さ（0〜1）と、駅の近くかどうか。同じ路線図のあいだは、おぼえておく */
  access(l) {
    if (l.tv !== this.version) {
      l.tv = this.version; l.near = 0; l.station = false;
      for (const n of this.nodes) if (!n.out) { const d = dist(n, l), rail = n.l.kind === 'rail'; if (d < n.r) l.near = Math.max(l.near, (1 - d / n.r * 0.7) * (rail ? 1 : 0.6)); if (rail && d < 230) l.station = true; }
    }
    return l.near;
  }
  keep(list = this.lines) { let v = 0; for (const l of list) { const T = TRANSIT[l.kind]; v += l.stops.filter(s => !s.out).length * T.stopKeep + l.n * T.keep * (l.kind === 'rail' ? l.cars : 1) + (l.poly ? (l.poly.len - (l.side ? 400 : 0)) * T.meterKeep : 0); } return v; }
  income() { let v = 0; for (const l of this.lines) v += (l.last ?? l.month) * TRANSIT[l.kind].fare; return v; }
  settle() { for (const l of this.lines) { l.last = l.month; l.month = 0; } }

  // ---------- 目に見える電車 ----------
  step(dt) {
    for (const l of this.lines) if (l.kind === 'rail') {
      const S = l.stops, m = S.length, T = l.trains;
      if (T.length !== l.n) { // 同じくらいの間をあけて走らせる
        T.length = 0; const c = 2 * (m - 1);
        for (let i = 0; i < l.n; i++) { const q = Math.floor(i * c / l.n), back = q >= m - 1, k = back ? c - q : q; T.push({ line: l, k, s: S[k].s, dir: back ? -1 : 1, v: 0, hold: 2 + (i * c / l.n - q) * 9, w: back ? -1 : 1 }); }
      }
      for (const t of T) {
        if (t.hold > 0) { t.hold -= dt; t.v = 0; if (t.hold <= 0) { if (!S[t.k + t.dir]) t.dir = -t.dir; t.k += t.dir; } continue; }
        const goal = S[t.k].s; let rest = Math.abs(goal - t.s);
        let room = rest; for (const o of T) if (o !== t && o.dir === t.dir) { const g = (o.s - t.s) * t.dir; if (g > 0) room = Math.min(room, Math.max(0, g - CAR_L * l.cars - 14)); }
        const v = Math.min(24, Math.sqrt(2 * 2 * room) + 0.15); t.v = v > t.v ? Math.min(v, t.v + 2.2 * dt) : v; if (room < 0.05) t.v = 0;
        const go = Math.min(rest, t.v * dt); t.s += go * Math.sign(goal - t.s); rest -= go;
        t.w += (t.dir - t.w) * Math.min(1, go / 22);
        if (rest < 0.3) { t.s = goal; t.hold = S[t.k].out ? 3 : 6; }
      }
    }
  }
  /** 電車の j 両目の場所 */
  carAt(t, j, o) {
    const l = t.line, s = Math.max(0, Math.min(l.poly.len, t.s + t.dir * (l.cars / 2 - j - 0.5) * CAR_L)); pointAt(l.poly, s, o);
    const w = 1.95 * t.w; o.x += o.dz * w; o.z += -o.dx * w; if (t.dir < 0) { o.dx = -o.dx; o.dz = -o.dz; } o.y = l.y; return o;
  }
  /** 線路の近くか（木をどける時に使う） */
  nearRail(x, z, r) { for (const l of this.rails) for (const p of l.poly.pts) if (Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) return l; return null; }

  // ---------- 保存 ----------
  pack() { const r = v => Math.round(v * 100) / 100; return this.lines.map(l => ({ k: l.kind, name: l.name, c: l.c, n: l.n, cars: l.cars, last: l.last === null ? null : Math.round(l.last), month: Math.round(l.month), peak: r(l.peak), side: l.side, lvl: l.lvl, pts: (l.kind === 'rail' ? l.pts : l.stops).map(p => [r(p.x), r(p.z), l.kind === 'bus' || p.st ? 1 : 0]) })); }
  unpack(list) {
    this.lines = [];
    for (const d of (Array.isArray(list) ? list : []).slice(0, LINES)) {
      if (!d || typeof d !== 'object' || !TRANSIT[d.k] || !Object.hasOwn(TRANSIT, d.k) || !Array.isArray(d.pts)) continue;
      const pts = d.pts.filter(Array.isArray).slice(0, 41).map(p => ({ x: num(p[0], -HALF, HALF, 0), z: num(p[1], -HALF, HALF, 0), st: !!p[2] }));
      const P = d.k === 'bus' ? this.busPlan(pts) : pts.length ? this.railPlan(pts, d.side === 'w' || d.side === 'e' ? d.side : '', num(d.lvl, 0, 2, 0) | 0) : { ok: false };
      if (!P.ok && !(d.k === 'bus' && P.stops.length > 1 && P.stops.every(Boolean) && P.stops[0].e != null)) continue;
      const o = { name: String(d.name || TRANSIT[d.k].name).slice(0, 10), c: num(d.c, 0, COLORS.length - 1, 0) | 0, n: num(d.n, 1, TRANSIT[d.k].max, 1) | 0, cars: [2, 4, 6].includes(d.cars) ? d.cars : 2, last: d.last == null ? null : num(d.last, 0, 1e9, 0), month: num(d.month, 0, 1e9, 0), peak: num(d.peak, 0, 50, 0) };
      if (!P.ok) { o.off = true; P.times = P.stops.slice(1).map(() => 60); P.cycle = 120 * P.times.length; }
      this.add(P, o);
    }
    this.change();
  }
}
