// 街の計算：人口・仕事・お金・住民の気持ち。1時間ごとに進む
import { ROAD, BRIDGE, HIGH, BIG } from './roads.js';
import { KIND, FAC, ZONE_NAME, newBuilding, running } from './buildings.js';
import { HALF } from './terrain.js';
import { Wishes } from './wish.js';
import { newId } from './album.js';

export const HOUR_SEC = 2.5;           // ゲームの1時間 = 2.5秒（ふつうの速さ）
const OKU = 1e8, MAN = 1e4;
export const START_MONEY = 20 * OKU;

export const GOALS = [ // gift=お祝い金
  { pop: 0, rank: '開拓地', gift: 0 },
  { pop: 100, rank: '集落', gift: 0.2 * OKU },
  { pop: 500, rank: '小さな村', gift: 0.3 * OKU },
  { pop: 1500, rank: '村', gift: 0.5 * OKU },
  { pop: 5000, rank: '町', gift: 1 * OKU },
  { pop: 15000, rank: '大きな町', gift: 3 * OKU },
  { pop: 30000, rank: '市', gift: 5 * OKU },
  { pop: 60000, rank: '大きな市', gift: 10 * OKU },
  { pop: 100000, rank: '大都市', gift: 20 * OKU },
];

// 1日の中で、いつ人が動くか（0時〜23時）
const GO = [0, 0, 0, 0, .01, .03, .12, .3, .34, .12, .03, .01, .01, .01, .01, .01, 0, 0, 0, 0, 0, 0, 0, 0];
const BACK = [.01, 0, 0, 0, 0, 0, 0, 0, 0, .01, .01, .01, .02, .02, .03, .06, .13, .23, .22, .12, .07, .04, .02, .01];
const SHOP = [0, 0, 0, 0, 0, 0, .01, .02, .03, .06, .11, .11, .1, .1, .1, .1, .1, .06, .05, .03, .02, .01, .01, 0];
const TRUCK = [.01, .01, .01, .02, .03, .05, .06, .07, .08, .1, .1, .09, .06, .09, .08, .07, .04, .02, .01, .01, 0, 0, 0, 0];
const SAMPLES = 110;                   // 1時間に「代表」として動かす移動の数

const NEIGHBOR = 600;                   // となり町から分けてもらえる電気と水（何人ぶんか）
const CHILD = 0.1;                       // 小中学校に通う子どもの割合
export const HIST = 240;                 // グラフに残す記録（240か月＝20年）
const TOLL = 1500;                       // 高速道路の通行料。車1台が1km走るごとに入るお金（1か月ぶん）
const FIRE_H = 20;                       // 火事になってから、もえ落ちるまでの時間
const FIRE_POP = 500;                    // この人口から、火事やどろぼうが起きる
export const PC = 70, PW = (HALF * 2) / PC; // 空気のよごれを調べるマス（70×70、1マス40m）
const cell = (x, z) => Math.max(0, Math.min(PC - 1, Math.floor((z + HALF) / PW))) * PC + Math.max(0, Math.min(PC - 1, Math.floor((x + HALF) / PW)));
// 計画停電：道ごとに順番がまわるように、0〜1の番号をつける
const turn = (e, t) => { const v = Math.sin(e * 12.9898 + t * 78.233) * 43758.5453; return v - Math.floor(v); };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** 重みつきのくじ引き箱 */
class Bag {
  constructor() { this.items = []; this.cum = []; this.total = 0; }
  add(it, w) { if (w > 0) { this.total += w; this.items.push(it); this.cum.push(this.total); } }
  pick() {
    if (!this.items.length) return null;
    const r = Math.random() * this.total;
    let a = 0, b = this.cum.length - 1;
    while (a < b) { const m = (a + b) >> 1; if (this.cum[m] <= r) a = m + 1; else b = m; }
    return this.items[a];
  }
}

export class City {
  constructor(roads, lots) {
    this.roads = roads; this.lots = lots;
    this.name = 'あたらしい街';
    this.money = START_MONEY; this.loan = 0;
    this.tax = { home: 9, shop: 9, factory: 9 };
    this.month = 0; this.hour = 7; this.frac = 0;
    this.pop = 0; this.best = 0; this.goal = 1;
    this.jobs = { shop: 0, factory: 0, outside: 0, total: 0, filled: 0 };
    this.workers = 0; this.jobless = 0; this.sat = 60; this.late = 1;
    this.want = { home: 0.5, shop: 0, factory: 0.2 };
    this.report = null; this.last = null;
    this.trips = { go: 0, back: 0, shop: 0, truck: 0 };
    this.cool = {}; this.todo = 0;
    this.air = new Float32Array(PC * PC); this.clean = false; // clean=工場のけむりをへらす決まり
    this.areas = []; this.grace = 0;                          // grace=この月までは電気と水が足りる（前の版の街のため）
    this.power = { need: 0, have: NEIGHBOR, ok: 1 }; this.water = { need: 0, have: NEIGHBOR, ok: 1 };
    this.trash = { need: 0, have: NEIGHBOR, ok: 1 }; this.grace2 = 0; // grace2=この月までは、ゴミ・火事・どろぼうの心配がない（前の版の街のため）
    this.vacs = 0; this.vacMap = new Uint8Array(PC * PC); this.transit = null; this.onSend = () => {};
    this.grace3 = 0; this.ill = []; this.hist = []; this.town = 0; this.uni = 0; this.toll = 0; this.tollLast = null; // grace3=この月までは、学校と病院がなくてもこまらない
    this.darkShare = 0; this.wishes = new Wishes(this); this.aid = newId(); this.shot = null; this.snap = []; this.was = {}; // was=今つづいている困りごと（直った時に、お礼を言うため）
    this.onSay = () => {}; this.onTrip = () => {}; this.onGoal = () => {}; this.onBuild = () => {};
    this.scan();
  }

  get rank() { return [...GOALS].reverse().find(g => this.best >= g.pop).rank; }
  get loanMax() { return 5 * OKU + Math.floor(this.best / 100) * 100 * 20 * MAN; }
  get date() { return { year: Math.floor((this.month + 3) / 12) + 1, month: ((this.month + 3) % 12) + 1, hour: this.hour }; }

  borrow(v) { v = Math.min(v, this.loanMax - this.loan); if (v > 0) { this.loan += v; this.money += v; } return v; }
  repay(v) { v = Math.min(v, this.loan, Math.max(0, this.money)); if (v > 0) { this.loan -= v; this.money -= v; } return v; }

  /** 時間を進める。sec はゲームの中の秒数 */
  advance(sec) {
    this.frac += sec / HOUR_SEC;
    // 代表の移動を、1時間の中で少しずつ動かす（一度にやると画面がカクつくため）
    const want = Math.floor(clamp(this.frac, 0, 1) * this.quota);
    while (this.done < want) { this.done++; this.sampleTrip(); }
    while (this.frac >= 1) { this.frac -= 1; this.tick(); }
  }

  connected(l) { const e = this.roads.edges[l.e]; return !!e && this.roads.nodes[e.a].ok; }

  /** 街全体の数を数え直す */
  scan() {
    let pop = 0, sc = 0, fc = 0, sat = 0, late = 0, lateN = 0;
    const B = this.bags = { home: new Bag(), shop: new Bag(), factory: new Bag(), work: new Bag() };
    this.empty = { 1: [], 2: [], 3: [] };
    this.count = { 1: 0, 2: 0, 3: 0, 4: 0 };
    const fill = this.jobs.fill || 0, P = { need: 0, have: NEIGHBOR }, Q = { need: 0, have: NEIGHBOR }, G = { need: 0, have: NEIGHBOR };
    this.vacs = 0; this.vacMap.fill(0); this.joyful = 0; this.uni = 0;
    this.fac = []; this.run = []; this.facKeep = 0; // fac=全部の施設、run=今動いている施設
    for (const l of this.lots.list) {
      if (!l.zone) continue;
      const b = l.b;
      if (!b) { if (this.connected(l)) this.empty[l.zone].push(l); continue; }
      this.count[l.zone]++;
      if (b.build < 1) continue;
      const on = this.connected(l);
      if (l.zone === 4) {
        const F = FAC[l.f]; this.fac.push(l); this.facKeep += F.keep; if (!running(l)) continue;
        this.run.push(l); if (F.happy) this.joyful++; if (F.uni && on && this.uni < 2) this.uni++;
        if (on) { P.have += F.power || 0; Q.have += F.water || 0; G.have += F.trash || 0; }
        continue;
      }
      if (b.vac) { this.vacs++; this.vacMap[cell(l.x, l.z)]++; continue; } // 空き家・空き店舗
      const cap = KIND[l.zone][b.lv].cap;
      G.need += l.zone === 1 ? b.occ : cap * fill * (l.zone === 2 ? 0.8 : 0.5);
      if (l.zone === 1) { P.need += b.occ; Q.need += b.occ; }
      else if (l.zone === 2) { P.need += cap * fill * 1.5; Q.need += cap * fill * 0.5; }
      else { P.need += cap * fill * 3; Q.need += cap * fill; }
      if (l.zone === 1) {
        pop += b.occ; sat += b.sat * b.occ;
        if (b.late > 0) { late += b.late * b.occ; lateN += b.occ; }
        if (on) B.home.add(l, b.occ);
      } else {
        if (!on) continue;
        if (l.zone === 2) { sc += cap; B.shop.add(l, cap); } else { fc += cap; B.factory.add(l, cap); }
        B.work.add(l, cap);
      }
    }
    const calm = this.month < this.grace;
    for (const u of [P, Q]) u.ok = calm || u.need <= u.have ? 1 : u.have / u.need;
    G.ok = this.calm || G.need <= G.have ? 1 : G.have / G.need;
    this.power = P; this.water = Q; this.trash = G;
    this.cutOff();
    pop = Math.round(pop);
    this.pop = pop;
    this.sat = pop ? sat / pop : 60;
    this.late = lateN ? late / lateN : 1;
    this.workers = Math.round(pop * 0.5);
    const outside = Math.round(90 + pop * 0.1);
    const total = sc + fc + outside;
    this.jobs = { shop: sc, factory: fc, outside, total, fill: total ? Math.min(1, this.workers / total) : 0 };
    this.jobless = this.workers ? Math.max(0, this.workers - total) / this.workers : 0;
    // となり町で働く人の割合
    this.outShare = this.workers ? clamp((this.workers - (sc + fc)) / this.workers, 0.04, 1) : 1;
    this.outNodes = this.roads.nodes.filter(n => n.outside && n.edges.length);
    // となり町の高速道路は、街の道とつながっている時だけ使える
    this.localOut = this.outNodes.filter(n => n.ok && (!n.hi || this.roads.exits(this.roads.edges[n.edges[0]]) > 1));
    if (pop > this.best) this.best = pop;
    this.planTrips();
  }

  /** 足りない分だけ、道ごとに順番で停電・断水にする（6時間で交代） */
  cutOff() {
    const t = Math.floor((this.month * 24 + this.hour) / 6);
    let change = false, dark = 0, n = 0;
    for (const l of this.lots.list) {
      const b = l.b; if (!b || l.zone === 4) continue;
      const on = this.connected(l);
      const d = !on || (this.power.ok < 1 && turn(l.e, t) >= this.power.ok), w = !on || (this.water.ok < 1 && turn(l.e + 500, t) >= this.water.ok);
      if (d !== b.dark || w !== b.dry) { b.dark = d; b.dry = w; change = true; }
      if (l.zone > 1) { n++; if (d || w) dark++; }
    }
    this.darkShare = n ? dark / n : 0;
    if (change) this.lots.version++;
  }

  /** 空気のよごれ：工場や火力発電所から出て、まわりに広がり、少しずつ消える */
  smoke() {
    const A = this.air, B = this._air || (this._air = new Float32Array(PC * PC)), cut = this.clean ? 0.4 : 1;
    for (const l of this.lots.list) {
      if (!l.b || l.b.build < 1) continue;
      if (l.zone === 3) A[cell(l.x, l.z)] += [0.5, 1.3, 2.8][l.b.lv] * this.jobs.fill * cut;
      else if (l.zone === 4 && FAC[l.f].dirty && running(l)) A[cell(l.x, l.z)] += FAC[l.f].dirty * cut;
    }
    for (const e of this.roads.liveEdges()) { const f = (e.flow[0] + e.flow[1]) / 900; if (f > 0.3) { const p = e.pts[e.pts.length >> 1]; A[cell((p.x + e.pts[0].x) / 2, (p.z + e.pts[0].z) / 2)] += f * 0.25; } }
    for (let j = 0; j < PC; j++) for (let i = 0; i < PC; i++) {
      const k = j * PC + i, c = A[k];
      const s = (i ? A[k - 1] : c) + (i < PC - 1 ? A[k + 1] : c) + (j ? A[k - PC] : c) + (j < PC - 1 ? A[k + PC] : c);
      B[k] = (c * 0.55 + s * 0.1125) * 0.95;
    }
    for (const l of this.run) if (l.f === 'park') { const k = cell(l.x, l.z); B[k] *= 0.8; }
    this.air = B; this._air = A;
  }
  airAt(x, z) { return this.air[cell(x, z)]; }

  /** 公園や神社が近いと、うれしい */
  joy(l) {
    let v = 0;
    for (const f of this.run) { const F = FAC[f.f]; if (F.happy) { const d = Math.hypot(f.x - l.x, f.z - l.z); if (d < F.r) v += F.happy * (1 - d / F.r * 0.6); } }
    return Math.min(14, v);
  }

  get port() { return this.roads.airport || null; }
  get calm3() { return this.month < this.grace3; }

  // ---------- 学校と病院 ----------
  /** どの家が、どの学校と病院に通うか。近くて、すいている所をえらぶ。edu・med は通いやすさ（0〜1） */
  serve() {
    this.town = clamp((this.pop - 800) / 4200, 0, 1); // 街が大きくなるほど、ないとこまる
    const on = this.run.filter(l => this.connected(l)), S = on.filter(l => FAC[l.f].pupils), H = on.filter(l => FAC[l.f].care);
    for (const l of this.fac) l.b.load = 0;
    const pick = (l, list, n) => {
      let best = 0, who = null;
      for (const f of list) { const r = FAC[f.f].r, d = Math.hypot(f.x - l.x, f.z - l.z); if (d >= r) continue; const v = (1 - d / r * 0.35) / Math.max(1, f.b.full); if (v > best) { best = v; who = f; } }
      if (who) who.b.load += n; return best;
    };
    let ne = 0, nm = 0, all = 0; this.noEdu = this.noMed = null;
    for (const l of this.lots.list) {
      const b = l.b; if (!b || l.zone !== 1 || b.build < 1) continue;
      b.edu = pick(l, S, b.occ * CHILD); b.med = pick(l, H, b.occ); if (b.vac) continue;
      all += b.occ; if (b.edu < 0.3) { ne += b.occ; if (!this.noEdu || b.occ > this.noEdu.b.occ) this.noEdu = l; } if (b.med < 0.3) { nm += b.occ; if (!this.noMed || b.occ > this.noMed.b.occ) this.noMed = l; }
    }
    this.lackEdu = all ? ne / all : 0; this.lackMed = all ? nm / all : 0;
    for (const l of [...S, ...H]) { const F = FAC[l.f], v = l.b.load / (F.pupils || F.care); l.b.full += (v - l.b.full) * 0.4; }
  }
  /** 具合の悪い人が出たら、消防署の救急車がむかえに行き、病院へ運ぶ */
  sick() {
    const by = f => this.run.filter(l => f(FAC[l.f]) && this.connected(l)), late = l => { if (l.b) l.b.sat = Math.max(0, l.b.sat - 9); };
    for (const q of this.ill) {
      if (--q.t > 0) continue; q.end = true;
      if (!q.l.alive || !q.l.b) continue;
      if (q.go) { q.l.b.sat = Math.min(100, q.l.b.sat + 5); this.say('救急車が病院へ運んでくれて、元気になりました！', q.l, 'good', 50, 'cured'); continue; }
      const t = this.send('amb', q.l, by(F => F.care), true);
      if (t == null) { late(q.l); this.say('救急車が来たのに、運べる病院がないよ…', q.l, 'bad', 60, 'nohosp'); } else { q.go = true; q.end = false; q.t = Math.ceil(t / HOUR_SEC) + 1; }
    }
    this.ill = this.ill.filter(q => !q.end);
    if (this.calm3 || this.pop < 1500 || this.ill.length > 2 || Math.random() > Math.min(0.06, 0.012 + this.pop * 1e-6)) return;
    const l = this.bags.home.pick(); if (!l || !l.b || l.b.fire || this.ill.some(q => q.l === l)) return;
    const t = this.send('amb', l, by(F => F.fire));
    if (t == null) { late(l); this.say('具合が悪いのに、救急車が来ないよ。消防署から出るんだって', l, 'bad', 90, 'noamb'); } else this.ill.push({ l, t: Math.ceil(t / HOUR_SEC) + 1, go: false });
  }

  get calm() { return this.month < this.grace2; }

  // ---------- ゴミ・火事・どろぼう ----------
  /** ゴミ集め：処理場が足りないと、集めに来られない道が出て、ゴミ袋がたまる */
  garbage() {
    const t = Math.floor((this.month * 24 + this.hour) / 12), ok = this.trash.ok; let change = false;
    for (const l of this.lots.list) {
      const b = l.b; if (!b || l.zone === 4 || b.vac || b.build < 1) continue;
      const was = b.trash > 25;
      b.trash = this.connected(l) && (ok >= 1 || turn(l.e + 900, t) < ok) ? Math.max(0, b.trash - 14) : Math.min(100, b.trash + 2.2);
      if (b.trash > 25 !== was) change = true;
    }
    if (change) this.lots.version++;
    // ゴミ収集車が走る
    const from = this.run.filter(l => FAC[l.f].trash && this.connected(l));
    if (from.length && this.hour >= 6 && this.hour <= 16 && this.lots.list.length) for (let i = 0; i < 2; i++) {
      const a = from[Math.floor(Math.random() * from.length)], b = this.lots.list[Math.floor(Math.random() * this.lots.list.length)];
      if (!b.b || a === b || !this.connected(b)) continue;
      const r = this.roads.route({ e: a.e, s: a.s }, { e: b.e, s: b.s }); if (r) this.onTrip('dust', a, b, r);
    }
  }
  /** サイレンを鳴らした車の速さ。渋滞していると、やっぱりおそくなる */
  rush(e, d) { return Math.max(4, this.roads.speed(e, d) * 1.45); }
  /** 消防署から、それぞれの交差点まで何秒かかるか */
  reach() {
    const R = this.roads, T = this.fireT = new Float64Array(R.nodes.length).fill(1e9), Q = [];
    const put = (n, t) => { if (t < T[n]) { T[n] = t; Q.push(n); } };
    for (const l of this.run) if (FAC[l.f].fire && this.connected(l)) { const e = R.edges[l.e]; put(e.b, (e.len - l.s) / this.rush(e, 0)); put(e.a, l.s / this.rush(e, 1)); }
    for (let i = 0; i < Q.length && i < 60000; i++) { const n = Q[i], t = T[n]; for (const k of R.nodes[n].edges) { const e = R.edges[k], d = e.a === n ? 0 : 1; put(d ? e.a : e.b, t + e.len / this.rush(e, d) + 0.6); } }
    const max = (FIRE_H - 2) * HOUR_SEC;
    for (const l of this.lots.list) if (l.b && l.zone !== 4) { const e = R.edges[l.e]; l.b.far = !e || Math.min(T[e.a] + l.s / this.rush(e, 0), T[e.b] + (e.len - l.s) / this.rush(e, 1)) > max; }
  }
  /** 一番早く着ける車を出す。かかる秒数を返す（行けない時は null） */
  send(kind, l, list, back) { // back=家から施設へ向かう時
    let best = null;
    for (const s of list.sort((a, b) => Math.hypot(a.x - l.x, a.z - l.z) - Math.hypot(b.x - l.x, b.z - l.z)).slice(0, 3)) {
      const p = back ? l : s, q = back ? s : l, r = this.roads.route({ e: p.e, s: p.s }, { e: q.e, s: q.s }); if (!r) continue;
      let t = 0; r.steps.forEach((k, i) => { const e = this.roads.edges[k.e]; let len = e.len; if (r.steps.length === 1) len = Math.abs(p.s - q.s); else if (i === 0) len = k.dir ? p.s : e.len - p.s; else if (i === r.steps.length - 1) len = k.dir ? e.len - q.s : q.s; t += len / this.rush(e, k.dir) + 0.6; });
      if (!best || t < best.t) best = { t, r, s };
    }
    if (!best) return null;
    this.onSend(kind, back ? l : best.s, back ? best.s : l, best.r, best.t); return best.t;
  }
  ignite(l, quiet) {
    const b = l.b; b.fire = FIRE_H; this.lots.version++;
    const t = this.send('fire', l, this.run.filter(f => FAC[f.f].fire && this.connected(f)));
    b.help = t == null ? 99 : Math.ceil(t / HOUR_SEC) + 1;
    if (quiet) return;
    if (t == null) this.say(this.fac.some(f => FAC[f.f].fire) ? '火事だ！でも、消防署から行けないよ…' : '火事だ！でも、消防署がないよ…', l, 'bad', 0);
    else this.say(b.help > FIRE_H ? '火事だ！消防車が遠くて、間に合わないかも' : '火事だ！消防車がむかっているよ', l, 'bad', 0);
  }
  fires() {
    const L = this.lots.list, burn = L.filter(l => l.b && l.b.fire > 0);
    for (const l of burn) {
      const b = l.b; b.help--; b.fire--;
      if (b.help <= 0) { b.fire = b.help = 0; b.occ *= 0.8; b.sat = Math.max(0, b.sat - 8); this.lots.version++; this.say('消防車が間に合って、火が消えました！', l, 'good', 4, 'fireout'); }
      else if (b.fire <= 0) {
        l.b = null; this.lots.version++; this.say('建物が1けん、もえてしまいました…', l, 'bad', 4, 'firelost');
        for (const o of this.lots.near(l.x, l.z, 26)) if (o !== l && o.b && o.zone !== 4 && o.b.build >= 1 && !o.b.fire && Math.hypot(o.x - l.x, o.z - l.z) < 26 && Math.random() < 0.13) this.ignite(o, true);
      }
    }
    if (this.calm || this.pop < FIRE_POP || burn.length > 3 || Math.random() > Math.min(0.03, 0.007 + L.length * 0.000006)) return;
    for (let i = 0; i < 12; i++) { const l = L[Math.floor(Math.random() * L.length)]; if (l.b && l.zone !== 4 && l.b.build >= 1 && !l.b.fire && (i > 5 || l.b.vac || Math.random() < 0.5)) { this.ignite(l); return; } }
  }
  /** 交番や警察署に守られているか（0〜1） */
  cover(l) { let v = 0; for (const f of this.run) { const F = FAC[f.f]; if (F.safe) { const d = Math.hypot(f.x - l.x, f.z - l.z); if (d < F.r && this.connected(f)) v = Math.max(v, 1 - d / F.r * 0.5); } } return v; }
  /** どろぼうの心配（0〜1くらい） */
  risk(l, cover) { return this.calm ? 0 : clamp((this.pop - FIRE_POP) / 3500, 0, 1) * (1 - cover) * (0.5 + this.jobless * 2.5 + Math.min(0.5, this.vacMap[cell(l.x, l.z)] * 0.1)); }
  crime() {
    if (this.calm || this.pop < FIRE_POP || Math.random() > 0.035) return;
    const L = this.lots.list;
    for (let i = 0; i < 10; i++) {
      const l = L[Math.floor(Math.random() * L.length)], b = l.b; if (!b || l.zone > 2 || b.vac || b.build < 1) continue;
      const c = this.cover(l); if (Math.random() > 0.15 + this.risk(l, c)) continue;
      const t = this.send('police', l, this.run.filter(f => FAC[f.f].safe && this.connected(f)));
      if (t != null && c > 0.35) this.say('どろぼうを、おまわりさんがつかまえました！', l, 'good', 40, 'caught');
      else { b.sat = Math.max(0, b.sat - 14); this.say(l.zone === 2 ? 'お店の物がぬすまれた！近くに交番がほしいな' : '自転車がぬすまれた！近くに交番がほしいな', l, 'bad', 40, 'theft'); }
      return;
    }
  }

  /** たまに、発電所や水の施設がこわれる */
  trouble() {
    for (const l of this.fac) if (l.b.move > 0) { l.b.move--; this.lots.version++; if (!l.b.move) this.say(FAC[l.f].name + 'の移設が終わって、動きはじめました！', l, 'good', 0); }
    for (const l of this.fac) if (l.b.broken > 0 && --l.b.broken === 0) { this.lots.version++; this.say(FAC[l.f].name + 'が直りました！', l, 'good', 0); }
    if (this.hour !== 3 || this.pop < 1500 || Math.random() > 0.06) return;
    const L = this.fac.filter(l => (FAC[l.f].power || FAC[l.f].water) && running(l));
    if (!L.length) return;
    const l = L[Math.floor(Math.random() * L.length)];
    l.b.broken = 12; this.lots.version++;
    this.say(FAC[l.f].name + 'がこわれた！12時間で直ります', l, 'bad', 0);
  }

  /** その場所の地区（一番近い名札）。なければ null */
  area(x, z) {
    let best = null, bd = 260;
    for (const a of this.areas) { const d = Math.hypot(a.x - x, a.z - z); if (d < bd) { bd = d; best = a; } }
    return best;
  }
  areaInfo(a) {
    let pop = 0, sat = 0, n = [0, 0, 0, 0, 0];
    for (const l of this.lots.list) if (l.b && this.area(l.x, l.z) === a) { n[l.zone]++; if (l.zone === 1) { pop += l.b.occ; sat += l.b.sat * l.b.occ; } }
    return { pop: Math.round(pop), sat: pop ? Math.round(sat / pop) : null, home: n[1], shop: n[2], factory: n[3] };
  }

  /** この1時間に、街の中で何台ぶんの移動があるか */
  planTrips() {
    const h = this.hour, car = 0.62; // のこりの人は、歩きや自転車
    const w = Math.min(this.workers, this.jobs.total);
    this.trips = {
      go: w * GO[h] * car, back: w * BACK[h] * car,
      shop: this.jobs.shop ? this.pop * 0.3 * SHOP[h] * car : 0,
      truck: this.jobs.factory * 0.45 * TRUCK[h] + this.jobs.shop * 0.12 * TRUCK[h],
    };
    this.tripSum = this.trips.go + this.trips.back + this.trips.shop + this.trips.truck;
    this.quota = Math.min(SAMPLES, Math.ceil(this.tripSum));
    this.weight = this.quota ? this.tripSum / this.quota : 0;
    this.done = 0;
  }

  near(bag, from) {
    // 近い場所ほど選ばれやすい
    let best = null, bw = -1;
    for (let i = 0; i < 3; i++) {
      const t = bag.pick();
      if (!t) return null;
      const w = Math.exp(-Math.hypot(t.x - from.x, t.z - from.z) / 600) * (0.3 + Math.random());
      if (w > bw) { bw = w; best = t; }
    }
    return best;
  }

  sampleTrip() {
    const T = this.trips, B = this.bags;
    let r = Math.random() * this.tripSum, kind = 'truck';
    for (const k of ['go', 'back', 'shop', 'truck']) { if (r < T[k]) { kind = k; break; } r -= T[k]; }
    const out = () => (this.port && this.port.on && Math.random() < 0.22 ? this.port.spot : this.localOut.length ? this.localOut[Math.floor(Math.random() * this.localOut.length)] : null);
    let from, to, home = null;
    if (kind === 'truck') {
      from = B.factory.pick() || out();
      if (!from) return;
      to = Math.random() < 0.55 && B.shop.total ? this.near(B.shop, from) : out();
      if (from.outside && to && to.outside) return;
    } else {
      home = B.home.pick();
      if (!home) return;
      const place = kind === 'shop' ? this.near(B.shop, home)
        : (Math.random() < this.outShare || !B.work.total ? out() : this.near(B.work, home));
      if (kind === 'back') { from = place; to = home; } else { from = home; to = place; }
    }
    if (!from || !to || from === to) return;
    const spot = p => (p.outside ? { node: p.id } : { e: p.e, s: p.s });
    if ((!from.outside && !this.roads.edges[from.e]) || (!to.outside && !this.roads.edges[to.e])) return;
    let route = this.roads.route(spot(from), spot(to));
    // となり町へは、同じ方角の道（ふつうの道と高速道路）の中から、早く着く方をえらぶ
    const far = to.outside && !to.air ? to : from.outside && !from.air ? from : null;
    if (far) for (const n of this.localOut) if (n !== far && n.x > 0 === far.x > 0) { const r = this.roads.route(spot(far === from ? n : from), spot(far === to ? n : to)); if (r && (!route || r.time < route.time)) { route = r; if (far === from) from = n; else to = n; } }
    // バスや電車と、車をくらべて、楽な方をえらぶ
    const way = kind !== 'truck' && this.transit ? this.transit.trip(from, to) : null;
    if (way && Math.random() < (route ? 0.92 / (1 + Math.exp((way.time - route.time - 130) / 75)) : 1)) {
      const full = this.transit.ride(way, this.weight);
      if (home.b && kind !== 'shop') { home.b.late += (1 - home.b.late) * 0.35; home.b.crush += (Math.max(1, full) - home.b.crush) * 0.35; home.b.min += ((way.walk / 1.3 + way.ride) / 60 - home.b.min) * (home.b.min ? 0.35 : 1); }
      return;
    }
    if (!route) return;
    for (const st of route.steps) { const e = this.roads.edges[st.e]; e.acc[st.dir] += this.weight; if (e.type === HIGH && !e.fixed && !this.roads.beyond(e)) this.toll += this.weight * e.len / 1000; }
    if (home && home.b && kind !== 'shop') {
      home.b.crush += (1 - home.b.crush) * 0.35;
      const late = route.time / Math.max(route.free, 8);
      home.b.late += (late - home.b.late) * 0.35;
      home.b.min += (route.time / 60 - home.b.min) * (home.b.min ? 0.35 : 1);
    }
    this.onTrip(kind, from, to, route);
  }

  /** 1時間すすむ */
  tick() {
    for (const e of this.roads.liveEdges()) for (const d of [0, 1]) {
      e.flow[d] = e.flow[d] * 0.55 + e.acc[d] * 0.45;
      e.acc[d] = 0;
    }
    this.hour++;
    let monthEnd = false;
    if (this.hour >= 24) { this.hour = 0; monthEnd = true; }
    this.demand();
    if (this.transit) this.transit.tick();
    if (this.port) this.port.hour(this);
    this.trouble();
    this.garbage();
    this.reach();
    this.fires();
    this.crime();
    this.serve();
    this.sick();
    this.smoke();
    this.live();
    this.grow();
    this.scan();
    if (monthEnd) { this.month++; this.settle(); }
    this.voices();
    this.relief();
    this.wishes.hour();
    while (this.goal < GOALS.length && this.pop >= GOALS[this.goal].pop) { const g = GOALS[this.goal++]; this.money += g.gift; this.onGoal(g); }
  }

  /** 「住みたい・お店を出したい・工場を建てたい」の強さ（-1〜1） */
  demand() {
    const J = this.jobs, W = this.workers;
    const tax = (t, k) => (t > 9 ? -(t - 9) * k : (9 - t) * k * 0.5);
    const spare = (J.total - W) / Math.max(80, W * 0.35);
    this.want = {
      home: clamp(0.12 + spare * 0.7 + (this.sat - 58) / 90 + tax(this.tax.home, 0.05) + this.uni * 0.03, -1, 1),
      shop: clamp((this.pop * 0.17 + 6 + (this.port ? this.port.tour : 0) - J.shop) / (this.pop * 0.05 + 10) + tax(this.tax.shop, 0.07) - (this.pop > 200 && J.fill < 0.8 ? (0.8 - J.fill) * 3 : 0), -1, 1),
      factory: clamp((this.pop * 0.25 + 26 - J.factory) / (this.pop * 0.07 + 20) + tax(this.tax.factory, 0.07) - (this.pop > 200 && J.fill < 0.8 ? (0.8 - J.fill) * 3 : 0), -1, 1),
    };
  }

  /** それぞれの建物の気持ちと、住む人・働く人の出入り */
  live() {
    const shopLack = this.pop > 80 ? clamp(1 - this.jobs.shop / (this.pop * 0.13), 0, 1) : 0;
    for (const l of this.lots.list) {
      const b = l.b;
      if (!b || l.zone === 4) continue;
      if (b.build < 1) { b.build = Math.min(1, b.build + 0.12 / (1 + b.lv * 0.5)); if (b.build >= 1) this.lots.version++; continue; }
      b.age++;
      const cap = KIND[l.zone][b.lv].cap, on = this.connected(l);
      const e = this.roads.edges[l.e];
      if (l.zone === 1) {
        b.why = {
          tax: this.tax.home > 9 ? -(this.tax.home - 9) * 2.6 : (9 - this.tax.home) * 1.3,
          jam: -clamp((b.late - 1.08) * 45, 0, 34),
          job: -this.jobless * 70,
          shop: -shopLack * 18,
          noise: (e && b.lv === 0 ? (e.type === 1 ? -5 : e.type === BIG ? -8 : 0) : 0) - this.hum(l),
          power: b.dark ? -26 : 0,
          water: b.dry ? -26 : 0,
          air: -clamp((this.airAt(l.x, l.z) - 4) * 1.3, 0, 34),
          joy: this.joy(l),
          trash: -clamp((b.trash - 15) * 0.32, 0, 24),
          crime: -clamp(this.risk(l, b.cover = this.cover(l)) * 16, 0, 16),
          school: b.edu * 5 - (this.calm3 ? 0 : this.town * (1 - b.edu) * 7),
          care: b.med * 5 - (this.calm3 ? 0 : this.town * (1 - b.med) * 7),
          vac: -Math.min(9, this.vacMap[cell(l.x, l.z)] * 2.2),
          crowd: -clamp((b.crush - 1.25) * 13, 0, 15),
          near: this.transit ? this.transit.access(l) * 6 : 0,
          plane: this.port && this.port.on ? -this.port.noise(l.x, l.z) : 0,
        };
        const w = b.why;
        const goal = on ? clamp(74 + w.tax + w.jam + w.job + w.shop + w.noise + w.power + w.water + w.air + w.joy + w.trash + w.crime + w.vac + w.crowd + w.near + w.plane + w.school + w.care, 0, 100) : 5;
        b.sat += (goal - b.sat) * 0.12;
        if (b.vac) { // 空き家：住みやすくなると、また人が入る
          b.occ = 0; b.empty++;
          if (on && b.sat > 46 && this.want.home > 0.03 && Math.random() < 0.01 + this.want.home * 0.05) { b.vac = false; b.empty = 0; b.occ = cap * 0.2; this.lots.version++; }
          else if (b.empty > 2880) { l.b = null; this.lots.version++; }
          continue;
        }
        if (b.sat < 32) b.occ = Math.max(0, b.occ - Math.max(0.3, cap * 0.04));
        else if (this.want.home < -0.25) b.occ = Math.max(0, b.occ - cap * 0.012);
        else if (this.want.home > -0.05 && b.occ < cap) b.occ = Math.min(cap, b.occ + cap * 0.1 * (0.4 + Math.max(0, this.want.home)));
      } else {
        const t = l.zone === 2 ? this.tax.shop : this.tax.factory;
        const goal = on ? clamp(76 - Math.max(0, t - 9) * 3 - Math.max(0, 0.75 - this.jobs.fill) * 60 - clamp((this.late - 1.3) * 18, 0, 20) - (b.dark ? 26 : 0) - (b.dry ? 14 : 0) - clamp((b.trash - 20) * 0.2, 0, 12), 0, 100) : 5;
        b.sat += (goal - b.sat) * 0.12; b.cover = this.cover(l);
        if (b.vac) { // シャッターのしまったお店
          b.occ = 0; b.empty++;
          if (on && b.sat > 42 && this.want.shop > 0.05 && Math.random() < 0.02 + this.want.shop * 0.05) { b.vac = false; b.empty = 0; this.lots.version++; }
          else if (b.empty > 2880) { l.b = null; this.lots.version++; }
          continue;
        }
        b.occ = cap * (on ? this.jobs.fill : 0);
        const w = l.zone === 2 ? this.want.shop : this.want.factory;
        if (b.sat < 30 || (w < -0.75 && Math.random() < 0.01)) b.empty += 2;
      }
      if (b.occ < 0.5 || b.empty > 0) b.empty++; else b.empty = 0;
      if (b.empty > 30) { // だれもいなくなった家やお店は、空き家としてのこる。工場はなくなる
        if (l.zone === 3) l.b = null; else { b.vac = true; b.empty = 0; b.occ = 0; b.trash = 0; this.say('空き家がふえてきたよ。何にこまっているのか、家をタップして調べてみよう', l, 'bad', 240, 'vac'); }
        this.lots.version++;
      }
      else if (l.zone !== 1 && b.sat >= 30) b.empty = 0;
    }
  }

  grow() {
    const want = [0, this.want.home, this.want.shop, this.want.factory];
    for (const z of [1, 2, 3]) {
      const free = this.empty[z];
      if (want[z] > 0.02 && free.length) {
        let n = Math.floor(want[z] * (z === 1 ? 1.5 + this.count[1] * 0.01 : 0.6 + this.count[z] * 0.01) / (z === 3 ? 1 : 1 + this.vacs / (5 + this.count[1] * 0.02)) + Math.random()); // 空き家が多い時は、新しい家が建ちにくい
        while (n-- > 0 && free.length) {
          const i = Math.floor(Math.random() * free.length), l = free[i];
          free[i] = free[free.length - 1]; free.pop();
          if (!l.alive || l.b || l.zone !== z) continue;
          l.b = newBuilding(0);
          this.lots.version++;
          this.onBuild(l);
        }
      }
      // 建てかえ：街が育つと大きな建物になる
      if (want[z] > 0.12 && this.count[z]) {
        const tries = Math.floor(want[z] * (0.6 + this.count[z] * 0.012) + Math.random());
        for (let k = 0; k < tries; k++) {
          const l = this.lots.list[Math.floor(Math.random() * this.lots.list.length)];
          if (l.zone === z && l.b && this.canGrow(l) === true) {
            l.b.lv++; l.b.build = 0.05; l.b.age = 0;
            this.lots.version++;
          }
        }
      }
    }
  }

  /** 大きな建物に建てかえられるか。だめなら理由を返す */
  canGrow(l) {
    const b = l.b, z = l.zone;
    if (b.build < 1) return '工事中';
    if (b.vac) return '今は、だれも使っていません';
    if (b.fire) return '火が消えるまで、ここには近づけません';
    if (b.lv + 1 >= KIND[z].length) return '一番大きい建物になっています';
    const need = [250, 2000, 9000][b.lv], good = [52, 58, 62][b.lv];
    if (this.pop < need) return `人口が${need.toLocaleString()}人になると、大きくなれます`;
    if (b.sat < good) return '満足度が上がると、大きくなれます';
    if (this.port && this.port.roof(l.x, l.z) < [0, 14, 26, 62][b.lv + 1]) return '飛行機の通り道なので、高い建物は建てられません';
    if (b.age < 20) return '建ったばかりです';
    if (b.lv >= 1 && !this.roads.nearBig(l.x, l.z, 52) && !(this.transit && this.transit.access(l) && l.station)) return '「大通り」か駅の近くだと、もっと大きくなれます';
    return true;
  }

  /** 高速道路の音。75mより近い家は、うるさく感じる（トンネルの中の音は聞こえない） */
  hum(l) {
    if (l.hv !== this.roads.version) { l.hv = this.roads.version; const r = this.roads.nearestHigh(l.x, l.z, 75); l.hum = r && !r.buried ? 9 * (1 - r.d / 75) : 0; }
    return l.hum;
  }

  roadKeep() {
    let v = 0;
    for (const e of this.roads.liveEdges()) if (!e.fixed && !this.roads.beyond(e)) v += (e.len + e.water * (BRIDGE - 1)) * ROAD[e.type].keep;
    return v;
  }

  /** 1か月分のお金の計算（見こみ） */
  budget() {
    const J = this.jobs;
    const r = {
      home: this.pop * 3000 * this.tax.home,
      shop: J.shop * J.fill * 3600 * this.tax.shop * (1 - this.darkShare * 0.6) * (1 + this.uni * 0.06),
      factory: J.factory * J.fill * 4200 * this.tax.factory * (1 - this.darkShare * 0.6) * (1 + this.uni * 0.06),
      road: -this.roadKeep(),
      service: -this.pop * 14000,
      fac: -this.facKeep,
      clean: this.clean ? -J.factory * 9000 : 0,
      fare: this.transit ? this.transit.income() : 0,
      transit: this.transit ? -this.transit.keep() : 0,
      toll: (this.tollLast ?? this.toll) * TOLL,
      port: this.port ? this.port.income() : 0,
      portKeep: this.port ? -this.port.keep() : 0,
    };
    r.total = r.home + r.shop + r.factory + r.road + r.service + r.fac + r.clean + r.fare + r.transit + r.toll + r.port + r.portKeep;
    return r;
  }

  settle() {
    if (this.transit) this.transit.settle();
    if (this.port) this.port.settle();
    this.tollLast = this.toll; this.toll = 0;
    const r = this.budget();
    this.money += r.total;
    this.last = r;
    this.hist.push([this.pop, Math.round(this.money / MAN), Math.round(this.sat), Math.round(r.total / MAN)]); if (this.hist.length > HIST) this.hist.shift();
    if (this.money < 0) {
      if (this.pop < 60 && this.loan >= this.loanMax) {
        this.money = 1 * OKU;
        this.say('国から1億円の助けが来ました。もう一度がんばろう！', null, 'good', 0);
      } else this.say(`お金がマイナスです。税率を見直すか、お金を借りましょう`, null, 'bad', 0);
    }
  }

  say(text, at, tone, cool = 30, key = text.slice(0, 8)) {
    const now = this.month * 24 + this.hour, k = key;
    if (cool && this.cool[k] > now) return;
    this.cool[k] = now + cool;
    this.onSay(text, at, tone);
  }

  /** 困りごとが直った時の、うれしい声。bad は true=困っている／false=直った／null=どちらでもない */
  relief() {
    const fix = (k, bad, text, at) => {
      const w = this.was[k] || (this.was[k] = { n: 0, at: null });
      if (bad) { w.n++; if (at) w.at = at; } else if (bad === false) { if (w.n >= (k === 'jam' || k === 'crowd' ? 2 : 4)) this.say(text, w.at, 'good', 24, 're' + k); w.n = 0; w.at = null; }
    };
    const two = (v, hi, lo) => (v > hi ? true : v <= lo ? false : null), P = this.power, Q = this.water, G = this.trash;
    if (this.month >= this.grace) { fix('power', two(P.need / P.have, 1, 1), '電気がもどった！明るくなって、ひと安心。ありがとう！'); fix('water', two(Q.need / Q.have, 1, 1), '水が出た！おふろに入れるよ。ありがとう！'); }
    if (!this.calm) fix('trash', two(G.need / G.have, 1, 1), 'ゴミを集めに来てくれるようになった！街がきれいだね');
    if (this.pop > 200) fix('job', two(this.jobless, 0.08, 0.04), '仕事が見つかった！ありがとう！');
    if (!this.calm3 && this.pop > 1500) { fix('edu', two(this.lackEdu, 0.2, 0.08), 'みんなが学校に通えるようになったよ！', this.noEdu); fix('med', two(this.lackMed, 0.2, 0.08), '病院が近くなって、安心してくらせるよ！', this.noMed); }
    if (this.hour === 9 || this.hour === 19) {
      let w = null, v = 0; for (const e of this.roads.liveEdges()) if (e.len > 30) for (const d of [0, 1]) if (this.roads.load(e, d) > v) { v = this.roads.load(e, d); w = e; }
      const p = w && w.pts[w.pts.length >> 1]; fix('jam', two(v, 1, 0.8), '渋滞がなくなった！早く帰れるって、うれしいね！', p && Math.abs(p.x) < HALF ? { x: p.x, z: p.z } : null);
    }
    if (this.hour === 8 && this.transit && this.transit.lines.length) fix('crowd', two(Math.max(...this.transit.lines.map(l => l.load)), 1.35, 1), '満員だった電車やバスが、ゆったりになった！ありがとう！');
  }

  /** 住民の声 */
  voices() {
    if (this.pop > 150 && (this.hour === 9 || this.hour === 19)) {
      let worst = null, wl = 0.95;
      for (const e of this.roads.liveEdges()) if (!e.fixed && e.len > 30 && !this.roads.beyond(e)) for (const d of [0, 1]) {
        const v = this.roads.load(e, d);
        if (v > wl) { wl = v; worst = e; }
      }
      if (worst) {
        const p = worst.pts[Math.floor(worst.pts.length / 2)], q = worst.pts[Math.floor(worst.pts.length / 2) - 1] || p;
        this.say(this.hour === 9 ? '道がこんでいて、会社に遅れそう！' : '帰り道がこんでいて、なかなか帰れない…', { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, 'bad', 82, 'jam');
      }
    }
    if (this.hour === 9 && this.pop >= ROAD[HIGH].need && !this.roads.hasHigh) {
      const n = this.localOut.find(k => { const e = this.roads.edges[k.edges[0]]; return Math.max(this.roads.load(e, 0), this.roads.load(e, 1)) > 0.9; });
      if (n) this.say('となり町への道が、大渋滞だよ！「道」で高速道路が作れるよ', { x: Math.sign(n.x) * (HALF - 40), z: n.z }, 'bad', 200, 'needhigh');
    }
    if (this.hour === 8 && this.transit) {
      const l = this.transit.lines.slice().sort((a, b) => b.load - a.load)[0];
      if (l && l.load > 1.35) this.say(`${l.name}がぎゅうぎゅうで、つぶれそう！`, l.stops[l.stops.length - 1], 'bad', 60, 'crowd');
    }
    if (this.hour === 14 && this.pop >= 10000 && !this.port && this.money > 50 * OKU) this.say('飛行機に乗って旅行したいな。「施設」で空港が作れるよ', null, 'good', 480, 'port');
    if (this.hour === 10 && this.port && this.port.on) { const r = this.port.routes.find(r => r.D.need && !r.n && this.port.open(this, r)); if (r) this.say(`飛行機で${r.D.name}に行ってみたいな。空港の「行き先をえらぶ」で飛ばせるよ`, this.port, 'good', 720, 'fly' + r.D.k); }
    if (this.hour === 14 && this.port && !this.port.on) this.say('空港の入口に、道をつなげてね', this.port, 'bad', 48, 'portroad');
    if (this.hour === 10) {
      const v = this.trash.need / this.trash.have;
      if (this.calm) { if (v > 1 || (this.pop > FIRE_POP && !this.fac.some(l => l.f === 'engine'))) this.say('もうすぐゴミ集めと消防が必要になるよ。「施設」で用意しよう', null, 'bad', 40, 'grace2'); }
      else if (v > 1) this.say('ゴミを集めに来てくれないよ！「施設」でゴミ処理場をふやそう', null, 'bad', 44, 'trash');
      else if (v > 0.9) this.say('ゴミ処理場が、もうすぐいっぱいになりそう', null, 'bad', 70, 'trash2');
    }
    if (this.hour === 11 && this.pop > 1500) {
      const S = this.fac.filter(l => FAC[l.f].pupils), H = this.fac.filter(l => FAC[l.f].care), full = L => L.find(l => l.b.full > 1.15);
      if (this.calm3) { if (this.lackEdu > 0.3 || this.lackMed > 0.3) this.say('もうすぐ学校と病院が必要になるよ。「施設」で用意しよう', null, 'bad', 60, 'grace3'); }
      else if (this.month % 2 ? this.lackEdu > 0.2 : !(this.lackMed > 0.2) && this.lackEdu > 0.2) this.say('子どもが通える学校が、近くにほしいな', this.noEdu, 'bad', 70, 'school');
      else if (this.lackMed > 0.2) this.say('近くに病院がなくて、心配だな', this.noMed, 'bad', 70, 'care');
      else if (full(S)) this.say('学校の教室が、いっぱいだよ！', full(S), 'bad', 90, 'school2');
      else if (full(H)) this.say('病院がこんでいて、なかなかみてもらえないよ', full(H), 'bad', 90, 'care2');
    }
    if (this.hour % 6 === 1) {
      const calm = this.month < this.grace, word = calm ? 'もうすぐ電気と水が足りなくなるよ。「施設」で用意しよう' : null;
      const p = this.power.need / this.power.have, w = this.water.need / this.water.have;
      if (calm && (p > 1 || w > 1)) this.say(word, null, 'bad', 20, 'grace');
      else if (p > 1) this.say('停電だ！電気が足りないよ。「施設」で発電所をふやそう', null, 'bad', 23, 'power');
      else if (w > 1) this.say('水が出ないよ！「施設」で給水塔や浄水場をふやそう', null, 'bad', 23, 'water');
      else if (p > 0.88) this.say('電気がもうすぐ足りなくなりそう', null, 'bad', 60, 'power2');
      else if (w > 0.88) this.say('水がもうすぐ足りなくなりそう', null, 'bad', 60, 'water2');
    }
    if (this.hour === 15 && this.pop > 200) {
      let bad = null, bv = 16;
      for (const l of this.lots.list) if (l.zone === 1 && l.b) { const v = this.airAt(l.x, l.z); if (v > bv) { bv = v; bad = l; } }
      if (bad) this.say('けむりがくさくて、せきが出るよ…', bad, 'bad', 90, 'air');
    }
    if (this.hour === 12) {
      if (this.jobless > 0.08) this.say('働く場所が足りないよ。お店や工場をふやして！', null, 'bad', 70);
      else if (this.pop > 120 && this.jobs.shop < this.pop * 0.08) this.say('買い物をする場所がほしいな', null, 'bad', 70);
      else if (this.tax.home > 14) this.say('住民税が高くて、くらしが大変…', null, 'bad', 70);
      else if (this.pop > 300 && this.jobs.fill < 0.7) this.say('お店や工場で、働く人が足りません', null, 'bad', 90);
      else if (this.pop > 300 && this.sat > 74) this.say('この街はくらしやすいね！', null, 'good', 140);
    }
  }

  /** この土地がどうなっているかの説明 */
  explain(l) {
    if (!this.connected(l)) return 'となり町につながる道と、つながっていません';
    if (!l.zone) return 'まだ何の場所か決まっていません';
    if (!l.b) {
      const w = [0, this.want.home, this.want.shop, this.want.factory][l.zone];
      return w > 0.02 ? 'もうすぐ建物が建ちます' : `今は${ZONE_NAME[l.zone]}を建てたい人が少ないです`;
    }
    return '';
  }
}
