// 目に見える車と歩く人。前の車との間をあけ、赤信号で止まり、こむと本当に列ができる
import { ROAD, HIGH, pointAt } from './roads.js';
import { newLook } from './people.js';

const CAR_LEN = 4.6, TRUCK_LEN = 7.2, GAP = 1.8, ACC = 3.2, BRAKE = 5;
const CYCLE = 20; // 信号の1周（秒）
export const NAMES = ['さとう', 'すずき', 'たかはし', 'たなか', 'いとう', 'わたなべ', 'やまもと', 'なかむら', 'こばやし', 'かとう', 'よしだ', 'やまだ', 'ささき', 'まつもと', 'いのうえ', 'きむら', 'はやし', 'しみず', 'もり', 'いけだ'];
const PAINT = [0xf2f2ee, 0xf2f2ee, 0xd9dcdf, 0x2b2e33, 0x2b2e33, 0x8b9197, 0xb5352e, 0x2f5f9e, 0x5a7f9c, 0xe3c14b, 0x4d7a5b, 0xd98aa0];

export class Traffic {
  constructor(roads, lots) {
    this.roads = roads; this.lots = lots;
    this.cars = []; this.walkers = []; this.special = []; this.transit = null;
    this.max = 380; this.maxWalk = 120; this.goal = 0;
    this.time = 0; this.nextId = 1; this.arrived = 0;
  }
  /** 道の車線をからにする（一番多い道で片側3車線） */
  empty() { for (const e of this.roads.liveEdges()) { e.q = [[[], [], []], [[], [], []]]; e.pend = [[0, 0, 0], [0, 0, 0]]; } }
  reset() {
    this.cars = []; this.walkers = []; this.special = [];
    this.empty();
  }

  /** 道が変わったとき：なくなった道を通る車を消す */
  roadsChanged() {
    const alive = c => c.path.slice(c.i).every(st => this.roads.edges[st.e]);
    this.cars = this.cars.filter(c => { c.gone = !alive(c); return !c.gone; });
    this.empty();
    for (const c of this.cars) {
      c.jn = null;
      const st = c.path[c.i], e = this.roads.edges[st.e];
      c.lane = Math.min(c.lane, ROAD[e.type].lanes.length - 1);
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
    if (dir) { o.dx = -o.dx; o.dz = -o.dz; o.dy = -o.dy; }
    o.pitch = Math.atan(o.dy); // 高速道路の坂では、車もかたむく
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
    if (this.cars.length >= this.goal && kind !== 'dust') return;
    if (kind === 'dust' && this.cars.filter(c => c.kind === 'dust').length >= 6) return;
    const st = route.steps[0], e = this.roads.edges[st.e];
    const len = kind === 'truck' || kind === 'dust' ? TRUCK_LEN : CAR_LEN;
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
      color: kind === 'dust' ? 0x4fa8c9 : kind === 'truck' ? [0xf5f5f0, 0x3f79b5, 0xd8d3c4][this.nextId % 3] : PAINT[Math.floor(Math.random() * PAINT.length)],
      name: NAMES[Math.floor(Math.random() * NAMES.length)], x: 0, z: 0, dx: 1, dz: 0,
    };
    this.place(e, st.dir, s, ROAD[e.type].lanes[lane], c);
    q.splice(i, 0, c);
    this.cars.push(c);
  }

  /** バスを1台走らせる。始めのバス停に、すきまがない時は false */
  addBus(l) {
    const st = l.steps[0], e = this.roads.edges[st.e], S = l.stops[0]; if (!e) return false;
    const { a, L } = this.span(e, st.dir), s = Math.max(a, Math.min(st.dir ? e.len - S.s : S.s, L - 0.5)), lane = this.pickLane(l.steps, 0), q = e.q[st.dir][lane], len = 9;
    let i = 0; while (i < q.length && q[i].s > s) i++;
    if ((i > 0 && q[i - 1].s - s < len + 4) || (i < q.length && s - q[i].s < len + 6)) return false;
    const le = this.roads.edges[l.steps[l.steps.length - 1].e], ls = this.span(le, l.steps[l.steps.length - 1].dir), end = l.stopAt[l.stopAt.length - 1].s;
    const c = { id: this.nextId++, kind: 'bus', line: l, stopAt: l.stopAt, k: 1, hold: 0, from: S, to: S, path: l.steps, i: 0, s, v: 0, lane, end: Math.max(ls.a + 0.5, Math.min(end, ls.L)), len, jn: null, wait: 0, color: 0xffffff, name: l.name, x: 0, z: 0, dx: 1, dz: 0 };
    this.place(e, st.dir, s, ROAD[e.type].lanes[lane], c); q.splice(i, 0, c); this.cars.push(c); return true;
  }
  /** 路線ごとに、決めた台数のバスを、間をあけて走らせる */
  tuneBuses(dt) {
    if (!this.transit) return;
    const n = new Map(); for (const c of this.cars) if (c.kind === 'bus') { if (!this.transit.lines.includes(c.line) || c.line.off) c.stop = true; else { const v = (n.get(c.line) || 0) + 1; n.set(c.line, v); if (v > c.line.n) c.stop = true; } }
    if (this.cars.some(c => c.stop)) { for (const e of this.roads.liveEdges()) for (const d of e.q) for (let k = 0; k < d.length; k++) if (d[k].some(c => c.stop && !c.jn)) d[k] = d[k].filter(c => !c.stop); this.cars = this.cars.filter(c => { if (c.stop && !c.jn) { c.gone = true; return false; } return true; }); }
    for (const l of this.transit.lines) if (l.kind === 'bus' && !l.off) { l.gapT = (l.gapT || 0) - dt; if ((n.get(l) || 0) < l.n && l.gapT <= 0 && this.addBus(l)) l.gapT = l.cycle / l.n * 0.8; }
  }
  /** 消防車・パトカー・救急車。サイレンを鳴らして、道のまん中を進む */
  send(kind, from, to, route, T) {
    if (kind === 'amb') this.special = this.special.filter(p => p.kind !== 'amb' || p.to !== from); // むかえに来た救急車が、そのまま病院へ走る
    const pts = []; route.steps.forEach((st, i) => { const e = this.roads.edges[st.e], n = route.steps.length, S = d => (st.dir ? e.len - d : d); const a = i ? 0 : S(from.s), b = i === n - 1 ? S(to.s) : e.len; for (let s = a; ; s = Math.min(b, s + 6)) { const p = pointAt(e, S(s)); pts.push({ x: p.x, z: p.z, y: p.y }); if (s >= b) break; } });
    const P = pts.filter((p, i) => !i || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.05); if (P.length < 2) return;
    const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z));
    this.special.push({ kind, to, poly: { pts: P, cum, len: cum[cum.length - 1] }, t: 0, T: Math.max(1, T), x: P[0].x, z: P[0].z, dx: 1, dz: 0 }); if (this.special.length > 12) this.special.shift();
  }

  /** 右に曲がる前は中央よりの車線、左に曲がる前は歩道よりの車線 */
  pickLane(path, i) {
    const e = this.roads.edges[path[i].e];
    const n = ROAD[e.type].lanes.length; if (n === 1) return 0;
    const nx = path[i + 1];
    if (nx) {
      const p = this.place(e, path[i].dir, e.len, 0, {}), q = this.place(this.roads.edges[nx.e], nx.dir, 0, 0, {});
      const turn = p.dx * q.dz - p.dz * q.dx; // ＋なら右に曲がる
      if (turn > 0.5) return 0;
      if (turn < -0.5) return n - 1;
    }
    const q = e.q[path[i].dir]; let b = 0; for (let k = 1; k < n; k++) if (q[k].length < q[b].length) b = k; // すいている車線
    return b;
  }

  update(dt) {
    let left = Math.min(dt, 0.6);
    while (left > 0) { const h = Math.min(left, 0.1); this.step(h); left -= h; }
  }

  step(dt) {
    this.time += dt;
    const R = this.roads;
    for (const e of R.liveEdges()) for (const dir of [0, 1]) for (let lane = 0; lane < ROAD[e.type].lanes.length; lane++) {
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
        if (c.stopAt) { // バス停で止まって、お客さんを乗せる
          const b = c.stopAt[c.k];
          if (b && b.i === c.i && c.k < c.stopAt.length - 1) { const d = Math.min(b.s, L - 0.7) - c.s; if (d < -3) c.k++; else { if (d < 0.7) { c.hold += dt; c.wait = 0; if (c.hold > 4) { c.hold = 0; c.k++; } } if (c.stopAt[c.k] === b) room = Math.min(room, Math.max(0, d)); } }
          else if (b && b.i < c.i) c.k++;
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
      c.v = Math.min(Math.max(c.v, 2) + ACC * dt, j.top);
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
      const t = j.s / j.len, u = 1 - t; c.y = j.ay + (j.by - j.ay) * t; c.pitch = 0;
      c.x = u * u * j.ax + 2 * u * t * j.cx + t * t * j.bx;
      c.z = u * u * j.az + 2 * u * t * j.cz + t * t * j.bz;
      const dx = u * (j.cx - j.ax) + t * (j.bx - j.cx), dz = u * (j.cz - j.az) + t * (j.bz - j.cz), l = Math.hypot(dx, dz) || 1;
      c.dx = dx / l; c.dz = dz / l;
    }
    if (gone) this.cars = this.cars.filter(c => !c.gone);
    this.walk(dt);
    for (const p of this.special) { p.t += dt; pointAt(p.poly, p.poly.len * Math.min(1, p.t / p.T), p); }
    if (this.special.some(p => p.t > p.T + 12)) this.special = this.special.filter(p => p.t <= p.T + 12);
    if (this.transit) this.transit.step(dt);
    if (this.roads.airport) this.roads.airport.step(dt);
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
    // 高速道路の上では、曲がりぐあいに合わせて、あまりスピードを落とさない
    const top = e.type === HIGH && nx.e.type === HIGH ? Math.max(9, 27 * Math.max(0, p.dx * q.dx + p.dz * q.dz) ** 2) : 8;
    c.jn = { nx, ax: p.x, az: p.z, ay: p.y, bx: q.x, bz: q.z, by: q.y, cx, cz, top, s: 0, len: Math.max(0.1, (Math.hypot(cx - p.x, cz - p.z) + Math.hypot(q.x - cx, q.z - cz) + d) / 2) };
    nx.e.pend[nx.dir][nx.lane]++;
  }

  /** 画面に出す車の数。「本当にその道にいるはずの台数」をもとに決める（多すぎると街じゅうが動けなくなる） */
  tuneCars() {
    let real = 0, lane = 0;
    for (const e of this.roads.liveEdges()) for (const d of [0, 1]) {
      real += e.flow[d] / 3600 * e.len / this.roads.speed(e, d);
      lane += (e.len - e.trimA - e.trimB) * ROAD[e.type].lanes.length;
    }
    this.goal = Math.round(Math.min(this.max, 8 + real * 6, lane / 30));
  }

  // ---- 歩く人 ----
  addWalker(school) { // school=子どもが外にいる時間
    const L = this.lots.list;
    if (!L.length) return;
    const l = L[Math.floor(Math.random() * L.length)];
    if (!l.b || l.b.build < 1) return;
    const e = this.roads.edges[l.e];
    if (!e) return;
    const kid = school && l.zone === 1 && l.b.edu > 0 && Math.random() < 0.3;
    this.walkers.push({ kid,
      e: e.id, s: l.s, way: Math.random() < 0.5 ? 1 : -1, side: Math.random() < 0.5 ? 1 : -1, v: 1.1 + Math.random() * 0.6,
      left: 60 + Math.random() * 200, t: Math.random() * 6, color: [0xc94f4f, 0x3f6fb0, 0xf0ede4, 0x4a4f57, 0x7fa36b, 0xe0a63c, 0x8a6bb0][Math.floor(Math.random() * 7)], x: 0, z: 0, dx: 1, dz: 0, to: null,
      look: newLook(kid), name: NAMES[Math.floor(Math.random() * NAMES.length)], home: l.zone === 1 ? l : null, sat: (l.zone === 1 ? l.b.sat : 60) + Math.random() * 14 - 7,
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
        const go = n.edges.filter(i => this.roads.edges[i].type !== HIGH), ne = this.roads.edges[go[Math.floor(Math.random() * go.length)]]; // 高速道路は歩けない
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
    const off = (ROAD[e.type].hw - (ROAD[e.type].walk || 0.95)) * w.side;
    o.x += o.dz * off; o.z += -o.dx * off;
    return o;
  }
  /** 人口と時間に合わせて、歩く人の数をととのえる */
  tuneWalkers(pop, hour, keep) { // keep=いま乗っている（見ている）人
    if (hour >= 18 || hour < 6) for (const w of this.walkers) if (w.kid && w !== keep) w.left = Math.min(w.left, Math.random() * 5); // 夜は、子どもは家に帰る
    const day = hour >= 7 && hour <= 20 ? 1 : 0.25;
    const goal = Math.min(this.maxWalk, pop * 0.12) * day;
    for (let i = 0; i < 2 && this.walkers.length > goal + 2; i++) { const w = this.walkers[Math.floor(Math.random() * this.walkers.length)]; if (w !== keep) w.left = Math.min(w.left, 1); } // 夜は、だんだん家に帰る
    for (let i = 0; i < 6 && this.walkers.length < goal; i++) this.addWalker(hour >= 6 && hour < 17);
  }
}
