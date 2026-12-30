// 街の保存。この端末のブラウザの中だけに保存する（ネットには送らない）
import { newBuilding, FAC } from './buildings.js';
import { HIST } from './sim.js';
import { HIGH, BIG } from './roads.js';
import { Land } from './land.js';
import { ground, setGround } from './terrain.js';
import { Airport } from './airport.js';
import { newId } from './album.js';

const KEY = n => `machi-slot-${n}`;
const r1 = v => Math.round(v * 100) / 100;

export function pack(W) {
  const { roads: R, lots: L, city: C } = W, map = new Map(), nodes = [];
  for (const n of R.nodes) if (n.edges.length) { map.set(n.id, nodes.length); nodes.push([r1(n.x), r1(n.z), n.outside ? 1 : 0, ...(n.hi ? [n.lvl + 1] : [])]); }
  const edges = [...R.liveEdges()].map(e => [map.get(e.a), map.get(e.b), r1(e.cx), r1(e.cz), e.type, e.straight ? 1 : 0, e.fixed ? 1 : 0, r1(e.flow[0]), r1(e.flow[1]), ...(e.type === HIGH ? [e.lvl] : [])]);
  const lots = L.list.map(l => {
    const a = [r1(l.x), r1(l.z), Math.round(l.dx * 1e4) / 1e4, Math.round(l.dz * 1e4) / 1e4, l.zone];
    if (l.zone === 4) { a.push(l.f, l.b.seed, l.b.broken); if (l.b.move) a.push(l.b.move); }
    else if (l.b) a.push(l.b.lv, r1(l.b.occ), r1(l.b.sat), l.b.age, r1(l.b.build), l.b.seed, r1(l.b.late), r1(l.b.min));
    if (l.zone !== 4 && l.b && (l.b.trash || l.b.vac || l.b.fire)) a.push(Math.round(l.b.trash), l.b.vac ? 1 : 0, l.b.fire, Math.min(99, l.b.help));
    return a;
  });
  return {
    app: 'machi', v: 8, at: Date.now(), nodes, edges, lots,
    city: { name: C.name, money: Math.round(C.money), loan: C.loan, tax: C.tax, month: C.month, hour: C.hour, best: C.best, goal: C.goal, last: C.last, pop: C.pop, clean: C.clean, grace: C.grace, grace2: C.grace2, grace3: C.grace3, hist: C.hist, wish: C.wishes.pack(), aid: C.aid, shot: C.shot, snap: C.snap, toll: Math.round(C.toll), tollLast: C.tollLast === null ? null : Math.round(C.tollLast), transit: W.transit.pack(), port: R.airport ? R.airport.pack() : null, areas: C.areas.map(a => ({ name: a.name, x: r1(a.x), z: r1(a.z) })), land: R.land.list(), cuts: [...ground.cuts], fills: [...ground.fills] },
    cam: { ...W.view.want },
  };
}

/** 保存データから街を元にもどす。形がおかしいデータなら例外を出す */
export function unpack(W, d) {
  if (!d || d.app !== 'machi' || !Array.isArray(d.nodes) || !Array.isArray(d.edges) || !Array.isArray(d.lots) || !d.city) throw new Error('このゲームの保存データではありません');
  const { roads: R, lots: L, city: C } = W;
  const num = (v, a, b, def) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : def);
  setGround(Array.isArray(d.city.cuts) ? d.city.cuts : [], Array.isArray(d.city.fills) ? d.city.fills : []); // 開拓した山と、うめた海
  R.nodes = []; R.edges = [];
  for (const n of d.nodes) R.addNode(num(n[0], -1600, 1600, 0), num(n[1], -1600, 1600, 0), !!n[2], (num(n[3], 0, 3, 0) | 0) - 1);
  for (const e of d.edges) {
    if (!R.nodes[e[0]] || !R.nodes[e[1]] || e[0] === e[1]) continue;
    const o = R.addEdge(e[0], e[1], num(e[2], -3000, 3000, 0), num(e[3], -3000, 3000, 0), e[4] === HIGH || e[4] === BIG ? e[4] : e[4] ? 1 : 0, { lvl: num(e[9], 0, 2, 0) | 0, straight: !!e[5], fixed: !!e[6], flow: [num(e[7], 0, 1e6, 0), num(e[8], 0, 1e6, 0)] });
    o.fresh = false;
  }
  R.refresh();
  R.airport = Airport.unpack(R, d.city.port); if (R.airport) R.airport.link();
  L.list = []; L.hash.clear();
  for (const a of d.lots) {
    const l = { x: num(a[0], -1100, 1100, 0), z: num(a[1], -1100, 1100, 0), dx: num(a[2], -1, 1, 0), dz: num(a[3], -1, 1, 1), e: -1, s: 0, zone: num(a[4], 0, 4, 0) | 0, b: null };
    const fac = l.zone === 4;
    if (fac && !Object.hasOwn(FAC, a[5])) l.zone = 0;
    const r = R.nearestEdge(l.x + l.dx * 20, l.z + l.dz * 20, 3);
    if (!r) continue;
    l.e = r.e.id; l.s = r.s;
    if (fac && l.zone) { l.f = a[5]; l.b = newBuilding(0); l.b.build = 1; l.b.seed = num(a[6], 0, 997, 1) | 0; l.b.broken = num(a[7], 0, 24, 0) | 0; l.b.move = num(a[8], 0, 24, 0) | 0; }
    else if (l.zone && a.length > 5) {
      l.b = newBuilding(num(a[5], 0, l.zone === 3 ? 2 : 3, 0) | 0);
      l.b.occ = num(a[6], 0, 300, 0); l.b.sat = num(a[7], 0, 100, 60); l.b.age = num(a[8], 0, 1e9, 0); l.b.build = num(a[9], 0, 1, 1); l.b.seed = num(a[10], 0, 997, 1) | 0; l.b.late = num(a[11], 0, 20, 1); l.b.min = num(a[12], 0, 999, 0);
      l.b.trash = num(a[13], 0, 100, 0); l.b.vac = !!a[14] && l.zone < 3; l.b.fire = num(a[15], 0, 20, 0) | 0; l.b.help = num(a[16], 0, 99, 99) | 0;
    }
    L._put(l);
  }
  // 買った土地。前の版の街は、使っている土地を全部持っていることにする
  const c0 = d.city;
  if (Array.isArray(c0.land)) R.land = new Land(c0.land.filter(k => Number.isInteger(k) && k >= 0 && k < 25));
  else {
    R.land = new Land();
    for (const l of L.list) if (l.zone) R.land.own[R.land.index(l.x, l.z)] = 1;
    for (const e of R.liveEdges()) if (!e.fixed && !(e.z0 === 0 && e.z1 === 0 && e.x0 >= 800)) for (const p of e.pts) R.land.own[R.land.index(p.x, p.z)] = 1;
  }
  for (const l of L.list) if (!l.zone && !R.land.owned(l.x, l.z)) L._drop(l);
  L.list = L.list.filter(l => l.alive);
  L.version++;
  const c = d.city, tax = c.tax || {};
  C.name = String(c.name || 'あたらしい街').slice(0, 14);
  C.money = num(c.money, -1e13, 1e14, 0); C.loan = num(c.loan, 0, 1e13, 0);
  C.tax = { home: num(tax.home, 0, 30, 9), shop: num(tax.shop, 0, 30, 9), factory: num(tax.factory, 0, 30, 9) };
  C.month = num(c.month, 0, 1e6, 0) | 0; C.hour = num(c.hour, 0, 23, 7) | 0; C.best = num(c.best, 0, 1e7, 0); C.goal = num(c.goal, 1, 9, 1) | 0; C.last = c.last || null;
  C.clean = !!c.clean; C.grace = d.v >= 2 ? num(c.grace, 0, 1e6, 0) : C.month + 12;
  C.grace2 = d.v >= 3 ? num(c.grace2, 0, 1e6, 0) : C.month + 12;
  C.grace3 = d.v >= 5 ? num(c.grace3, 0, 1e6, 0) : C.month + 12; C.ill = [];
  C.hist = (Array.isArray(c.hist) ? c.hist : []).filter(a => Array.isArray(a) && a.length === 4 && a.every(Number.isFinite)).slice(-HIST);
  C.areas = (Array.isArray(c.areas) ? c.areas : []).filter(a => a && typeof a === 'object').slice(0, 30).map(a => ({ name: String(a.name || '').slice(0, 10) || '地区', x: num(a.x, -1000, 1000, 0), z: num(a.z, -1000, 1000, 0) }));
  C.toll = num(c.toll, 0, 1e9, 0); C.tollLast = Number.isFinite(c.tollLast) ? num(c.tollLast, 0, 1e9, 0) : null;
  C.wishes.unpack(c.wish); C.was = {};
  C.aid = typeof c.aid === 'string' && /^[a-z0-9]{8,30}$/.test(c.aid) ? c.aid : newId(); // アルバムの番号
  C.shot = c.shot && typeof c.shot === 'object' ? { x: num(c.shot.x, -1000, 1000, 0), z: num(c.shot.z, -1000, 1000, 0) } : null;
  C.snap = Array.isArray(c.snap) ? c.snap.filter(k => typeof k === 'string' && k.length < 8).slice(-400) : [];
  C.air.fill(0);
  W.transit.unpack(c.transit); L.railV = W.transit.version;
  C.scan();
  if (d.cam) for (const k of ['x', 'z', 'dist', 'yaw', 'tilt']) if (Number.isFinite(d.cam[k])) W.view.want[k] = W.view.cam[k] = d.cam[k];
}

export function save(W, slot) {
  try { localStorage.setItem(KEY(slot), JSON.stringify(pack(W))); return true; } catch (e) { console.warn('保存できませんでした', e); return false; }
}
export function load(slot) {
  try { const t = localStorage.getItem(KEY(slot)); return t ? JSON.parse(t) : null; } catch { return null; }
}
export function erase(slot) { localStorage.removeItem(KEY(slot)); }

/** ファイルに書き出す（ほかの端末へ移す時や、ひかえを残す時に使う）。アルバムの写真も入れる */
export function exportFile(W) {
  const a = document.createElement('a'), d = new Date();
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ ...pack(W), album: W.album.pack() })], { type: 'application/json' }));
  a.download = `街_${W.city.name.replace(/[\\/:*?"<>|]/g, '')}_${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
