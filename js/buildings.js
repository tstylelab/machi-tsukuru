// 土地（lot）と建物。道ぞいに 16m×20m の土地が自動でならぶ
import { inMap, isFlat } from './terrain.js';
import { pointAt, HIGH } from './roads.js';

export const LOT_W = 16, LOT_D = 20, SETBACK = 10; // 道の中心から土地の手前まで10m（大通りに広げてもこわれない）
export const ZONE = { none: 0, home: 1, shop: 2, factory: 3 };
export const ZONE_NAME = ['', '住宅', 'お店', '工場', '施設'];

// 施設。power=電気、water=水、trash=ゴミ（何人ぶんか）、safe=どろぼうをふせぐ、dirty=よごれた空気、happy=まわりの家のうれしさ、r=とどく広さ(m)
/** 移設：お金は新しく建てる時の半分。工事中（ゲームの中の12時間）は動かない */
export const MOVE = { rate: 0.5, hours: 12 };
export const moveCost = f => Math.round(FAC[f].cost * MOVE.rate);
/** 施設が動いているか（故障中と移設の工事中は止まる） */
export const running = l => !l.b.broken && !l.b.move;

export const FAC = {
  wind: { name: '風力発電', kind: '電気', cost: 1.3e8, keep: 8e5, power: 700 },
  solar: { name: '太陽光発電', kind: '電気', cost: 1.8e8, keep: 6e5, power: 1000 },
  fire: { name: '火力発電所', kind: '電気', cost: 5e8, keep: 1.2e7, power: 7000, dirty: 14 },
  gas: { name: '大型火力発電所', kind: '電気', cost: 22e8, keep: 4.5e7, power: 36000, dirty: 30, need: 5000 },
  tower: { name: '給水塔', kind: '水', cost: 0.8e8, keep: 4e5, water: 1500 },
  plant: { name: '浄水場', kind: '水', cost: 6e8, keep: 9e6, water: 16000, wet: true },
  dump: { name: 'ゴミ処理場', kind: 'ゴミ', cost: 0.9e8, keep: 7e5, trash: 2000, dirty: 3 },
  burn: { name: '清掃工場', kind: 'ゴミ', cost: 7e8, keep: 1.1e7, trash: 20000, dirty: 5 },
  engine: { name: '消防署', kind: '安全', cost: 1.2e8, keep: 2.5e6, fire: true },
  koban: { name: '交番', kind: '安全', cost: 0.4e8, keep: 8e5, safe: 1, r: 270 },
  police: { name: '警察署', kind: '安全', cost: 3e8, keep: 6e6, safe: 1, r: 680, need: 3000 },
  school: { name: '小中学校', kind: '学校', cost: 3.5e8, keep: 8e6, pupils: 500, r: 430 },
  uni: { name: '大学', kind: '学校', cost: 18e8, keep: 3e7, uni: true, need: 15000 },
  clinic: { name: '診療所', kind: '病院', cost: 0.9e8, keep: 2.5e6, care: 2500, r: 330 },
  hospital: { name: '総合病院', kind: '病院', cost: 12e8, keep: 3e7, care: 20000, r: 850, need: 5000 },
  park: { name: '公園', kind: 'くらし', cost: 0.25e8, keep: 2e5, happy: 8, r: 130 },
  port: { name: '空港', kind: '空港', cost: 45e8, keep: 2.2e7, need: 10000, port: true },
  shrine: { name: '神社', kind: 'くらし', cost: 0.6e8, keep: 1e5, happy: 6, r: 220 },
};

// 建物の種類。cap＝住める人数 または 働ける人数
export const KIND = {
  1: [
    { name: '一戸建て', cap: 6 },
    { name: 'アパート', cap: 30 },
    { name: 'マンション', cap: 100 },
    { name: 'タワーマンション', cap: 240 },
  ],
  2: [
    { name: 'コンビニ・小さなお店', cap: 8 },
    { name: '商店ビル', cap: 26 },
    { name: 'デパート', cap: 80 },
    { name: 'オフィスビル', cap: 180 },
  ],
  3: [
    { name: '町工場', cap: 14 },
    { name: '工場', cap: 40 },
    { name: '大工場', cap: 100 },
  ],
};

const HC = 48; // 場所さがし用のマス
const key = (x, z) => Math.floor((x + 2000) / HC) * 1000 + Math.floor((z + 2000) / HC);

function corners(l, w = LOT_W / 2, d = LOT_D / 2) {
  const sx = -l.dz, sz = l.dx;
  return [[-w, -d], [w, -d], [w, d], [-w, d]].map(([a, b]) => ({ x: l.x + sx * a + l.dx * b, z: l.z + sz * a + l.dz * b }));
}
function overlap(a, b) {
  const dx = b.x - a.x, dz = b.z - a.z;
  if (dx * dx + dz * dz > 700) return false;
  const w = LOT_W / 2 - 0.3, d = LOT_D / 2 - 0.3;
  for (const [ux, uz] of [[a.dx, a.dz], [-a.dz, a.dx], [b.dx, b.dz], [-b.dz, b.dx]]) {
    const ra = Math.abs(ux * a.dx + uz * a.dz) * d + Math.abs(-ux * a.dz + uz * a.dx) * w;
    const rb = Math.abs(ux * b.dx + uz * b.dz) * d + Math.abs(-ux * b.dz + uz * b.dx) * w;
    if (Math.abs(ux * dx + uz * dz) >= ra + rb) return false;
  }
  return true;
}
/** 線分と土地（長方形）のすきま */
function gap(l, p, q) {
  const w = LOT_W / 2, d = LOT_D / 2;
  const loc = v => ({ u: (v.x - l.x) * -l.dz + (v.z - l.z) * l.dx, v: (v.x - l.x) * l.dx + (v.z - l.z) * l.dz });
  const a = loc(p), b = loc(q);
  let t0 = 0, t1 = 1, inside = true;
  for (const [s, e, h] of [[a.u, b.u, w], [a.v, b.v, d]]) {
    const dd = e - s;
    if (Math.abs(dd) < 1e-9) { if (Math.abs(s) > h) inside = false; continue; }
    let u = (-h - s) / dd, v = (h - s) / dd;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
  }
  if (inside && t0 <= t1) return 0;
  const box = c => Math.hypot(Math.max(0, Math.abs(c.u) - w), Math.max(0, Math.abs(c.v) - d));
  let m = Math.min(box(a), box(b));
  const du = b.u - a.u, dv = b.v - a.v, l2 = du * du + dv * dv || 1e-9;
  for (const [cu, cv] of [[-w, -d], [w, -d], [w, d], [-w, d]]) {
    let f = ((cu - a.u) * du + (cv - a.v) * dv) / l2; f = f < 0 ? 0 : f > 1 ? 1 : f;
    m = Math.min(m, Math.hypot(cu - a.u - du * f, cv - a.v - dv * f));
  }
  return m;
}

export class Lots {
  constructor(roads) { this.roads = roads; this.list = []; this.hash = new Map(); this.version = 0; this.transit = null; }

  _put(l) {
    this.list.push(l); l.alive = true;
    const k = key(l.x, l.z);
    if (!this.hash.has(k)) this.hash.set(k, new Set());
    this.hash.get(k).add(l);
  }
  _drop(l) { l.alive = false; this.hash.get(key(l.x, l.z))?.delete(l); }

  *near(x, z, r) {
    const i0 = Math.floor((x - r + 2000) / HC), i1 = Math.floor((x + r + 2000) / HC);
    const j0 = Math.floor((z - r + 2000) / HC), j1 = Math.floor((z + r + 2000) / HC);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const s = this.hash.get(i * 1000 + j);
      if (s) yield* s;
    }
  }

  clearOfRoads(l, min = SETBACK - 0.4) {
    for (const e of this.roads.liveEdges()) {
      if (l.x < e.x0 - 26 || l.x > e.x1 + 26 || l.z < e.z0 - 26 || l.z > e.z1 + 26) continue;
      for (let i = 1; i < e.pts.length; i++) if (gap(l, e.pts[i - 1], e.pts[i]) < (e.type === HIGH ? 8.7 : min)) return false;
    }
    return true;
  }

  /** 線路の下になる土地か */
  underRail(l, rails = this.transit ? this.transit.rails : []) {
    for (const r of rails) { const P = r.poly.pts; for (let i = 1; i < P.length; i++) if (Math.abs(P[i].x - l.x) < 34 && Math.abs(P[i].z - l.z) < 34 && gap(l, P[i - 1], P[i]) < r.half[i]) return true; }
    return false;
  }
  /** 道が変わったあとの整理。こわれた建物の数を返す */
  sync() {
    const R = this.roads;
    let lost = 0;
    const rails = this.railV !== (this.transit ? this.transit.version : 0); this.railV = this.transit ? this.transit.version : 0;
    const fresh = [...R.liveEdges()].filter(e => e.fresh);
    const nearFresh = l => fresh.some(e => l.x > e.x0 - 30 && l.x < e.x1 + 30 && l.z > e.z0 - 30 && l.z < e.z1 + 30);
    for (const l of this.list) {
      if (!l.alive) continue;
      let keep = true;
      if (!R.edges[l.e]) {
        // 道が分かれた → 同じ場所にある新しい道につなぎ直す
        const D = LOT_D / 2 + SETBACK, r = R.nearestEdge(l.x + l.dx * D, l.z + l.dz * D, 2.5);
        if (r) { l.e = r.e.id; l.s = r.s; } else keep = false;
      }
      if (keep && nearFresh(l) && !this.clearOfRoads(l, SETBACK - 1.2)) keep = false;
      if (keep && rails && this.underRail(l)) keep = false;
      if (keep && R.airport && R.airport.inside(l.x, l.z, 9)) keep = false;
      if (!keep) { if (l.b) lost++; this._drop(l); }
    }
    this.list = this.list.filter(l => l.alive);
    for (const e of fresh) { this._fill(e); e.fresh = false; }
    this.version++;
    return lost;
  }

  /** この道を作ると、なくなる建物 */
  hitBy(P) { const Q = P.poly.pts; return this.list.filter(l => l.b && Q.some((q, i) => i && Math.abs(q.x - l.x) < 45 && Math.abs(q.z - l.z) < 45 && gap(l, Q[i - 1], q) < 8.7)); }

  /** この道を新しく引くと、じゃまになる建物の数（今ある道の上を通る所は数えない） */
  blockers(P) {
    const Q = P.pieces.filter(k => k.pts).map(k => k.pts); if (!Q.length) return 0;
    return this.list.filter(l => l.b && Q.some(q => q.some((p, i) => i && Math.min(p.x, q[i - 1].x) < l.x + 30 && Math.max(p.x, q[i - 1].x) > l.x - 30 && Math.min(p.z, q[i - 1].z) < l.z + 30 && Math.max(p.z, q[i - 1].z) > l.z - 30 && gap(l, q[i - 1], p) < SETBACK - 1.1))).length;
  }

  _fill(e) {
    if (e.fixed || e.type === HIGH) return;
    const D = LOT_D / 2 + SETBACK, p = {};
    for (const side of [1, -1]) {
      let s = LOT_W / 2;
      while (s <= e.len - LOT_W / 2 + 0.01) {
        pointAt(e, s, p);
        // side=1 は進む向きの左がわ
        const nx = p.dz * side, nz = -p.dx * side;
        const l = { x: p.x + nx * D, z: p.z + nz * D, dx: -nx, dz: -nz, e: e.id, s, zone: 0, b: null };
        if (this._fits(l)) { this._put(l); s += LOT_W; } else s += 4;
      }
    }
  }
  _fits(l) {
    for (const o of this.near(l.x, l.z, 28)) if (overlap(l, o)) return false;
    for (const c of [l, ...corners(l)]) if (!inMap(c.x, c.z) || !isFlat(c.x, c.z) || (this.roads.land && !this.roads.land.owned(c.x, c.z))) return false;
    if (this.roads.airport && this.roads.airport.inside(l.x, l.z, 11)) return false;
    return this.clearOfRoads(l) && !this.underRail(l);
  }

  at(x, z) {
    for (const l of this.near(x, z, 14)) {
      const u = (x - l.x) * -l.dz + (z - l.z) * l.dx, v = (x - l.x) * l.dx + (z - l.z) * l.dz;
      if (Math.abs(u) <= LOT_W / 2 && Math.abs(v) <= LOT_D / 2) return l;
    }
    return null;
  }

  /** 丸い筆で区画をぬる。建物がある土地は上書きしない。ぬった数を返す */
  paint(x, z, r, zone) {
    let n = 0;
    for (const l of this.near(x, z, r + 12)) {
      if (Math.hypot(l.x - x, l.z - z) > r + 7 || l.zone === zone) continue;
      if (l.b) continue;
      l.zone = zone; n++;
    }
    if (n) this.version++;
    return n;
  }
  clear(l) { l.b = null; l.zone = 0; l.f = null; this.version++; }
  /** 施設を建てる */
  place(l, f) { l.zone = 4; l.f = f; l.b = newBuilding(0); l.b.build = 1; this.version++; }
  /** 施設を移す。工事が終わるまでは止まる */
  move(a, b) { const f = a.f, s = a.b.seed; this.clear(a); this.place(b, f); b.b.seed = s; b.b.move = MOVE.hours; }
}

export function newBuilding(lv = 0) {
  return { lv, occ: 0, sat: 60, age: 0, build: 0, seed: Math.floor(Math.random() * 997), late: 1, min: 0, empty: 0, dark: false, dry: false, broken: 0, trash: 0, fire: 0, help: 0, vac: false, crush: 1, far: false, open: false, move: 0, load: 0, full: 0, edu: 0, med: 0 };
}
