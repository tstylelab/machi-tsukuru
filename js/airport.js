// 空港と飛行機。場所えらび・お客さんの数・音・飛行機の動き（着陸 → ターミナル → 離陸 → 街の上を1周）
import { inMap, isWater, isMountain, heightAt, HALF } from './terrain.js';
import { pointAt } from './roads.js';

export const PORT = { L: 325, V0: -38, V1: 118, cost: 45e8, sea: 1e4, need: 10000, keep: 2.2e7, seats: 1500, max: 16 };
// 行き先。w=乗りたい人の多さ / fee=1人の運賃のうち空港に入るお金 / cost=1日1便を飛ばす、1か月の費用 / need=飛ばせるようになる人口
export const DEST = [
  { k: 'tokyo', name: '東京', time: '約1時間', w: 0.42, fee: 5000, cost: 1e6 },
  { k: 'osaka', name: '大阪', time: '約1時間', w: 0.28, fee: 4500, cost: 0.9e6 },
  { k: 'fukuoka', name: '福岡', time: '約1時間半', w: 0.2, fee: 6500, cost: 1.6e6 },
  { k: 'sapporo', name: '札幌', time: '約2時間', w: 0.24, fee: 7500, cost: 2.2e6 },
  { k: 'okinawa', name: '沖縄', time: '約2時間半', w: 0.28, fee: 8500, cost: 3e6 },
  { k: 'seoul', name: 'ソウル', time: '約2時間半', w: 0.15, fee: 9500, cost: 4e6, need: 15000, sea: true },
  { k: 'taipei', name: '台北', time: '約4時間', w: 0.13, fee: 12000, cost: 6e6, need: 20000, sea: true },
  { k: 'hawaii', name: 'ハワイ', time: '約8時間', w: 0.15, fee: 20000, cost: 1.4e7, need: 30000, sea: true },
];
export const GATES = [-84, -28, 28, 84];       // 飛行機をとめる場所（滑走路にそった向きの位置）
const TAXI = 34, LEN = 36, ROAD_R = 46;        // 誘導路の位置 / 飛行機の長さ / 道とつながるきょり
const num = (v, a, b, d) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d);
let version = 1;

/** 点 [x,y,z,速さ] をなめらかにつないだ道すじ */
function route(P) {
  const p = [], cum = [0];
  for (let i = 0; i + 1 < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(P.length - 1, i + 2)], L = Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
    if (L < 0.01) continue;
    const la = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || L, ld = Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2]) || L, m = Math.max(2, Math.ceil(L / 9));
    // となりの点までのきょりに合わせて曲げる（行きすぎて輪にならないように）
    const t0 = [0, 1, 2].map(k => ((c[k] - b[k]) * la / L + (b[k] - a[k]) * L / la) / (la + L) * L), t1 = [0, 1, 2].map(k => ((c[k] - b[k]) * ld / L + (d[k] - c[k]) * L / ld) / (ld + L) * L);
    for (let j = p.length ? 1 : 0; j <= m; j++) {
      const t = j / m, t2 = t * t, t3 = t2 * t, h = [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, -2 * t3 + 3 * t2, t3 - t2], q = [0, 1, 2].map(k => h[0] * b[k] + h[1] * t0[k] + h[2] * c[k] + h[3] * t1[k]);
      if (b[1] === 0 && c[1] === 0) q[1] = 0;
      q.push(Math.sqrt(b[3] * b[3] * (1 - t) + c[3] * c[3] * t));
      if (p.length) { const o = p[p.length - 1]; cum.push(cum[cum.length - 1] + Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2])); }
      p.push(q);
    }
  }
  return { p, cum, len: cum[cum.length - 1] };
}

export class Airport {
  /** x,z=まん中  r=向き（0〜3。ターミナルが 南・西・北・東） */
  constructor(roads, x, z, r) {
    this.roads = roads; this.x = Math.round(x / 10) * 10; this.z = Math.round(z / 10) * 10; this.r = r & 3;
    this.ux = [1, 0, -1, 0][this.r]; this.uz = [0, 1, 0, -1][this.r];
    this.name = '空港'; this.want = 0; this.y = 0.2;
    this.routes = DEST.map(D => ({ D, n: 0, month: 0, last: null, turn: 0 })); this.share(4); // 空路。n=1日に飛ぶ回数
    this.planes = []; this.busy = null; this.timer = 2; this.count = 0; this.spot = null; this.on = false; this.version = version++;
  }
  /** 1日の便を、乗りたい人の多い国内の行き先から順番に分ける（はじめの空路・昔のセーブ） */
  share(n) { for (const r of this.routes) r.n = 0; for (let i = 0; i < n; i++) { let b = null; for (const r of this.routes) if (!r.D.need && (!b || r.D.w / (r.n + 1) > b.D.w / (b.n + 1))) b = r; b.n++; } }
  get n() { let n = 0; for (const r of this.routes) n += r.n; return n; }
  get last() { let n = null; for (const r of this.routes) if (r.last !== null) n = (n || 0) + r.last; return n; }
  /** 空港の中の位置（u=滑走路の向き、v=ターミナルの向き）→ 街の位置 */
  at(u, v) { return { x: this.x + this.ux * u - this.uz * v, z: this.z + this.uz * u + this.ux * v }; }
  local(x, z) { const a = x - this.x, b = z - this.z; return { u: a * this.ux + b * this.uz, v: -a * this.uz + b * this.ux }; }
  inside(x, z, m = 0) { const p = this.local(x, z); return Math.abs(p.u) < PORT.L + m && p.v > PORT.V0 - m && p.v < PORT.V1 + m; }
  /** この場所に作れる建物の高さ（飛行機の通り道は低くする） */
  roof(x, z) {
    const p = this.local(x, z), a = Math.abs(p.u); if (a < PORT.L || Math.abs(p.v) > 45 + (a - PORT.L) * 0.06 || a > 1100) return 999;
    return 5 + (a - PORT.L) * 0.09;
  }
  /** 飛行機の音のうるささ（満足度が何点下がるか） */
  noise(x, z) {
    const p = this.local(x, z), k = 1 - Math.abs(p.v) / 260, a = Math.abs(p.u) - PORT.L; if (k <= 0) return 0;
    return 24 * k * (a > 0 ? Math.max(0, 1 - a / 650) : 1) * Math.min(1.3, Math.sqrt(this.n / 8));
  }

  // ---------- 場所えらび ----------
  /** ここに作れるか。{ok, reason, cost, sea} */
  check() {
    const S = 13, R = this.roads, P = { ok: false, reason: '', cost: PORT.cost, sea: 0 }, no = t => { P.reason = P.reason || t; };
    let top = 0;
    for (let u = -PORT.L; u <= PORT.L; u += S) for (let v = PORT.V0; v <= PORT.V1; v += S) {
      const { x, z } = this.at(u, v);
      if (!inMap(x, z)) { no('街の外に、はみ出しているよ'); continue; }
      if (R.land && !R.land.owned(x, z)) { no('まだ買っていない土地が入っているよ'); continue; }
      if (isMountain(x, z)) { no('山があるよ。平らな所か、海の上に作ってね'); continue; }
      if (isWater(x, z)) { if (z < 540) no('川はうめられないよ'); P.sea++; } else top = Math.max(top, heightAt(x, z));
    }
    this.y = Math.max(0.2, Math.round((top + 0.1) * 100) / 100);
    P.cost += P.sea * S * S * PORT.sea;
    const p = {};
    for (const e of R.liveEdges()) for (let s = 0; s <= e.len; s += 8) { pointAt(e, s, p); if (this.inside(p.x, p.z, 9)) { no('道があるよ。道のない場所に置いてね'); break; } }
    if (!P.reason) { this.plan(); if (this.clear < 6) no('山が近くて、飛行機が通れないよ'); }
    P.ok = !P.reason; return P;
  }
  /** 着陸と離陸の通り道。山から一番はなれている向きをえらぶ */
  plan() {
    let best = null;
    for (const d of [1, -1]) for (const s of [1, -1]) {
      const A = this.arrive(d, s), D = this.depart(d); let c = 1e9;
      for (const R of [A, D]) for (const q of R.air) { if (Math.abs(q[0]) > HALF + 740 || Math.abs(q[2]) > HALF + 740 || q[1] < 3) continue; const l = this.local(q[0], q[2]); if (Math.abs(l.u) < PORT.L + 20 && Math.abs(l.v) < 60) continue; c = Math.min(c, q[1] - heightAt(q[0], q[2])); }
      if (!best || c > best.c) best = { c, d, s };
    }
    this.clear = best.c; this.d = best.d; this.s = best.s;
  }
  pts(d, L) { return L.map(([u, v, y, w]) => { const p = this.at(u * d, v); return [p.x, y, p.z, w]; }); }
  arrive(d, s, g = 0) {
    const G = g * d, air = this.pts(d, [[-2400, s * 2300, 430, 84], [-1900, s * 1500, 330, 82], [-1720, s * 820, 255, 80], [-1340, s * 230, 155, 74], [-930, 0, 77, 68], [-600, 0, 41, 64], [-230, 0, 0, 58]]);
    const gnd = this.pts(d, [[180, 0, 0, 13], [226, 4, 0, 8], [240, 17, 0, 7], [226, 30, 0, 8], [180, TAXI, 0, 13], [G + 40, TAXI, 0, 11], [G + 20, TAXI, 0, 6], [G + 5, TAXI + 5, 0, 5], [G, TAXI + 18, 0, 4], [G, 68, 0, 1.2]]);
    return { air: route(air).p, all: () => route([...air, ...gnd]) };
  }
  push(g) { const G = g * this.d; return route(this.pts(this.d, [[G, 68, 0, 1.5], [G, TAXI + 18, 0, 3], [G + 5, TAXI + 5, 0, 3], [G + 20, TAXI, 0, 3], [G + 28, TAXI, 0, 1.2]])); }
  depart(d, g = 0) {
    const G = g * d, gnd = this.pts(d, [[G + 28, TAXI, 0, 2], [G - 20, TAXI, 0, 13], [-240, TAXI, 0, 13], [-282, 30, 0, 7], [-296, 17, 0, 6], [-282, 4, 0, 6], [-255, 0, 0, 5]]);
    const air = this.pts(d, [[70, 0, 0, 74], [320, 0, 36, 80], [850, 0, 125, 86]]);
    // 街の上を大きくひとまわりしてから、遠くへ飛んでいく
    const q = this.at(850 * d, 0); let h = Math.atan2(this.uz * d, this.ux * d), y = 125, done = 0;
    const turn = q.x * Math.sin(h) - q.z * Math.cos(h) >= 0 ? 1 : -1; this.turn = turn; // 1=街が右がわに見える
    for (let i = 0; i < 230; i++) {
      const r = Math.hypot(q.x, q.z) || 1, out = done > 5.6; // 5.6ラジアン（ほぼ1周）まわったら、まっすぐ遠くへ
      const goal = out ? h : Math.atan2(q.z, q.x) + turn * (Math.PI / 2 + Math.max(-1.1, Math.min(1.1, (r - 780) / 330)));
      let k = goal - h; k = Math.atan2(Math.sin(k), Math.cos(k)); k = Math.max(-0.115, Math.min(0.115, k)); h += k;
      const t0 = Math.atan2(q.z, q.x); q.x += Math.cos(h) * 40; q.z += Math.sin(h) * 40;
      if (!out && i > 8) { const e = Math.atan2(q.z, q.x) - t0; done += turn * Math.atan2(Math.sin(e), Math.cos(e)); }
      y = Math.min(out ? 520 : 310, y + 4.5); air.push([q.x, y, q.z, 86]);
      if (out && Math.hypot(q.x, q.z) > 3000) break;
    }
    return { air: route(air).p, all: () => route([...gnd, ...air]) };
  }
  /** 入口の近くに、となり町とつながる道があるか */
  link() {
    const p = this.at(0, PORT.V1), was = JSON.stringify(this.spot && [this.spot.x, this.spot.z]);
    let r = null; for (const u of [0, -60, 60, -140, 140, -240, 240]) { const q = this.at(u, PORT.V1), k = this.roads.nearestEdge(q.x, q.z, ROAD_R); if (k && !k.e.fixed) { r = { k, q }; break; } }
    void p;
    this.spot = r ? { x: r.k.x, z: r.k.z, e: r.k.e.id, s: r.k.s, gx: r.q.x, gz: r.q.z, air: true } : null;
    this.on = !!r && this.roads.nodes[r.k.e.a].ok;
    if (was !== JSON.stringify(this.spot && [this.spot.x, this.spot.z])) this.version = version++;
  }

  // ---------- お客さんとお金 ----------
  /** 1か月に、この行き先へ飛行機で行き来したい人の数。住みやすい街には観光客も来る */
  demand(C, r) { return (C.pop * 0.42 + Math.max(0, C.sat - 50) * 90 + C.joyful * 160) * r.D.w; }
  carry(C, r) { return Math.min(this.demand(C, r), r.n * PORT.seats); }
  /** この行き先の、1か月のもうけの予想（空港そのものの費用は入れない） */
  gain(C, r) { return this.carry(C, r) * r.D.fee - r.n * r.D.cost; }
  open(C, r) { return !r.D.need || C.best >= r.D.need; }
  get cap() { return this.n * PORT.seats; }
  hour(C) { this.want = 0; if (this.on) for (const r of this.routes) if (r.n) { const c = this.carry(C, r); this.want += c; r.month += c / 24; } }
  settle() { for (const r of this.routes) { r.last = r.month; r.month = 0; } }
  income() { let v = 0; for (const r of this.routes) v += (r.last ?? 0) * r.D.fee; return v; }
  keep() { let v = PORT.keep; for (const r of this.routes) v += r.n * r.D.cost; return v; }
  /** 観光客のために、ふえるお店の仕事 */
  get tour() { return this.on ? this.want * 0.018 : 0; }
  /** 次に来る飛行機の行き先。便の多い所ほど、よく出てくる */
  next() { const n = this.n; let b = null; for (const r of this.routes) if (r.n) { r.turn += r.n; if (!b || r.turn > b.turn) b = r; } if (b) b.turn -= n; return b ? b.D.name : ''; }

  // ---------- 目に見える飛行機 ----------
  put(st, g) {
    const p = { id: `p${++this.count}`, kind: 'plane', gate: g, st, path: null, s: 0, hold: 0, x: 0, y: 0, z: 0, dx: 1, dz: 0, pitch: 0, bank: 0, v: 0, len: LEN, c: this.count % 5, name: `マチ航空 ${100 + this.count * 3}便`, to: this.next(), gone: false };
    if (st === 'arr') { p.path = this.arrive(this.d, this.s, GATES[g]).all(); this.busy = p; } else { p.path = this.arrive(this.d, this.s, GATES[g]).all(); p.s = p.path.len; p.st = 'gate'; p.hold = 6 + Math.random() * 20; }
    this.place(p); p.bank = 0; this.planes.push(p); return p;
  }
  place(p, dt = 0) {
    const { p: P, cum, len } = p.path, s = Math.max(0, Math.min(len, p.s)); let a = 0, b = cum.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (cum[m] <= s) a = m; else b = m; }
    const A = P[a], B = P[b], t = (s - cum[a]) / (cum[b] - cum[a] || 1), dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2], l = Math.hypot(dx, dz) || 1, back = p.st === 'push' ? -1 : 1;
    p.x = A[0] + dx * t; p.y = A[1] + dy * t; p.z = A[2] + dz * t; p.v = A[3] + (B[3] - A[3]) * t;
    const hx = dx / l * back, hz = dz / l * back, k = dt ? 1 - Math.exp(-dt * 3) : 1, ox = p.dx, oz = p.dz;
    p.dx += (hx - p.dx) * k; p.dz += (hz - p.dz) * k; const n = Math.hypot(p.dx, p.dz) || 1; p.dx /= n; p.dz /= n;
    const flare = p.st === 'arr' && p.y > 0 && p.y < 9 ? 0.07 : 0;
    p.pitch += (Math.atan2(dy, l) + flare - p.pitch) * k;
    const w = dt ? (ox * p.dz - oz * p.dx) / dt : 0; p.bank += ((p.y > 6 ? Math.max(-0.45, Math.min(0.45, w * 4)) : 0) - p.bank) * Math.min(1, k * 0.5);
  }
  step(dt) {
    if (!this.on && !this.planes.length) return;
    this.timer -= dt;
    const free = GATES.map((_, i) => i).filter(i => !this.planes.some(p => p.gate === i)), most = Math.min(4, 1 + Math.ceil(this.n / 4));
    if (this.on && !this.count) for (let i = 0; i < Math.min(2, most); i++) this.put('gate', i * 2);
    else if (this.on && !this.busy && this.timer <= 0 && !this.planes.some(p => p.vip && p.st === 'gate') && free.length > 4 - most) { this.put('arr', free[Math.floor(Math.random() * free.length)]); this.timer = 220 / this.n; }
    for (const p of this.planes) {
      if (p.st === 'gate') {
        p.v = 0; p.hold -= dt; if (p.vip) p.hold = Math.min(p.hold, 5); // 遊ぶ人が乗っている飛行機は、先に出発する
        if (p.hold <= 0 && !this.busy && (p.vip || !this.planes.some(q => q.vip && q.st === 'gate'))) { this.busy = p; p.st = 'push'; p.path = this.push(GATES[p.gate]); p.s = 0; }
        continue;
      }
      p.s += p.v * dt; this.place(p, dt);
      if (p.s < p.path.len) { if (p.st === 'dep' && p.y > 25) { if (this.busy === p) this.busy = null; p.gate = -1; } continue; }
      if (p.st === 'arr') { p.st = 'gate'; p.v = 0; p.hold = 25 + Math.random() * 15; this.busy = null; }
      else if (p.st === 'push') { p.st = 'dep'; p.path = this.depart(this.d, GATES[p.gate]).all(); p.s = 0; }
      else p.gone = true;
    }
    if (this.planes.some(p => p.gone)) this.planes = this.planes.filter(p => !p.gone);
  }

  // ---------- 保存 ----------
  pack() { return { x: this.x, z: this.z, r: this.r, y: this.y, n: this.n, name: this.name, last: this.last === null ? null : Math.round(this.last), ro: Object.fromEntries(this.routes.filter(r => r.n || r.month || r.last).map(r => [r.D.k, [r.n, r.last === null ? null : Math.round(r.last), Math.round(r.month)]])) }; }
  static unpack(roads, d) {
    if (!d || typeof d !== 'object' || !Number.isFinite(d.x) || !Number.isFinite(d.z)) return null;
    const A = new Airport(roads, num(d.x, -HALF, HALF, 0), num(d.z, -HALF, HALF, 0), num(d.r, 0, 3, 0) | 0);
    A.y = num(d.y, 0.2, 1.5, 0.2); A.name = String(d.name || '空港').slice(0, 10);
    const ro = d.ro && typeof d.ro === 'object' ? d.ro : null; let left = PORT.max;
    if (ro) for (const r of A.routes) { const v = Object.hasOwn(ro, r.D.k) && Array.isArray(ro[r.D.k]) ? ro[r.D.k] : [0, null, 0]; r.n = num(v[0], 0, left, 0) | 0; left -= r.n; r.last = v[1] == null ? null : num(v[1], 0, 1e9, 0); r.month = num(v[2], 0, 1e9, 0); }
    if (!A.n) A.share(4);
    if (!ro) { // 空路ができる前のセーブ：便の数と先月のお客さんを、行き先に分ける
      A.share(num(d.n, 1, PORT.max, 4) | 0); const n = A.n; for (const r of A.routes) { r.last = d.last == null ? null : num(d.last, 0, 1e9, 0) * r.n / n; r.month = num(d.month, 0, 1e9, 0) * r.n / n; }
    }
    A.plan(); return A;
  }
}
