// 目に見える車と歩く人。前の車との間をあけ、赤信号で止まり、こむと本当に列ができる
import { ROAD, pointAt } from './roads.js';
import { newLook } from './people.js';

const CAR_LEN = 4.6, TRUCK_LEN = 7.2, GAP = 1.8, ACC = 3.2, BRAKE = 5;
const CYCLE = 20; // 信号の1周（秒）
const NAMES = ['さとう', 'すずき', 'たかはし', 'たなか', 'いとう', 'わたなべ', 'やまもと', 'なかむら', 'こばやし', 'かとう', 'よしだ', 'やまだ', 'ささき', 'まつもと', 'いのうえ', 'きむら', 'はやし', 'しみず', 'もり', 'いけだ'];
const PAINT = [0xf2f2ee, 0xf2f2ee, 0xd9dcdf, 0x2b2e33, 0x2b2e33, 0x8b9197, 0xb5352e, 0x2f5f9e, 0x5a7f9c, 0xe3c14b, 0x4d7a5b, 0xd98aa0];

export class Traffic {
  constructor(roads, lots) {
    this.roads = roads; this.lots = lots;
    this.cars = []; this.walkers = [];
    this.max = 380; this.maxWalk = 120; this.goal = 0;
    this.time = 0; this.nextId = 1; this.arrived = 0;
  }
  reset() {
    this.cars = []; this.walkers = [];
    for (const e of this.roads.liveEdges()) { e.q = [[[], []], [[], []]]; e.pend = [[0, 0], [0, 0]]; }
  }

  /** 道が変わったとき：なくなった道を通る車を消す */
  roadsChanged() {
    const alive = c => c.path.slice(c.i).every(st => this.roads.edges[st.e]);
    this.cars = this.cars.filter(c => { c.gone = !alive(c); return !c.gone; });
    for (const e of this.roads.liveEdges()) { e.q = [[[], []], [[], []]]; e.pend = [[0, 0], [0, 0]]; }
    for (const c of this.cars) {
      c.jn = null;
      const st = c.path[c.i], e = this.roads.edges[st.e];
      if (e.type === 0) c.lane = 0;
      const { L, a } = this.span(e, st.dir);
      c.s = Math.max(a, Math.min(c.s, L));
      e.q[st.dir][c.lane].push(c);
    }
    for (const e of this.roads.liveEdges()) for (const d of e.q) for (const q of d) q.sort((p, r) => r.s - p.s);
    this.walkers = this.walkers.filter(w => this.roads.edges[w.e]);
  }

  /** 進む向きで見た、道の始まり a と終わり L */
  span(e, dir) { return dir ? { a: e.trimB, L: e.len - e.trimA } : { a: e.trimA, L: e.len - e.trimB }; }

  place(e, dir, s, off, o) {
    pointAt(e, dir ? e.len - s : s, o);
    if (dir) { o.dx = -o.dx; o.dz = -o.dz; }
    // 日本は左側通行：進む向きの左へずらす
    o.x += o.dz * off; o.z += -o.dx * off;
    return o;
  }

  green(n, eid) {
    if (!n.signal) return true;
    const g = n.signal[n.edges.indexOf(eid)], t = (this.time + n.phase) % CYCLE;
    return g === 0 ? t < 8 : t >= 10 && t < 18;
  }
  /** 信号の色 0=赤 1=黄 2=青 */
  light(n, i) {
    const g = n.signal[i], t = (this.time + n.phase) % CYCLE, u = g === 0 ? t : t - 10;
    return u >= 0 && u < 6.5 ? 2 : u >= 6.5 && u < 8 ? 1 : 0;
  }

  spawn(kind, from, to, route) {
    if (this.cars.length >= this.goal) return;
    const st = route.steps[0], e = this.roads.edges[st.e];
    const len = kind === 'truck' ? TRUCK_LEN : CAR_LEN;
    const { a, L } = this.span(e, st.dir);
    let s = from.outside ? a : (st.dir ? e.len - from.s : from.s);
    s = Math.max(a, Math.min(s, L - 0.5));
    const lane = this.pickLane(route.steps, 0);
    const q = e.q[st.dir][lane];
    let i = 0;
    while (i < q.length && q[i].s > s) i++;
    if ((i > 0 && q[i - 1].s - s < len + 4) || (i < q.length && s - q[i].s < len + 6)) return; // すきまがない
    const last = route.steps[route.steps.length - 1], le = this.roads.edges[last.e];
    const sp = this.span(le, last.dir);
    const end = to.outside ? le.len : Math.max(sp.a + 0.5, Math.min(last.dir ? le.len - to.s : to.s, sp.L));
    const c = {
      id: this.nextId++, kind, from, to, path: route.steps, i: 0, s, v: 0, lane, end, len, jn: null, wait: 0,
      color: kind === 'truck' ? [0xf5f5f0, 0x3f79b5, 0xd8d3c4][this.nextId % 3] : PAINT[Math.floor(Math.random() * PAINT.length)],
      name: NAMES[Math.floor(Math.random() * NAMES.length)], x: 0, z: 0, dx: 1, dz: 0,
    };
    this.place(e, st.dir, s, ROAD[e.type].lanes[lane], c);
    q.splice(i, 0, c);
    this.cars.push(c);
  }

  /** 右に曲がる前は中央よりの車線、左に曲がる前は歩道よりの車線 */
  pickLane(path, i) {
    const e = this.roads.edges[path[i].e];
    if (e.type === 0) return 0;
    const nx = path[i + 1];
    if (nx) {
      const p = this.place(e, path[i].dir, e.len, 0, {}), q = this.place(this.roads.edges[nx.e], nx.dir, 0, 0, {});
      const turn = p.dx * q.dz - p.dz * q.dx; // ＋なら右に曲がる
      if (turn > 0.5) return 0;
      if (turn < -0.5) return 1;
    }
    return e.q[path[i].dir][0].length <= e.q[path[i].dir][1].length ? 0 : 1;
  }

  update(dt) {
    let left = Math.min(dt, 0.6);
    while (left > 0) { const h = Math.min(left, 0.1); this.step(h); left -= h; }
  }

  step(dt) {
    this.time += dt;
    const R = this.roads;
    for (const e of R.liveEdges()) for (const dir of [0, 1]) for (const lane of [0, 1]) {
      const q = e.q[dir][lane];
      if (!q.length) continue;
      const vmax = R.speed(e, dir) * 1.15, L = this.span(e, dir).L, off = ROAD[e.type].lanes[lane];
      const node = R.nodes[dir ? e.a : e.b];
      for (let i = 0; i < q.length; i++) {
        const c = q[i], lead = i > 0 ? q[i - 1] : null, final = c.i === c.path.length - 1;
        let room = 1e9;
        if (lead) room = lead.s - lead.len - c.s - GAP;
        let nx = null;
        if (!final) {
          nx = c.nx && c.nx.i === c.i ? c.nx : (c.nx = { i: c.i, e: R.edges[c.path[c.i + 1].e], dir: c.path[c.i + 1].dir, lane: this.pickLane(c.path, c.i + 1) });
          const rest = L - c.s;
          if (rest < 40 && !(this.green(node, e.id) && this.hasRoom(nx, c.len)) && c.wait < 25) room = Math.min(room, rest - 0.6);
        }
        const v = room <= 0 ? 0 : Math.min(vmax, Math.sqrt(2 * BRAKE * room));
        c.v = v > c.v ? Math.min(v, c.v + ACC * dt) : Math.max(v, c.v - BRAKE * 2.2 * dt);
        c.wait = c.v < 0.3 ? c.wait + dt : 0;
        c.s += c.v * dt;
        if (c.wait > 150) { c.gone = true; q.splice(i--, 1); continue; } // 長く動けない車は、あきらめて帰る
        if (final && c.s >= c.end) { c.gone = true; this.arrived++; q.splice(i--, 1); continue; }
        if (!final && c.s >= L) { q.splice(i--, 1); this.enter(c, e, dir, off, nx); continue; }
        this.place(e, dir, c.s, off, c);
      }
    }
    let gone = false;
    for (const c of this.cars) {
      if (c.gone) { gone = true; continue; }
      const j = c.jn;
      if (!j) continue;
      c.v = Math.min(Math.max(c.v, 2) + ACC * dt, 8);
      j.s += c.v * dt;
      if (j.s >= j.len) {
        const { e, dir, lane } = j.nx, q = e.q[dir][lane];
        e.pend[dir][lane]--;
        c.jn = null; c.i++; c.lane = lane; c.s = this.span(e, dir).a;
        let k = q.length;
        while (k > 0 && q[k - 1].s < c.s) k--;
        q.splice(k, 0, c);
        this.place(e, dir, c.s, ROAD[e.type].lanes[lane], c);
        continue;
      }
      const t = j.s / j.len, u = 1 - t;
      c.x = u * u * j.ax + 2 * u * t * j.cx + t * t * j.bx;
      c.z = u * u * j.az + 2 * u * t * j.cz + t * t * j.bz;
      const dx = u * (j.cx - j.ax) + t * (j.bx - j.cx), dz = u * (j.cz - j.az) + t * (j.bz - j.cz), l = Math.hypot(dx, dz) || 1;
      c.dx = dx / l; c.dz = dz / l;
    }
    if (gone) this.cars = this.cars.filter(c => !c.gone);
    this.walk(dt);
  }

  hasRoom(nx, len) {
    const q = nx.e.q[nx.dir][nx.lane], a = this.span(nx.e, nx.dir).a;
    const back = q.length ? q[q.length - 1].s - q[q.length - 1].len : 1e9;
    return back - a > (nx.e.pend[nx.dir][nx.lane]) * (CAR_LEN + GAP) + 1.5;
  }

  enter(c, e, dir, off, nx) {
    const p = this.place(e, dir, this.span(e, dir).L, off, {});
    const q = this.place(nx.e, nx.dir, this.span(nx.e, nx.dir).a, ROAD[nx.e.type].lanes[nx.lane], {});
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    // 入口と出口の向きが交わる点を、曲がりの中心にする
    const den = p.dx * q.dz - p.dz * q.dx;
    let cx = (p.x + q.x) / 2, cz = (p.z + q.z) / 2;
    if (Math.abs(den) > 0.15) {
      const t = ((q.x - p.x) * q.dz - (q.z - p.z) * q.dx) / den;
      if (t > 0 && t < d * 1.5) { cx = p.x + p.dx * t; cz = p.z + p.dz * t; }
    }
    c.jn = { nx, ax: p.x, az: p.z, bx: q.x, bz: q.z, cx, cz, s: 0, len: Math.max(0.1, (Math.hypot(cx - p.x, cz - p.z) + Math.hypot(q.x - cx, q.z - cz) + d) / 2) };
    nx.e.pend[nx.dir][nx.lane]++;
  }

  /** 画面に出す車の数。「本当にその道にいるはずの台数」をもとに決める（多すぎると街じゅうが動けなくなる） */
  tuneCars() {
    let real = 0, lane = 0;
    for (const e of this.roads.liveEdges()) for (const d of [0, 1]) {
      real += e.flow[d] / 3600 * e.len / this.roads.speed(e, d);
      lane += (e.len - e.trimA - e.trimB) * (e.type ? 2 : 1);
    }
    this.goal = Math.round(Math.min(this.max, 8 + real * 6, lane / 30));
  }

  // ---- 歩く人 ----
  addWalker() {
    const L = this.lots.list;
    if (!L.length) return;
    const l = L[Math.floor(Math.random() * L.length)];
    if (!l.b || l.b.build < 1) return;
    const e = this.roads.edges[l.e];
    if (!e) return;
    this.walkers.push({
      e: e.id, s: l.s, way: Math.random() < 0.5 ? 1 : -1, side: Math.random() < 0.5 ? 1 : -1, v: 1.1 + Math.random() * 0.6,
      left: 60 + Math.random() * 200, t: Math.random() * 6, color: [0xc94f4f, 0x3f6fb0, 0xf0ede4, 0x4a4f57, 0x7fa36b, 0xe0a63c, 0x8a6bb0][Math.floor(Math.random() * 7)], x: 0, z: 0, dx: 1, dz: 0, to: null,
      look: newLook(), name: NAMES[Math.floor(Math.random() * NAMES.length)], home: l.zone === 1 ? l : null, sat: (l.zone === 1 ? l.b.sat : 60) + Math.random() * 14 - 7,
    });
  }
  walk(dt) {
    let dead = false;
    for (const w of this.walkers) {
      w.t += dt; w.left -= dt;
      if (w.left < 0) { w.gone = dead = true; continue; }
      const e = this.roads.edges[w.e];
      if (w.to) {
        const dx = w.to.x - w.x, dz = w.to.z - w.z, d = Math.hypot(dx, dz), st = w.v * dt;
        if (d <= st) w.to = null; else { w.x += dx / d * st; w.z += dz / d * st; w.dx = dx / d; w.dz = dz / d; continue; }
      }
      w.s += w.v * w.way * dt;
      const a = e.trimA + 1, b = e.len - e.trimB - 1;
      if (w.s <= a || w.s >= b) {
        const n = this.roads.nodes[w.s <= a ? e.a : e.b];
        const ne = this.roads.edges[n.edges[Math.floor(Math.random() * n.edges.length)]];
        w.e = ne.id; w.way = ne.a === n.id ? 1 : -1;
        w.s = w.way > 0 ? ne.trimA + 1.1 : ne.len - ne.trimB - 1.1;
        if (ne.len - ne.trimA - ne.trimB < 4) { w.gone = dead = true; continue; }
        const p = this.sidewalk(ne, w, {});
        w.to = { x: p.x, z: p.z };
        continue;
      }
      this.sidewalk(e, w, w);
      if (w.way < 0) { w.dx = -w.dx; w.dz = -w.dz; }
    }
    if (dead) this.walkers = this.walkers.filter(w => !w.gone);
  }
  sidewalk(e, w, o) {
    pointAt(e, w.s, o);
    const off = (ROAD[e.type].hw - 0.95) * w.side;
    o.x += o.dz * off; o.z += -o.dx * off;
    return o;
  }
  /** 人口と時間に合わせて、歩く人の数をととのえる */
  tuneWalkers(pop, hour) {
    const day = hour >= 7 && hour <= 20 ? 1 : 0.25;
    const goal = Math.min(this.maxWalk, pop * 0.12 * day);
    for (let i = 0; i < 6 && this.walkers.length < goal; i++) this.addWalker();
  }
}
