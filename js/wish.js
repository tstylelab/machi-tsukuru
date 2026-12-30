// 住民のお願い。街の様子を見て、内容を決める。一度に2つまで。時間切れや罰はない
import { HALF } from './terrain.js';
const MAX = 2, MAN = 1e4;
const REST = 30, GAP = 48, SKIP = 40;   // つぎのお願いまでの時間：かなえた後／1つ受けている時／やめた後
const AGAIN = 240;                      // 同じ種類のお願いが、また来るまでの時間（10か月）
const WAIT = 240;                       // 引きうけないまま置いておくと、しずかに消えるまでの時間

const pc = v => `${Math.round(v * 100)}%`;
const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
/** お願いした人の家。建てかわっていても、近くの家で調べる */
const home = (C, w) => {
  let best = null, bd = 60;
  for (const l of C.lots.list) if (l.zone === 1 && l.b && !l.b.vac && l.b.build >= 1) { const d = near(l, w); if (d < bd) { bd = d; best = l; } }
  return best;
};
/** 条件に合う家を、いくつか調べて1つえらぶ */
const seek = (C, ok) => {
  const L = C.lots.list, H = []; if (!L.length) return null;
  for (let i = 0; i < 260 && H.length < 40; i++) { const l = L[Math.floor(Math.random() * L.length)]; if (l.zone === 1 && l.b && !l.b.vac && l.b.build >= 1 && C.connected(l)) H.push(l); }
  return H.find(ok) || null;
};
const atHome = (C, ok) => { const l = seek(C, ok); return l && { x: l.x, z: l.z }; };
/** 家で調べるお願い。家がなくなったら終わり */
const byHome = f => (C, w) => { const l = home(C, w); return l ? f(C, w, l) : null; };
const outRoad = (C, w) => [...C.roads.liveEdges()].filter(e => e.fixed && !C.roads.nodes[e.a].hi && Math.sign(e.x0 + e.x1) === Math.sign(w.x) && Math.abs(e.z0 - w.z) < 8);
const top = (C, e) => Math.max(C.roads.load(e, 0), C.roads.load(e, 1));

// pop=この人口から／m=お礼の大きさ／hold=この時間つづいたら、かなったことにする
// find=お願いが生まれる場所（ないときは null）／now=今の様子 {ok, p:進みぐあい0〜1, say:今の数字}（場所がなくなったら null）
export const WISH = {
  park: {
    pop: 250, m: 0.9, hold: 1, name: '公園で遊びたい', text: '家の近くに、遊べる公園か、おまいりできる神社がほしいな。', goal: '近くに公園か神社を作る', hint: '「施設」→「くらし」', thanks: '公園ができた！毎日遊びに行くよ！',
    find: C => atHome(C, l => C.joy(l) === 0), now: byHome((C, w, l) => { const v = C.joy(l); return { ok: v > 3, p: v / 3, say: v > 0 ? 'もう少し近くに' : 'まだない' }; }),
  },
  shop: {
    pop: 300, m: 1, hold: 2, name: '買い物に行きたい', text: 'お店が少なくて、買い物がたいへん。もっとお店をふやしてほしいな。', goal: 'お店をふやす', hint: '「お店」の場所をふやそう', thanks: 'お店がふえて、買い物が楽しくなったよ！',
    find: C => (C.jobs.shop < C.pop * 0.1 ? {} : null), now: C => { const v = C.jobs.shop / Math.max(1, C.pop * 0.13); return { ok: v >= 1, p: v, say: `必要な数の${pc(Math.min(1, v))}` }; },
  },
  job: {
    pop: 300, m: 1.2, hold: 6, name: '仕事がしたい', text: '仕事をさがしているけれど、なかなか見つからないんだ。', goal: '仕事がない人を3%より少なくする', hint: '「お店」や「工場」をふやそう', thanks: '仕事が見つかった！がんばって働くよ！',
    find: C => (C.jobless > 0.08 ? {} : null), now: C => ({ ok: C.jobless < 0.03, p: 1 - (C.jobless - 0.03) / 0.12, say: `仕事がない人 ${pc(C.jobless)}` }),
  },
  tax: {
    pop: 200, m: 0.7, hold: 1, name: '税金を安くして', text: '住民税が高くて、おこづかいがへっちゃった。少し安くならないかな。', goal: '住民税を9%までにする', hint: '「お金」で変えられるよ', thanks: '税金が安くなって助かった！',
    find: C => (C.tax.home > 12 ? {} : null), now: C => ({ ok: C.tax.home <= 9, p: 1 - (C.tax.home - 9) / 12, say: `今は${C.tax.home}%` }),
  },
  name: {
    pop: 600, m: 0.4, hold: 1, name: '町に名前をつけて', text: 'ぼくたちの住んでいる所には、まだ名前がないんだ。すてきな名前をつけてほしいな。', goal: 'このあたりに地区の名前をつける', hint: '「地区」をえらんで、近くをタップ', thanks: 'いい名前！この町がもっと好きになったよ！',
    find: C => atHome(C, l => !C.areas.some(a => near(a, l) < 260)), now: (C, w) => ({ ok: C.areas.some(a => near(a, w) < 220), p: 0, say: 'まだ名前がない' }),
  },
  koban: {
    pop: 1000, m: 1, hold: 1, name: '交番がほしい', text: '夜道がちょっとこわいな。おまわりさんが近くにいてくれたら安心なのに。', goal: '近くに交番か警察署を作る', hint: '「施設」→「安全」', thanks: 'おまわりさんがいると、夜も安心だね！',
    find: C => (C.calm ? null : atHome(C, l => C.cover(l) < 0.2)), now: byHome((C, w, l) => { const v = C.cover(l); return { ok: v >= 0.5, p: v * 2, say: v ? 'もう少し近くに' : 'まだない' }; }),
  },
  air: {
    pop: 400, m: 1.4, hold: 12, name: '空気をきれいに', text: 'けむりがくさくて、まどを開けられないんだ。空気をきれいにしてほしいな。', goal: w => `家のまわりの、空気のよごれを${w.v}までへらす`, hint: '「調べる」→「空気のよごれ」で原因をさがそう。「お金」に、けむりをへらす決まりもあるよ', thanks: '空気がおいしい！まどを開けて、しんこきゅう！',
    find: C => { const l = seek(C, k => C.airAt(k.x, k.z) > 14); if (!l) return null; const b = Math.round(C.airAt(l.x, l.z)); return { x: l.x, z: l.z, b, v: Math.round(b * 0.55) }; }, now: (C, w) => { const v = C.airAt(w.x, w.z); return { ok: v <= w.v, p: (w.b - v) / Math.max(1, w.b - w.v), say: `今のよごれ ${Math.ceil(v)}` }; },
  },
  edu: {
    pop: 1500, m: 1.6, hold: 2, name: '学校に通いたい', text: '学校が遠すぎるか、教室がいっぱいで、ちゃんと通えないんだ。', goal: '家から通える小中学校を用意する', hint: '「施設」→「学校」。「調べる」で、とどいていない所がわかるよ', thanks: '学校に通えるようになった！友だちができたよ！', kid: true,
    find: C => (C.calm3 ? null : atHome(C, l => l.b.edu < 0.3)), now: byHome((C, w, l) => ({ ok: l.b.edu >= 0.55, p: l.b.edu / 0.55, say: l.b.edu ? 'もう少し通いやすく' : '通えない' })),
  },
  med: {
    pop: 2200, m: 1.5, hold: 2, name: '近くに病院を', text: 'おばあちゃんが病院に通うのに、遠くてたいへんなんだ。', goal: '家から通える病院を用意する', hint: '「施設」→「病院」。「調べる」で、とどいていない所がわかるよ', thanks: 'おばあちゃんが、歩いて病院に行けるようになったよ！',
    find: C => (C.calm3 ? null : atHome(C, l => l.b.med < 0.3)), now: byHome((C, w, l) => ({ ok: l.b.med >= 0.55, p: l.b.med / 0.55, say: l.b.med ? 'もう少し通いやすく' : '通えない' })),
  },
  sat: {
    pop: 1000, m: 1.5, hold: 12, name: 'もっと住みやすく', text: 'この街は好きだけど、こまっている人も多いみたい。みんながにこにこの街にしてほしいな。', goal: w => `街の満足度を${w.v}にする`, hint: '家をタップすると、何にこまっているかがわかるよ', thanks: 'みんなの顔が明るくなった！この街に住んでよかった！',
    find: C => (C.sat < 68 ? { v: Math.min(75, Math.round(C.sat) + 7), b: Math.round(C.sat) } : null), now: (C, w) => ({ ok: C.sat >= w.v, p: (C.sat - w.b) / Math.max(1, w.v - w.b), say: `今は${Math.floor(C.sat)}` }),
  },
  vac: {
    pop: 1000, m: 1.2, hold: 2, name: '空き家をへらして', text: '近所に空き家がふえて、なんだかさみしいな。', goal: w => `街の空き家を${w.v}けんまでにする`, hint: '空き家をタップすると、直すか、こわすかをえらべるよ', thanks: '町に明かりがもどってきた！にぎやかになったね！',
    find: C => { if (C.vacs < 6) return null; const l = C.lots.list.find(k => k.b && k.b.vac); return l && { x: l.x, z: l.z, v: Math.floor(C.vacs / 2), b: C.vacs }; }, now: (C, w) => ({ ok: C.vacs <= w.v, p: (w.b - C.vacs) / Math.max(1, w.b - w.v), say: `今は${C.vacs}けん` }),
  },
  jam: {
    pop: 800, m: 2, hold: 24, name: '渋滞をなくして', text: '毎日この道がこんでいて、時間ばっかりかかるんだ。なんとかならないかな。', goal: 'この道のこみぐあいを、丸1日80%より下にする', hint: '大通りや6車線にする、別の道を作る、バスや電車を通す…どれがきくかな？', thanks: '道がすいすい！家族とごはんを食べる時間がふえたよ！',
    find: C => { let b = null, v = 0.95; for (const e of C.roads.liveEdges()) if (!e.fixed && e.len > 30 && top(C, e) > v && !C.roads.beyond(e)) { v = top(C, e); b = e; } if (!b) return null; const p = b.pts, i = p.length >> 1, a = p[i - 1] || p[i]; return { x: (p[i].x + a.x) / 2, z: (p[i].z + a.z) / 2 }; },
    now: (C, w) => { const r = C.roads.nearestEdge(w.x, w.z, 14) || C.roads.nearestHigh(w.x, w.z, 14); if (!r) return null; const v = top(C, r.e); return { ok: v < 0.8, p: 0.05, say: `今のこみぐあい ${pc(v)}` }; },
  },
  out: {
    pop: 1500, m: 2.5, hold: 24, name: 'となり町へ早く行きたい', text: 'となり町の会社に行く道が、いつも大渋滞なんだ。', goal: 'となり町への道のこみぐあいを、丸1日80%より下にする', hint: '街の中に仕事をふやす、となり町へ電車を通す、高速道路を作る…いろいろな方法があるよ', thanks: 'となり町まで、あっという間！早起きしなくてよくなったよ！',
    find: C => { for (const e of C.roads.liveEdges()) if (e.fixed && !C.roads.nodes[e.a].hi && top(C, e) > 0.9) return { x: Math.sign(e.x0 + e.x1) * (HALF - 40), z: e.z0 }; return null; },
    now: (C, w) => { const E = outRoad(C, w); if (!E.length) return null; const v = Math.max(...E.map(e => top(C, e))); return { ok: v < 0.8, p: 0.05, say: `今のこみぐあい ${pc(v)}` }; },
  },
  min: {
    pop: 1200, m: 1.8, hold: 12, name: '会社まで早く行きたい', text: w => `会社まで${w.b}分もかかるんだ。もっと早く着けたらいいのに。`, goal: w => `会社までの時間を${w.v}分より短くする`, hint: '近くに仕事を作るか、まわり道をしなくてすむ道を作ろう', thanks: '朝、ゆっくりごはんを食べられるようになったよ！',
    find: C => { const l = seek(C, k => k.b.min >= 6); return l && { x: l.x, z: l.z, b: Math.round(l.b.min), v: Math.round(l.b.min * 0.75) }; }, now: byHome((C, w, l) => ({ ok: l.b.min > 0 && l.b.min < w.v, p: (w.b - l.b.min) / Math.max(1, w.b - w.v), say: `今は約${Math.max(1, Math.round(l.b.min))}分` })),
  },
  bus: {
    pop: 1500, m: 1.4, hold: 1, name: 'バス停か駅がほしい', text: '車を運転できないから、出かけるのがたいへん。近くにバスか電車が来てくれないかな。', goal: '歩いて行ける所に、バス停か駅を作る', hint: '「バス電車」で路線を作ろう', thanks: 'バスや電車で、どこへでも行けるね！',
    find: C => (C.transit ? atHome(C, l => C.transit.access(l) === 0) : null), now: byHome((C, w, l) => { const v = C.transit ? C.transit.access(l) : 0; return { ok: v > 0, p: 0, say: 'まだ近くにない' }; }),
  },
  crowd: {
    pop: 3000, m: 1.8, hold: 24, name: 'ぎゅうぎゅうはイヤ', text: w => `${w.line}がいつも満員で、つぶれそう。ゆったり乗りたいな。`, goal: w => `${w.line}のこみぐあいを、丸1日100%までにする`, hint: '「バス電車」の路線をタップして、本数や車両をふやそう', thanks: 'すわって乗れるようになった！外のけしきがよく見えるよ！',
    find: C => { const l = C.transit && C.transit.lines.find(k => k.load > 1.3); return l && { line: l.name, x: l.stops[l.stops.length - 1].x, z: l.stops[l.stops.length - 1].z }; }, now: (C, w) => { const l = C.transit && C.transit.lines.find(k => k.name === w.line); return l ? { ok: l.load <= 1, p: 0.05, say: `今のこみぐあい ${pc(l.load)}` } : null; },
  },
  rail: {
    pop: 4000, m: 2, hold: 1, name: '電車に乗ってみたい', text: 'この街には、まだ電車がないんだ。まどから街をながめてみたいな。', goal: '電車の路線を1つ作る', hint: '「バス電車」→「電車」', thanks: '電車だ！いちばん前の席に乗ったよ！', kid: true,
    find: C => (C.transit && !C.transit.rails.length && C.money > 12e8 ? {} : null), now: C => ({ ok: !!C.transit && C.transit.rails.length > 0, p: 0, say: 'まだない' }),
  },
  fly: {
    pop: 13000, m: 2.5, hold: 1, name: '飛行機を見てみたい', text: 'この街から、飛行機が飛んだらかっこいいな！', goal: '空港を作って、道とつなぐ', hint: '「施設」→「空港」', thanks: '飛行機が飛んだ！大きくなったらパイロットになる！', kid: true,
    find: C => (!C.port && C.money > 50e8 ? {} : null), now: C => ({ ok: !!C.port && !!C.port.on, p: C.port ? 0.5 : 0, say: C.port ? '道をつなげよう' : 'まだない' }),
  },
};

const str = (v, w) => (typeof v === 'function' ? v(w) : v);
export const wishText = (w, k) => str(WISH[w.k][k], w);

export class Wishes {
  constructor(city) {
    this.c = city; this.list = []; this.next = 0; this.no = {}; this.done = 0; this.id = 1;
    this.on = () => {};  // 画面に知らせる：new=とどいた done=かなった gone=なくなった
  }
  get time() { return this.c.month * 24 + this.c.hour; }
  has(w) { return this.list.includes(w); }

  /** お礼のお金。街が大きいほどふえる */
  pay(k) { return Math.round(Math.min(4e8, 2000 * MAN + this.c.pop * 2500) * WISH[k].m / (100 * MAN)) * 100 * MAN; }

  /** 1時間ごと：かなったかを調べて、新しいお願いを出す */
  hour() {
    const C = this.c, t = this.time;
    for (const w of this.list.slice()) {
      const K = WISH[w.k], r = K.now(C, w);
      if (!r) { this.drop(w, REST); this.on(w, 'gone'); continue; }
      w.n = r.ok ? w.n + 1 : 0;
      this.look(w, r);
      if (w.n >= K.hold) this.finish(w);
      else if (!w.yes && t - w.t > WAIT) this.drop(w, 1);
    }
    if (C.pop < 200 || this.list.length >= MAX || (C.hour !== 9 && C.hour !== 18)) return;
    if (!this.next) this.next = t + 12;
    if (t >= this.next) this.make();
  }
  /** 画面に出す、今の様子 */
  look(w, r = WISH[w.k].now(this.c, w)) {
    if (!r) return;
    const H = WISH[w.k].hold; w.say = r.say;
    w.p = r.ok ? Math.max(0.5, H > 1 ? 0.5 + w.n / H * 0.5 : 1) : Math.max(0, Math.min(0.5, (r.p || 0) * 0.5));
    if (r.ok && H > 1 && w.n < H) w.say += `　あと${H - w.n}時間つづけば、かなうよ`;
  }
  make() {
    const C = this.c, t = this.time, O = [];
    for (const k in WISH) if (C.pop >= WISH[k].pop && !(this.no[k] > t) && !this.list.some(w => w.k === k)) O.push(k);
    while (O.length) {
      const k = O.splice(Math.floor(Math.random() * O.length), 1)[0], f = WISH[k].find(C); if (!f) continue;
      const w = { id: this.id++, k, yes: false, n: 0, t, who: Math.floor(Math.random() * 1e6), pay: this.pay(k), p: 0, say: '', ...f };
      const r = WISH[k].now(C, w); if (!r || r.ok) continue; // もうかなっている
      this.look(w, r); this.list.push(w); this.next = t + GAP; this.on(w, 'new'); return w;
    }
    this.next = t + 8; return null;
  }
  accept(w) { if (this.has(w)) w.yes = true; }
  drop(w, rest = SKIP) { this.list = this.list.filter(v => v !== w); this.no[w.k] = this.time + AGAIN; this.next = Math.max(this.next, this.time + rest); }
  finish(w) {
    const C = this.c; this.drop(w, REST); this.done++; C.money += w.pay;
    for (const l of C.lots.list) if (l.zone === 1 && l.b) l.b.sat = Math.min(100, l.b.sat + (w.x !== undefined && near(l, w) < 170 ? 10 : 2)); // 近くの人ほどうれしい
    this.on(w, 'done');
  }

  pack() { const r = v => (v === undefined ? undefined : Math.round(v * 100) / 100); return { list: this.list.map(({ id, k, yes, n, t, who, pay, x, z, v, b, line }) => ({ id, k, yes, n, t, who, pay, x: r(x), z: r(z), v, b, line })), next: this.next, no: this.no, done: this.done }; }
  unpack(d) {
    const num = (v, a, b, def) => (Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : def), o = d && typeof d === 'object' ? d : {};
    this.list = []; this.no = {}; this.next = num(o.next, 0, 1e8, 0); this.done = num(o.done, 0, 1e6, 0) | 0;
    for (const k in WISH) if (o.no && Number.isFinite(o.no[k])) this.no[k] = o.no[k];
    for (const w of (Array.isArray(o.list) ? o.list : []).slice(0, MAX)) {
      if (!w || !Object.hasOwn(WISH, w.k) || this.list.some(v => v.k === w.k)) continue;
      const q = { id: this.id++, k: w.k, yes: !!w.yes, n: num(w.n, 0, 99, 0) | 0, t: num(w.t, 0, 1e8, 0), who: num(w.who, 0, 1e6, 1) | 0, pay: num(w.pay, 0, 2e9, 0), p: 0, say: '' };
      if (Number.isFinite(w.x) && Number.isFinite(w.z)) { q.x = num(w.x, -HALF - 100, HALF + 100, 0); q.z = num(w.z, -HALF - 100, HALF + 100, 0); }
      if (Number.isFinite(w.v)) q.v = num(w.v, 0, 1e6, 0); if (Number.isFinite(w.b)) q.b = num(w.b, 0, 1e6, 0);
      if (w.line !== undefined) q.line = String(w.line).slice(0, 20);
      this.list.push(q);
    }
  }
}
