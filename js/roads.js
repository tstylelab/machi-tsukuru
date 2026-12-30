// 道路網：交差点（nodes）と道（edges）。道はすべて「2次ベジェ曲線」で、まっすぐな道はその特別な場合
import { inMap, isWater, isMountain, heightAt, HALF, OUT } from './terrain.js';

// hw=歩道までの半分の幅 / cw=車道の半分の幅 / lanes=中央線から車線までの距離（左側通行）
// v=すいている時の速さ(m/秒) / cap=1時間に通れる台数の目安（片方向） / cost=1mの値段 / keep=1mの毎月の修理代
export const ROAD = [
  { name: 'ふつうの道', hw: 5, cw: 3.1, lanes: [1.55], v: 11, cap: 300, cost: 250000, keep: 2500 },
  { name: '大通り', hw: 9, cw: 6.9, lanes: [1.9, 5.2], v: 16, cap: 1150, cost: 700000, keep: 6000 },
  { name: '高速道路', hw: 8.2, cw: 7.5, lanes: [2.1, 5.4], v: 27, cap: 2600, cost: 1300000, keep: 9000, need: 3000 },
  // 大通りと同じ幅（hw）のまま、歩道と車線を細くして片側3車線にした道。幅を変えないので、まわりの建物はなくならない
  { name: '6車線の大通り', hw: 9, cw: 7.75, lanes: [1.55, 4, 6.45], v: 18, cap: 1800, cost: 1100000, keep: 8500, walk: 0.65 },
];
export const BIG = 3;                         // 6車線の大通りの番号
export const HIGH = 2;                        // 高速道路の番号。柱の上を通り、ふつうの道とは「坂」でつながる
export const HIGH_Y = 8.4, HIGH_UP = 6.8;     // 高速道路の高さ。ほかの高速道路や線路と交わる時は、もう1段上（電車の線路と同じ高さのきまり）
const FLAT = 14, RISE = 8.5, UNDER = 5.6;    // 坂の前の平らな所 / 1m登るのに必要な長さ / 下を車が通れる高さ
const TUNNEL = 1.8, LINK = 6;                 // トンネルは値段が1.8倍 / 高速道路に入る時の、料金所の手間（秒）
export const BRIDGE = 4; // 橋は値段が4倍

const dist = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

function bez(ax, az, cx, cz, bx, bz, t) {
  const u = 1 - t;
  return { x: u * u * ax + 2 * u * t * cx + t * t * bx, z: u * u * az + 2 * u * t * cz + t * t * bz };
}
function sample(ax, az, cx, cz, bx, bz, straight) {
  const approx = (dist(ax, az, cx, cz) + dist(cx, cz, bx, bz) + dist(ax, az, bx, bz)) / 2;
  const n = straight ? 1 : Math.max(4, Math.ceil(approx / 7));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(bez(ax, az, cx, cz, bx, bz, i / n));
  const cum = [0];
  for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + dist(pts[i].x, pts[i].z, pts[i - 1].x, pts[i - 1].z));
  return { pts, cum, len: cum[n] };
}

/** 折れ線に一番近い点。t は曲線のパラメータ、s は始点からの距離 */
function nearestOn(poly, x, z) {
  let best = { d: 1e9 };
  const n = poly.pts.length - 1;
  for (let i = 0; i < n; i++) {
    const p = poly.pts[i], q = poly.pts[i + 1];
    const dx = q.x - p.x, dz = q.z - p.z, l2 = dx * dx + dz * dz || 1e-9;
    let f = ((x - p.x) * dx + (z - p.z) * dz) / l2;
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    const X = p.x + dx * f, Z = p.z + dz * f, d = dist(x, z, X, Z);
    if (d < best.d) best = { d, x: X, z: Z, t: (i + f) / n, s: poly.cum[i] + (poly.cum[i + 1] - poly.cum[i]) * f };
  }
  return best;
}

/** 高速道路の高さ。両はしの高さ a・b から、坂で高さ h まで登る */
function deck(a, b, h, len, s) {
  const la = Math.abs(h - a) * RISE, lb = Math.abs(h - b) * RISE, S = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  if (la && s < FLAT + la) return a + (h - a) * S((s - FLAT) / la);
  if (lb && s > len - FLAT - lb) return b + (h - b) * S((len - FLAT - s) / lb);
  return h;
}
const slope = (a, h) => (a === h ? 0 : FLAT + Math.abs(h - a) * RISE); // 坂に必要な長さ

export function pointAt(poly, s, out = {}) {
  const { pts, cum } = poly;
  let i = 1;
  const n = pts.length - 1;
  while (i < n && cum[i] < s) i++;
  const p = pts[i - 1], q = pts[i], l = cum[i] - cum[i - 1] || 1e-9;
  const f = (s - cum[i - 1]) / l;
  out.dx = (q.x - p.x) / l; out.dz = (q.z - p.z) / l;
  out.x = p.x + (q.x - p.x) * f; out.z = p.z + (q.z - p.z) * f;
  if (p.y === undefined) out.y = out.dy = 0; else { out.y = p.y + (q.y - p.y) * f; out.dy = (q.y - p.y) / l; }
  return out;
}

export class Roads {
  constructor() { this.land = null; this.nodes = []; this.edges = []; this.version = 0; }

  *liveEdges() { for (const e of this.edges) if (e) yield e; }

  /** lvl=高速道路の高さの段（0〜2）。地面にある時は -1 */
  addNode(x, z, outside = false, lvl = -1) {
    const id = this.nodes.length;
    this.nodes.push({ id, x, z, edges: [], outside, r: 0, ok: false, signal: null, lvl, hi: lvl >= 0, y: lvl >= 0 ? HIGH_Y + lvl * HIGH_UP : 0 });
    return id;
  }

  addEdge(a, b, cx, cz, type, opt = {}) {
    const A = this.nodes[a], B = this.nodes[b];
    const straight = !!opt.straight;
    if (straight) { cx = (A.x + B.x) / 2; cz = (A.z + B.z) / 2; }
    const id = this.edges.length;
    const high = type === HIGH, lvl = high ? opt.lvl || 0 : 0;
    const poly = sample(A.x, A.z, cx, cz, B.x, B.z, straight && !high);
    if (high) poly.pts.forEach((p, i) => { p.y = deck(A.y, B.y, HIGH_Y + lvl * HIGH_UP, poly.len, poly.cum[i]); });
    const e = {
      id, a, b, cx, cz, type, straight, fixed: !!opt.fixed, ...poly,
      flow: opt.flow ? opt.flow.slice() : [0, 0], acc: [0, 0], fresh: true,
      x0: Math.min(...poly.pts.map(p => p.x)), x1: Math.max(...poly.pts.map(p => p.x)),
      z0: Math.min(...poly.pts.map(p => p.z)), z1: Math.max(...poly.pts.map(p => p.z)),
      trimA: 0, trimB: 0, water: 0, lvl,
      q: [[[], [], []], [[], [], []]], pend: [[0, 0, 0], [0, 0, 0]],
    };
    if (!high) this.wet(e);
    this.edges.push(e);
    A.edges.push(id); B.edges.push(id);
    return e;
  }

  /** 道の、水の上（橋）の長さを数える */
  wet(e) { e.water = 0; for (let s = 2.5; s < e.len; s += 5) { const p = pointAt(e, s); if (isWater(p.x, p.z)) e.water += 5; } }
  /** 山や海の形が変わった時に呼ぶ。橋の下がうまった道は、ふつうの道になる */
  reground() { for (const e of this.liveEdges()) { e.fresh = true; if (e.type !== HIGH) this.wet(e); } this.version++; }

  /** まだ買っていない土地を通る道（となり町からの道のつづき）。修理代はかからず、こわせない */
  beyond(e) { if (!this.land) return false; const p = pointAt(e, e.len / 2); return !this.land.owned(p.x, p.z); }

  removeEdge(id) {
    const e = this.edges[id];
    if (!e) return;
    this.edges[id] = null;
    e.dead = true;
    for (const n of [e.a, e.b]) {
      const N = this.nodes[n];
      N.edges = N.edges.filter(i => i !== id);
    }
    for (const o of this.liveEdges())
      if (o.x0 < e.x1 + 60 && o.x1 > e.x0 - 60 && o.z0 < e.z1 + 60 && o.z1 > e.z0 - 60) o.fresh = true;
  }

  splitEdge(id, t, x, z) {
    const e = this.edges[id], A = this.nodes[e.a], B = this.nodes[e.b];
    const n = this.addNode(x, z, false, e.type === HIGH ? e.lvl : -1);
    const c1x = A.x + (e.cx - A.x) * t, c1z = A.z + (e.cz - A.z) * t;
    const c2x = e.cx + (B.x - e.cx) * t, c2z = e.cz + (B.z - e.cz) * t;
    this.removeEdge(id);
    const opt = { straight: e.straight, fixed: e.fixed, flow: e.flow, lvl: e.lvl };
    this.addEdge(e.a, n, c1x, c1z, e.type, opt);
    this.addEdge(n, e.b, c2x, c2z, e.type, opt);
    return n;
  }

  /** 一番近い交差点。hi=true の時は、高速道路の上だけをさがす（ふだんは地面の道だけ） */
  nearestNode(x, z, max, hi = false) {
    let best = null, bd = max;
    for (const n of this.nodes) {
      if (!n.edges.length || n.hi !== hi) continue;
      const d = dist(n.x, n.z, x, z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  nearestEdge(x, z, max, hi = false) {
    let best = null;
    for (const e of this.liveEdges()) {
      if ((e.type === HIGH) !== hi || x < e.x0 - max || x > e.x1 + max || z < e.z0 - max || z > e.z1 + max) continue;
      const r = nearestOn(e, x, z);
      if (r.d < max && (!best || r.d < best.d)) { best = r; best.e = e; }
    }
    return best;
  }

  /** 近くの高速道路。y=その場所の高さ。トンネルの中は buried=true */
  nearestHigh(x, z, max) {
    const r = this.nearestEdge(x, z, max, true); if (!r) return null;
    r.y = pointAt(r.e, r.s).y; r.buried = heightAt(r.x, r.z) > r.y + 5; return r;
  }
  /** 高さ y の線が、高速道路にぶつかるか（線路を作る時に使う） */
  hitsHigh(pts, y, half = 5) {
    for (const e of this.liveEdges()) if (e.type === HIGH) for (const p of e.pts) if (Math.abs(p.y - y) < 6.2) for (const q of pts) if (Math.abs(p.x - q.x) < half + 9 && Math.abs(p.z - q.z) < half + 9 && dist(p.x, p.z, q.x, q.z) < half + 9) return true;
    return false;
  }
  get hasHigh() { for (const e of this.liveEdges()) if (e.type === HIGH) return true; return false; }
  /** つながっている高速道路ぜんたいの、出入口の数（ふつうの道とつながる所と、となり町） */
  exits(e) {
    const seen = new Set([e.id]), at = new Set(), st = [e];
    while (st.length) { const k = st.pop(); for (const i of [k.a, k.b]) { const n = this.nodes[i]; if (n.outside || (!n.hi && n.edges.some(j => this.edges[j].type !== HIGH))) at.add(i); for (const j of n.edges) if (!seen.has(j) && this.edges[j].type === HIGH) { seen.add(j); st.push(this.edges[j]); } } }
    return at.size;
  }

  /** 高速道路を引く計画。ふつうの道の上で終わると、そこまで坂でおりる。東西のはしまで引くと、となり町につながる */
  planHigh(ax, az, bx, bz, curve, link) {
    const P = { ok: false, reason: '', cost: 0, len: 0, ax, az, bx, bz, straight: !curve, type: HIGH, hits: [], lvl: 0 }, fail = r => { P.reason = r; return P; };
    const end = (x, z) => {
      const n = this.nearestNode(x, z, 16, true); if (n) return n.outside ? { bad: 'もう、となり町につながっているよ' } : { kind: 'node', id: n.id, x: n.x, z: n.z, y: n.y, join: true };
      const r = this.nearestEdge(x, z, 13, true);
      if (r) {
        const e = r.e, H = HIGH_Y + e.lvl * HIGH_UP, a = this.nodes[e.a], b = this.nodes[e.b];
        if (e.fixed) return { bad: 'となり町の道には、つなげないよ' };
        for (const [k, s] of [[a, r.s], [b, e.len - r.s]]) if (k.hi && s < 40) return { kind: 'node', id: k.id, x: k.x, z: k.z, y: k.y, join: true };
        if (r.s < slope(a.y, H) + 4 || r.s > e.len - slope(b.y, H) - 4) return { bad: '坂のとちゅうには、つなげないよ' };
        return { kind: 'high', on: e.id, x: r.x, z: r.z, y: H, lvl: e.lvl, join: true };
      }
      if (Math.abs(x) >= HALF - 45) return { kind: 'out', x: Math.sign(x) * HALF, z, y: null };
      if (link) {
        const g = this.nearestNode(x, z, 12); if (g && !g.outside) return { kind: 'node', id: g.id, x: g.x, z: g.z, y: 0, ground: true };
        const e = this.nearestEdge(x, z, 9); if (e && !e.e.fixed) return { kind: 'edge', x: e.x, z: e.z, y: 0, ground: true };
      }
      return { kind: 'new', x, z, y: null };
    };
    const A = end(ax, az), B = end(bx, bz);
    P.poly = sample(ax, az, curve ? curve.x : (ax + bx) / 2, curve ? curve.z : (az + bz) / 2, bx, bz, false);
    if (A.bad || B.bad) return fail(A.bad || B.bad);
    ax = P.ax = A.x; az = P.az = A.z; bx = P.bx = B.x; bz = P.bz = B.z; P.hits = [A, B];
    const cx = P.cx = curve ? curve.x : (ax + bx) / 2, cz = P.cz = curve ? curve.z : (az + bz) / 2, L = P.poly = sample(ax, az, cx, cz, bx, bz, false); P.len = L.len;
    if (L.len < 40) return fail('もう少し長く引いてね');
    for (let i = 2; i < L.pts.length; i++) {
      const p = L.pts[i - 2], q = L.pts[i - 1], r = L.pts[i], a = Math.atan2(r.z - q.z, r.x - q.x) - Math.atan2(q.z - p.z, q.x - p.x);
      if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) / dist(q.x, q.z, r.x, r.z) > 0.022) return fail('カーブが急すぎるよ。高速道路は、ゆるやかに曲げてね');
    }
    const S = []; for (let s = 0; ; s = Math.min(L.len, s + 5)) { S.push(Object.assign(pointAt(L, s), { s })); if (s >= L.len) break; }
    for (const p of S) {
      if (!inMap(p.x, p.z)) return fail('ここは街の外だよ');
      if (this.land && !this.land.owned(p.x, p.z)) return fail('まだ買っていない土地だよ');
      if (this.airport && this.airport.inside(p.x, p.z, 10)) return fail('ここは空港だよ');
    }
    const joint = [A, B].filter(h => h.join), near = [A, B].filter(h => h.ground), ext = [];
    for (const h of [A, B]) if (h.kind === 'out') for (let x = HALF + 10; x < OUT; x += 10) ext.push({ x: Math.sign(h.x) * x, z: h.z, s: -1 });
    // ぶつからない高さを、下の段からさがす
    let why = '';
    for (const lvl of [0, 1, 2]) {
      const H = HIGH_Y + lvl * HIGH_UP, ya = A.y ?? H, yb = B.y ?? H, bad = (() => {
        if (slope(ya, H) + slope(yb, H) + 4 > L.len) return `短すぎるよ。坂のために、${Math.ceil((slope(ya, H) + slope(yb, H) + 4) / 10) * 10}mより長く引いてね`;
        for (const p of S) p.y = deck(ya, yb, H, L.len, p.s); for (const p of ext) p.y = H;
        for (const p of S) {
          if (this.airport && this.airport.roof(p.x, p.z) < p.y + 5) return '飛行機の通り道だよ。もっとはなしてね';
          if (p.y >= UNDER) continue;
          if (isMountain(p.x, p.z)) return '坂の場所に山があるよ';
          if (near.some(h => dist(h.x, h.z, p.x, p.z) < 34)) continue;
          const e = this.nearestEdge(p.x, p.z, 18); if (e && e.d < ROAD[HIGH].hw + ROAD[e.e.type].hw) return 'ほかの道にぶつかって、坂を作れないよ。つなぐ道に、まっすぐ向かうように引いてね';
        }
        const all = S.concat(ext);
        for (const e of this.liveEdges()) if (e.type === HIGH) for (const q of e.pts) for (const p of all) {
          if (Math.abs(p.x - q.x) > 17.5 || Math.abs(p.z - q.z) > 17.5 || Math.abs(p.y - q.y) >= 6.2 || dist(p.x, p.z, q.x, q.z) > 17.5) continue;
          if (joint.some(h => (h.kind === 'high' ? h.on === e.id : h.id === e.a || h.id === e.b) && dist(h.x, h.z, p.x, p.z) < 42)) continue;
          if (near.some(h => h.id !== undefined && (h.id === e.a || h.id === e.b) && dist(h.x, h.z, p.x, p.z) < 34)) continue;
          return 'ほかの高速道路に近すぎるよ。もっとはなすか、角度をつけてね';
        }
        if (this.rails) for (const l of this.rails()) for (const q of l.poly.pts) if (Math.abs(q.x) < HALF + 100 || ext.length) for (const p of all) if (Math.abs(l.y - p.y) < 6.2 && Math.abs(p.x - q.x) < 17 && Math.abs(p.z - q.z) < 17 && dist(p.x, p.z, q.x, q.z) < 17) return '線路にぶつかるよ';
        return '';
      })();
      if (!bad) { P.lvl = lvl; P.ok = true; break; }
      why = why || bad;
    }
    const H = HIGH_Y + P.lvl * HIGH_UP; L.pts.forEach((p, i) => { p.y = deck(A.y ?? H, B.y ?? H, H, L.len, L.cum[i]); });
    if (!P.ok) return fail(why);
    P.tunnel = S.filter(p => heightAt(p.x, p.z) > p.y + 5).length * 5; P.out = A.kind === 'out' || B.kind === 'out';
    P.ground = near.length; P.join = joint.length; P.newLen = L.len;
    P.cost = Math.round((L.len + Math.min(P.tunnel, L.len) * (TUNNEL - 1)) * ROAD[HIGH].cost);
    return P;
  }
  commitHigh(P) {
    const put = h => {
      if (h.kind === 'node') return h.id;
      if (h.kind === 'high') { const r = this.nearestEdge(h.x, h.z, 6, true); return this.splitEdge(r.e.id, r.t, h.x, h.z); }
      if (h.kind === 'edge') { const n = this.nearestNode(h.x, h.z, 5); if (n) return n.id; const r = this.nearestEdge(h.x, h.z, 6); return this.splitEdge(r.e.id, r.t, h.x, h.z); }
      const n = this.addNode(h.x, h.z, false, P.lvl);
      if (h.kind === 'out') this.addEdge(this.addNode(Math.sign(h.x) * OUT, h.z, true, P.lvl), n, 0, 0, HIGH, { straight: true, fixed: true, lvl: P.lvl });
      return n;
    }, a = put(P.hits[0]), b = put(P.hits[1]);
    const e = a !== b ? this.addEdge(a, b, P.cx, P.cz, HIGH, { straight: P.straight, lvl: P.lvl }) : null;
    this.refresh(); return e;
  }
  /** 高速道路をこわしたあと、となり町がわの切れはしも片づける */
  tidyHigh() {
    const end = n => !this.nodes[n].outside && this.nodes[n].edges.length < 2;
    for (let go = true; go;) { go = false; for (const e of [...this.liveEdges()]) if (e.type === HIGH && (e.fixed || this.beyond(e)) && (end(e.a) || end(e.b))) { this.removeEdge(e.id); go = true; } }
  }

  /** 大通りが近くにあるか */
  nearBig(x, z, r) {
    for (const e of this.liveEdges()) if ((e.type === 1 || e.type === BIG) && x > e.x0 - r && x < e.x1 + r && z > e.z0 - r && z < e.z1 + r && nearestOn(e, x, z).d < r) return true;
    return false;
  }

  /** 道を引く計画。まだ何も変えない。ok=false のときは reason に理由が入る */
  plan(ax, az, bx, bz, curve, type, link = true) {
    if (type === HIGH) return this.planHigh(ax, az, bx, bz, curve, link);
    const straight = !curve;
    const cx = curve ? curve.x : (ax + bx) / 2, cz = curve ? curve.z : (az + bz) / 2;
    const poly = sample(ax, az, cx, cz, bx, bz, straight);
    const P = { ok: false, reason: '', cost: 0, len: poly.len, poly, ax, az, bx, bz, cx, cz, straight, type, hits: [] };
    const fail = r => { P.reason = r; return P; };
    if (poly.len < 16) return fail('もう少し長く引いてね');
    // カーブのきつさ
    for (let i = 2; i < poly.pts.length; i++) {
      const p = poly.pts[i - 2], q = poly.pts[i - 1], r = poly.pts[i];
      let a = Math.atan2(r.z - q.z, r.x - q.x) - Math.atan2(q.z - p.z, q.x - p.x);
      a = Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
      if (a > 0.5) return fail('カーブが急すぎるよ');
    }
    let water = 0;
    for (let s = 0; s <= poly.len; s += 5) {
      const p = pointAt(poly, Math.min(s, poly.len));
      if (!inMap(p.x, p.z)) return fail('ここは街の外だよ');
      if (this.land && !this.land.owned(p.x, p.z)) return fail('まだ買っていない土地だよ');
      if (this.airport && this.airport.inside(p.x, p.z, 8)) return fail('ここは空港だよ');
      if (isMountain(p.x, p.z)) return fail('山だよ。「山・海」の道具で平らにすると作れるよ');
      if (isWater(p.x, p.z)) water += 5;
    }
    water = Math.min(water, poly.len);
    P.water = water;

    // 今ある道との交わりをさがす
    let hits = [];
    const endHit = (x, z, t) => {
      const n = this.nearestNode(x, z, 8);
      if (n) return { t, kind: 'node', id: n.id, x: n.x, z: n.z };
      const e = this.nearestEdge(x, z, 6);
      if (e) return { t, kind: 'edge', x: e.x, z: e.z };
      return { t, kind: 'new', x, z };
    };
    const h0 = endHit(ax, az, 0), h1 = endHit(bx, bz, 1);
    const near = (h, x, z, d) => dist(h.x, h.z, x, z) < d;
    for (const n of this.nodes) {
      if (n.hi || !n.edges.length || n.id === h0.id || n.id === h1.id) continue;
      const r = nearestOn(poly, n.x, n.z);
      if (r.d < 8 && !near(h0, n.x, n.z, 8) && !near(h1, n.x, n.z, 8)) hits.push({ t: r.t, kind: 'node', id: n.id, x: n.x, z: n.z });
    }
    const nodeHits = hits.concat(h0.kind === 'node' ? h0 : [], h1.kind === 'node' ? h1 : []);
    const x0 = Math.min(...poly.pts.map(p => p.x)), x1 = Math.max(...poly.pts.map(p => p.x));
    const z0 = Math.min(...poly.pts.map(p => p.z)), z1 = Math.max(...poly.pts.map(p => p.z));
    const n1 = poly.pts.length - 1;
    // 高速道路の下はくぐれるけれど、坂の低い所は通れない
    for (const e of this.liveEdges()) if (e.type === HIGH && e.x0 < x1 + 20 && e.x1 > x0 - 20 && e.z0 < z1 + 20 && e.z1 > z0 - 20) for (const q of e.pts) if (q.y < UNDER) {
      const r = nearestOn(poly, q.x, q.z); if (r.d > ROAD[HIGH].hw + ROAD[type].hw) continue;
      if ([e.a, e.b].some(i => !this.nodes[i].hi && dist(this.nodes[i].x, this.nodes[i].z, q.x, q.z) < 34)) continue;
      return fail('高速道路の坂に、ぶつかるよ');
    }
    for (const e of this.liveEdges()) {
      if (e.type === HIGH || e.x0 > x1 || e.x1 < x0 || e.z0 > z1 || e.z1 < z0) continue;
      const n2 = e.pts.length - 1;
      for (let i = 0; i < n1; i++) {
        const p = poly.pts[i], q = poly.pts[i + 1];
        for (let j = 0; j < n2; j++) {
          const u = e.pts[j], v = e.pts[j + 1];
          const rx = q.x - p.x, rz = q.z - p.z, sx = v.x - u.x, sz = v.z - u.z;
          const den = rx * sz - rz * sx;
          if (Math.abs(den) < 1e-6) continue;
          const f = ((u.x - p.x) * sz - (u.z - p.z) * sx) / den;
          const g = ((u.x - p.x) * rz - (u.z - p.z) * rx) / den;
          if (f < 0 || f > 1 || g < 0 || g > 1) continue;
          const x = p.x + rx * f, z = p.z + rz * f;
          if (nodeHits.some(h => near(h, x, z, 12)) || near(h0, x, z, 8) || near(h1, x, z, 8)) continue;
          if (hits.some(h => near(h, x, z, 3))) continue;
          // 交わる場所が、今ある交差点のすぐ近くなら、その交差点につなぐ
          const nn = [this.nodes[e.a], this.nodes[e.b]].find(n => dist(n.x, n.z, x, z) < 12);
          if (nn && !hits.some(h => h.id === nn.id) && nn.id !== h0.id && nn.id !== h1.id) {
            const o = { t: (i + f) / n1, kind: 'node', id: nn.id, x: nn.x, z: nn.z };
            hits.push(o); nodeHits.push(o);
          } else if (!nn) hits.push({ t: (i + f) / n1, kind: 'edge', x, z });
        }
      }
    }
    hits.sort((p, q) => p.t - q.t);
    hits = [h0, ...hits, h1];
    P.hits = hits;

    // 区間ごとに調べる（今ある道と重なる区間は、作らずにそのまま使う）
    const R = ROAD[type], ratio = water / poly.len;
    P.pieces = [];
    let newLen = 0, upLen = 0, upCost = 0;
    for (let i = 0; i + 1 < hits.length; i++) {
      const A = hits[i], B = hits[i + 1];
      if (A.kind === 'node' && B.kind === 'node' && A.id === B.id) { P.pieces.push({ skip: true }); continue; }
      const u = A.t, v = B.t;
      const ctrl = {
        x: (1 - u) * (1 - v) * ax + ((1 - u) * v + (1 - v) * u) * cx + u * v * bx,
        z: (1 - u) * (1 - v) * az + ((1 - u) * v + (1 - v) * u) * cz + u * v * bz,
      };
      const pp = sample(A.x, A.z, ctrl.x, ctrl.z, B.x, B.z, straight);
      const mid = pointAt(pp, pp.len / 2), q1 = pointAt(pp, pp.len / 4), q3 = pointAt(pp, pp.len * 3 / 4);
      const on = this.nearestEdge(mid.x, mid.z, 5);
      if (on && this.nearestEdge(q1.x, q1.z, 5) && this.nearestEdge(q3.x, q3.z, 5)) {
        const up = on.e.type < type && !on.e.fixed;
        if (up) { upLen += pp.len; upCost += pp.len * (R.cost - ROAD[on.e.type].cost); }
        P.pieces.push({ over: true, up, mid });
        continue;
      }
      if (pp.len < 13) return fail('ほかの道に近すぎるよ');
      for (let s = 20; s <= pp.len - 20; s += 6) {
        const p = pointAt(pp, s);
        if (this.nearestEdge(p.x, p.z, 10)) return fail('ほかの道に近すぎるよ');
      }
      newLen += pp.len;
      P.pieces.push({ ctrl, pts: pp.pts });
    }
    if (newLen < 1 && upLen < 1) return fail('もう道があるよ');
    P.newLen = newLen;
    P.cost = Math.round((newLen * R.cost + upCost) * (1 + ratio * (BRIDGE - 1)));
    P.ok = true;
    return P;
  }

  commit(P) {
    if (P.type === HIGH) return this.commitHigh(P);
    const ids = P.hits.map(h => {
      if (h.kind === 'node') return h.id;
      const n = this.nearestNode(h.x, h.z, 5);
      if (n) return n.id;
      const e = h.kind === 'edge' && this.nearestEdge(h.x, h.z, 6);
      return e ? this.splitEdge(e.e.id, e.t, h.x, h.z) : this.addNode(h.x, h.z);
    });
    P.pieces.forEach((pc, i) => {
      if (pc.skip || ids[i] === ids[i + 1]) return;
      if (pc.over) {
        if (pc.up) { const on = this.nearestEdge(pc.mid.x, pc.mid.z, 5); if (on) this.setType(on.e, P.type); }
        return;
      }
      this.addEdge(ids[i], ids[i + 1], pc.ctrl.x, pc.ctrl.z, P.type, { straight: P.straight });
    });
    this.refresh();
  }

  setType(e, type) { e.type = type; }
  upgradeCost(e, type = 1) { return Math.round((ROAD[type].cost - ROAD[e.type].cost) * (e.len + e.water * (BRIDGE - 1))); }

  /** 交差点の大きさ・信号・「外の町とつながっているか」を計算し直す */
  refresh() {
    this.version++;
    for (const n of this.nodes) {
      n.ok = false; n.signal = null;
      const es = n.edges.map(i => this.edges[i]);
      const hw = es.length ? Math.max(...es.map(e => ROAD[e.type].hw)) : 0;
      if (es.length < 2) { n.r = 0; continue; }
      const ang = es.map(e => this.dirFrom(e, n.id));
      if (es.length === 2) {
        const bend = Math.PI - Math.abs(Math.atan2(Math.sin(ang[0] - ang[1]), Math.cos(ang[0] - ang[1])));
        n.r = bend < 0.03 && es[0].type === es[1].type ? 0 : Math.min(18, hw * Math.tan(Math.min(bend, 2.4) / 2) + 1.5);
      } else {
        n.r = hw + 3.5;
        // 信号は大通りの交差点と、広い間かくの十字路だけ（多すぎると車が進めない）
        if (n.hi) continue; // 高速道路の合流には、信号がない
        if (es.some(e => e.type >= 1) || (es.length >= 4 && es.every(e => e.len >= 95))) {
          // 向かい合う道を同じ組にして、交互に青にする
          n.signal = es.map((e, i) => {
            const d = Math.abs(Math.atan2(Math.sin(2 * (ang[i] - ang[0])), Math.cos(2 * (ang[i] - ang[0]))));
            return d < Math.PI / 2 ? 0 : 1;
          });
          if (n.signal.every(g => g === 0)) n.signal[n.signal.length - 1] = 1;
          n.phase = (n.id * 7.3) % 20;
        }
      }
    }
    for (const e of this.liveEdges()) {
      e.trimA = Math.min(this.nodes[e.a].r, e.len * 0.42);
      e.trimB = Math.min(this.nodes[e.b].r, e.len * 0.42);
    }
    const st = this.nodes.filter(n => n.outside && n.edges.length).map(n => n.id);
    st.forEach(i => { this.nodes[i].ok = true; });
    while (st.length) {
      for (const ei of this.nodes[st.pop()].edges) {
        const e = this.edges[ei];
        for (const o of [e.a, e.b]) if (!this.nodes[o].ok) { this.nodes[o].ok = true; st.push(o); }
      }
    }
  }

  /** 交差点 n から見た、道 e の向き（ラジアン） */
  dirFrom(e, n) {
    const p = e.a === n ? pointAt(e, 0) : pointAt(e, e.len);
    return e.a === n ? Math.atan2(p.dz, p.dx) : Math.atan2(-p.dz, -p.dx);
  }

  /** こみぐあい（0=すいている、1=いっぱい） */
  load(e, dir) { return e.flow[dir] / ROAD[e.type].cap; }
  speed(e, dir) {
    const x = this.load(e, dir), v = ROAD[e.type].v;
    return Math.max(1.1, v / (1 + 1.6 * x * x * x));
  }

  /** 一番早く着く道をさがす（ダイクストラ法）。from/to は {e:道の番号, s:位置} か {node} */
  route(from, to) {
    const N = this.nodes.length;
    if (!this._d || this._d.length < N) {
      const cap = N + 256;
      this._d = new Float64Array(cap); this._f = new Float64Array(cap); this._from = new Int32Array(cap); this._seen = new Int32Array(cap); this._gen = 0;
    }
    const D = this._d, F = this._f, via = this._from, seen = this._seen, g = ++this._gen;
    const heap = [];
    const push = (n, c, f, v) => {
      if (seen[n] === g && D[n] <= c) return;
      seen[n] = g; D[n] = c; F[n] = f; via[n] = v;
      let i = heap.length; heap.push([c, n]);
      while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; const t = heap[p]; heap[p] = heap[i]; heap[i] = t; i = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last; let i = 0;
        for (;;) {
          let l = i * 2 + 1; if (l >= heap.length) break;
          if (l + 1 < heap.length && heap[l + 1][0] < heap[l][0]) l++;
          if (heap[i][0] <= heap[l][0]) break;
          const t = heap[l]; heap[l] = heap[i]; heap[i] = t; i = l;
        }
      }
      return top;
    };
    const E1 = from.e != null ? this.edges[from.e] : null, E2 = to.e != null ? this.edges[to.e] : null;
    if ((from.e != null && !E1) || (to.e != null && !E2)) return null;
    let best = Infinity, bestF = 0, end = -1, endDir = 0;
    if (E1 && E1 === E2) {
      const dir = to.s >= from.s ? 0 : 1, l = Math.abs(to.s - from.s);
      return { steps: [{ e: E1.id, dir }], time: l / this.speed(E1, dir), free: l / ROAD[E1.type].v };
    }
    if (E1) {
      const v = ROAD[E1.type].v;
      push(E1.b, (E1.len - from.s) / this.speed(E1, 0), (E1.len - from.s) / v, -(E1.id * 2) - 2);
      push(E1.a, from.s / this.speed(E1, 1), from.s / v, -(E1.id * 2 + 1) - 2);
    } else push(from.node, 0, 0, -1);
    while (heap.length) {
      const [c, n] = pop();
      if (c > D[n]) continue;
      if (c >= best) break;
      const f = F[n];
      if (E2) {
        if (n === E2.a) { const t = c + to.s / this.speed(E2, 0); if (t < best) { best = t; bestF = f + to.s / ROAD[E2.type].v; end = n; endDir = 0; } }
        if (n === E2.b) { const t = c + (E2.len - to.s) / this.speed(E2, 1); if (t < best) { best = t; bestF = f + (E2.len - to.s) / ROAD[E2.type].v; end = n; endDir = 1; } }
      } else if (n === to.node) { best = c; bestF = f; end = n; break; }
      const node = this.nodes[n], wait = node.signal ? 5 : node.hi ? 0 : node.edges.length > 2 ? 1.5 : 0;
      for (const ei of node.edges) {
        const e = this.edges[ei], dir = e.a === n ? 0 : 1, w = e.type === HIGH && !node.hi ? wait + LINK : wait;
        push(dir ? e.a : e.b, c + w + e.len / this.speed(e, dir), f + w + e.len / ROAD[e.type].v, ei * 2 + dir);
      }
    }
    if (end < 0) return null;
    const steps = [];
    let n = end;
    for (;;) {
      const v = via[n];
      if (v === -1) break;
      const k = v < 0 ? -(v + 2) : v, e = this.edges[k >> 1], dir = k & 1;
      steps.push({ e: e.id, dir });
      if (v < 0) break;
      n = dir ? e.b : e.a;
    }
    steps.reverse();
    if (E2) steps.push({ e: E2.id, dir: endDir });
    return { steps, time: best, free: bestF };
  }
}
