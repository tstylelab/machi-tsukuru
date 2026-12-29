// 道路網：交差点（nodes）と道（edges）。道はすべて「2次ベジェ曲線」で、まっすぐな道はその特別な場合
import { inMap, isWater, isMountain } from './terrain.js';

// hw=歩道までの半分の幅 / cw=車道の半分の幅 / lanes=中央線から車線までの距離（左側通行）
// v=すいている時の速さ(m/秒) / cap=1時間に通れる台数の目安（片方向） / cost=1mの値段 / keep=1mの毎月の修理代
export const ROAD = [
  { name: 'ふつうの道', hw: 5, cw: 3.1, lanes: [1.55], v: 11, cap: 300, cost: 250000, keep: 2500 },
  { name: '大通り', hw: 9, cw: 6.9, lanes: [1.9, 5.2], v: 16, cap: 1150, cost: 700000, keep: 6000 },
];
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

export function pointAt(poly, s, out = {}) {
  const { pts, cum } = poly;
  let i = 1;
  const n = pts.length - 1;
  while (i < n && cum[i] < s) i++;
  const p = pts[i - 1], q = pts[i], l = cum[i] - cum[i - 1] || 1e-9;
  const f = (s - cum[i - 1]) / l;
  out.dx = (q.x - p.x) / l; out.dz = (q.z - p.z) / l;
  out.x = p.x + (q.x - p.x) * f; out.z = p.z + (q.z - p.z) * f;
  return out;
}

export class Roads {
  constructor() { this.land = null; this.nodes = []; this.edges = []; this.version = 0; }

  *liveEdges() { for (const e of this.edges) if (e) yield e; }

  addNode(x, z, outside = false) {
    const id = this.nodes.length;
    this.nodes.push({ id, x, z, edges: [], outside, r: 0, ok: false, signal: null });
    return id;
  }

  addEdge(a, b, cx, cz, type, opt = {}) {
    const A = this.nodes[a], B = this.nodes[b];
    const straight = !!opt.straight;
    if (straight) { cx = (A.x + B.x) / 2; cz = (A.z + B.z) / 2; }
    const id = this.edges.length;
    const poly = sample(A.x, A.z, cx, cz, B.x, B.z, straight);
    const e = {
      id, a, b, cx, cz, type, straight, fixed: !!opt.fixed, ...poly,
      flow: opt.flow ? opt.flow.slice() : [0, 0], acc: [0, 0], fresh: true,
      x0: Math.min(...poly.pts.map(p => p.x)), x1: Math.max(...poly.pts.map(p => p.x)),
      z0: Math.min(...poly.pts.map(p => p.z)), z1: Math.max(...poly.pts.map(p => p.z)),
      trimA: 0, trimB: 0, water: 0,
      q: [[[], []], [[], []]], pend: [[0, 0], [0, 0]],
    };
    for (let s = 2.5; s < e.len; s += 5) { const p = pointAt(e, s); if (isWater(p.x, p.z)) e.water += 5; }
    this.edges.push(e);
    A.edges.push(id); B.edges.push(id);
    return e;
  }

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
    const n = this.addNode(x, z);
    const c1x = A.x + (e.cx - A.x) * t, c1z = A.z + (e.cz - A.z) * t;
    const c2x = e.cx + (B.x - e.cx) * t, c2z = e.cz + (B.z - e.cz) * t;
    this.removeEdge(id);
    const opt = { straight: e.straight, fixed: e.fixed, flow: e.flow };
    this.addEdge(e.a, n, c1x, c1z, e.type, opt);
    this.addEdge(n, e.b, c2x, c2z, e.type, opt);
    return n;
  }

  nearestNode(x, z, max) {
    let best = null, bd = max;
    for (const n of this.nodes) {
      if (!n.edges.length) continue;
      const d = dist(n.x, n.z, x, z);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }

  nearestEdge(x, z, max) {
    let best = null;
    for (const e of this.liveEdges()) {
      if (x < e.x0 - max || x > e.x1 + max || z < e.z0 - max || z > e.z1 + max) continue;
      const r = nearestOn(e, x, z);
      if (r.d < max && (!best || r.d < best.d)) { best = r; best.e = e; }
    }
    return best;
  }

  /** 大通りが近くにあるか */
  nearBig(x, z, r) {
    for (const e of this.liveEdges()) if (e.type === 1 && x > e.x0 - r && x < e.x1 + r && z > e.z0 - r && z < e.z1 + r && nearestOn(e, x, z).d < r) return true;
    return false;
  }

  /** 道を引く計画。まだ何も変えない。ok=false のときは reason に理由が入る */
  plan(ax, az, bx, bz, curve, type) {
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
      if (isMountain(p.x, p.z)) return fail('山だよ。「山」の道具で平らにすると作れるよ');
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
      if (!n.edges.length || n.id === h0.id || n.id === h1.id) continue;
      const r = nearestOn(poly, n.x, n.z);
      if (r.d < 8 && !near(h0, n.x, n.z, 8) && !near(h1, n.x, n.z, 8)) hits.push({ t: r.t, kind: 'node', id: n.id, x: n.x, z: n.z });
    }
    const nodeHits = hits.concat(h0.kind === 'node' ? h0 : [], h1.kind === 'node' ? h1 : []);
    const x0 = Math.min(...poly.pts.map(p => p.x)), x1 = Math.max(...poly.pts.map(p => p.x));
    const z0 = Math.min(...poly.pts.map(p => p.z)), z1 = Math.max(...poly.pts.map(p => p.z));
    const n1 = poly.pts.length - 1;
    for (const e of this.liveEdges()) {
      if (e.x0 > x1 || e.x1 < x0 || e.z0 > z1 || e.z1 < z0) continue;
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
    let newLen = 0, upLen = 0;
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
        if (up) upLen += pp.len;
        P.pieces.push({ over: true, up, mid });
        continue;
      }
      if (pp.len < 13) return fail('ほかの道に近すぎるよ');
      for (let s = 20; s <= pp.len - 20; s += 6) {
        const p = pointAt(pp, s);
        if (this.nearestEdge(p.x, p.z, 10)) return fail('ほかの道に近すぎるよ');
      }
      newLen += pp.len;
      P.pieces.push({ ctrl });
    }
    if (newLen < 1 && upLen < 1) return fail('もう道があるよ');
    P.newLen = newLen;
    P.cost = Math.round((newLen * R.cost + upLen * (R.cost - ROAD[0].cost)) * (1 + ratio * (BRIDGE - 1)));
    P.ok = true;
    return P;
  }

  commit(P) {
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
  upgradeCost(e) { return Math.round((ROAD[1].cost - ROAD[0].cost) * (e.len + e.water * (BRIDGE - 1))); }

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
        if (es.some(e => e.type === 1) || (es.length >= 4 && es.every(e => e.len >= 95))) {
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
      const node = this.nodes[n], wait = node.signal ? 5 : node.edges.length > 2 ? 1.5 : 0;
      for (const ei of node.edges) {
        const e = this.edges[ei], dir = e.a === n ? 0 : 1;
        push(dir ? e.a : e.b, c + wait + e.len / this.speed(e, dir), f + wait + e.len / ROAD[e.type].v, ei * 2 + dir);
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
