// 操作画面：指やマウスの動き、ボタン、お知らせ、お金の画面
import { ROAD } from './roads.js';
import { KIND, ZONE_NAME, LOT_W } from './buildings.js';
import { GOALS } from './sim.js';
import * as store from './save.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ZONES = { home: 1, shop: 2, factory: 3 };

/** お金を「3億5,200万円」の形にする */
export function yen(v) {
  const s = v < 0 ? '-' : '', m = Math.round(Math.abs(v) / 1e4), o = Math.floor(m / 1e4), r = m % 1e4;
  if (!m) return '0円';
  return s + (o ? o.toLocaleString() + '億' : '') + (r ? r.toLocaleString() + '万' : '') + '円';
}
const signed = v => (v >= 0 ? '+' : '') + yen(v);

export class UI {
  constructor(W) {
    this.W = W; this.tool = 'look'; this.roadType = 0; this.curve = false; this.snap = true;
    this.pts = new Map(); this.op = null; this.plan = null; this.bend = null; this.card = null;
    this.bind();
  }

  // ---------- はじめの画面 ----------
  title() {
    $('hud').hidden = true; $('title').hidden = false; $('panel').hidden = true;
    this.setTool('look');
    const box = $('slots'); box.innerHTML = '';
    for (const n of [1, 2, 3]) {
      const d = store.load(n), row = document.createElement('div'); row.className = 'slot';
      const c = d && d.city;
      row.innerHTML = c
        ? `<button>${esc(c.name)}<small>人口 ${Number(c.pop || 0).toLocaleString()}人・${Math.floor((c.month + 3) / 12) + 1}年目</small></button><button class="del" aria-label="${esc(c.name)}を消す"><svg><use href="#i-break"/></svg></button>`
        : `<button class="new">あたらしい街をつくる<small>セーブ${n}</small></button>`;
      row.children[0].onclick = () => {
        if (!c) return this.askName(n);
        try { this.W.start(n, d); } catch (e) { console.error(e); this.toast('データがこわれていて、開けませんでした'); }
      };
      if (c) row.children[1].onclick = () => this.confirm(`「${c.name}」を消しますか？`, '消すと、元にもどせません。', '消す', () => { store.erase(n); this.title(); }, true);
      box.append(row);
    }
    const load = document.createElement('button'); load.className = 'btn'; load.style.color = 'var(--ink)'; load.textContent = 'ファイルから読みこむ';
    load.onclick = () => $('file').click(); box.append(load);
  }
  askName(n) {
    this.panel(`<h2>街の名前を決めよう</h2><input type="text" id="nm" maxlength="14" placeholder="例：みどり市" autocomplete="off"><p>※本当の名前や住所は入れないでね</p><div class="row foot"><button class="btn" data-x>やめる</button><button class="btn main" id="ok">はじめる</button></div>`);
    const go = () => { const v = $('nm').value.trim() || 'みどり市'; this.close(); this.W.start(n, null, v); };
    $('ok').onclick = go; $('nm').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) go(); }; $('nm').focus();
  }
  begin() {
    const W = this.W, C = W.city;
    $('title').hidden = true; $('hud').hidden = false; $('voices').innerHTML = '';
    this.closeCard(); this.leaveRide(); this.setTool('look'); this.setHeat(false);
    C.onSay = (t, at, tone) => this.voice(t, at, tone);
    C.onGoal = g => { this.toast(`人口${g.pop.toLocaleString()}人！「${g.rank}」になりました`, 4500); };
    this.setSpeed(1); this.refresh();
  }

  // ---------- ボタン ----------
  bind() {
    const cv = $('view');
    cv.addEventListener('pointerdown', e => this.down(e)); cv.addEventListener('pointermove', e => this.moveP(e));
    for (const k of ['pointerup', 'pointercancel']) cv.addEventListener(k, e => this.up(e, k === 'pointercancel'));
    cv.addEventListener('wheel', e => { e.preventDefault(); if (this.W.view.ride) return; this.zoomAt(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY); }, { passive: false });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    for (const k of ['gesturestart', 'gesturechange']) document.addEventListener(k, e => e.preventDefault());
    $('tools').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.t) this.setTool(b.dataset.t === this.tool ? 'look' : b.dataset.t);
      if (b.dataset.a === 'heat') this.setHeat(!this.W.view.heat);
      if (b.dataset.a === 'budget') this.budget();
      if (b.dataset.a === 'ride') this.rideAny();
    };
    $('speed').onclick = e => { const b = e.target.closest('button'); if (b) this.setSpeed(+b.dataset.s); };
    $('moneyChip').onclick = () => this.budget(); $('menuBtn').onclick = () => this.menu();
    $('rideOff').onclick = () => this.leaveRide(); $('rideNext').onclick = () => this.rideAny();
    $('rideView').onclick = () => { const r = this.W.view.ride; if (r) { r.inside = !r.inside; r.look = r.up = 0; } };
    $('panel').addEventListener('click', e => { if (e.target === $('panel') || e.target.closest('[data-x]')) this.close(); });
    $('file').onchange = e => this.readFile(e.target.files[0]);
    addEventListener('keydown', e => {
      if (!this.W.playing || !$('panel').hidden) { if (e.key === 'Escape') this.close(); return; }
      if (e.key === ' ') { e.preventDefault(); this.setSpeed(this.W.speed ? 0 : 1); }
      if (e.key === 'Escape') { if (this.W.view.ride) this.leaveRide(); else this.setTool('look'); }
    });
  }
  setSpeed(s) { this.W.speed = s; for (const b of $('speed').children) b.classList.toggle('on', +b.dataset.s === s); }
  setTool(t) {
    this.tool = t; this.cancelOp(); this.bend = null; this.closeCard();
    for (const b of $('tools').querySelectorAll('[data-t]')) b.classList.toggle('on', b.dataset.t === t);
    const z = !!ZONES[t] || t === 'break';
    if (this.W.view.zoneMode !== z) { this.W.view.zoneMode = z; if (this.W.lots) this.W.lots.version++; }
    this.options();
  }
  options() {
    const o = $('options'), t = this.tool;
    o.hidden = t === 'look';
    const man = v => (v / 1e4) + '万円';
    if (t === 'road') {
      if (this.bend) {
        o.innerHTML = `<span>指でなぞって曲げてね</span><button class="btn" id="bNo">やめる</button><button class="btn main" id="bOk" ${this.plan && this.plan.ok ? '' : 'disabled'}>これで作る</button>`;
        $('bNo').onclick = () => { this.bend = null; this.cancelOp(); this.options(); }; $('bOk').onclick = () => this.build();
        return;
      }
      o.innerHTML = `<div class="seg" data-k="type"><button data-v="0">ふつうの道<small>1m ${man(ROAD[0].cost)}</small></button><button data-v="1">大通り<small>1m ${man(ROAD[1].cost)}</small></button></div>
        <div class="seg" data-k="curve"><button data-v="0">まっすぐ</button><button data-v="1">カーブ</button></div>
        <div class="seg" data-k="snap"><button data-v="1">マス目に合わせる</button><button data-v="0">自由</button></div>`;
      const cur = { type: this.roadType, curve: +this.curve, snap: +this.snap };
      for (const s of o.querySelectorAll('.seg')) for (const b of s.children) {
        b.classList.toggle('on', +b.dataset.v === cur[s.dataset.k]);
        b.onclick = () => { const v = +b.dataset.v; if (s.dataset.k === 'type') this.roadType = v; if (s.dataset.k === 'curve') this.curve = !!v; if (s.dataset.k === 'snap') this.snap = !!v; this.options(); };
      }
    } else if (ZONES[t]) o.innerHTML = `<span>道ぞいの土地をなぞって、${ZONE_NAME[ZONES[t]]}の場所を決めよう（無料）</span>`;
    else if (t === 'break') o.innerHTML = '<span>道や建物をタップでこわす。なぞると区画を消せるよ</span>';
  }

  // ---------- 指・マウス ----------
  down(e) {
    if (!this.W.playing) return;
    try { $('view').setPointerCapture(e.pointerId); } catch { /* 合成イベントでは使えないことがある */ }
    this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    if (this.pts.size === 1) {
      const rot = e.button === 2 || e.button === 1;
      this.op = { id: e.pointerId, kind: rot ? 'rotate' : 'wait', t: performance.now(), moved: false };
      if (!rot && this.tool === 'road' && !this.W.view.ride) this.roadDown(e);
    } else if (this.pts.size === 2) { this.cancelOp(); this.op = { kind: 'pinch' }; this.pinch = this.two(); }
  }
  two() {
    const [a, b] = [...this.pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), a: Math.atan2(b.y - a.y, b.x - a.x) };
  }
  moveP(e) {
    const p = this.pts.get(e.pointerId); if (!p || !this.op) return;
    const px = p.x, py = p.y; p.x = e.clientX; p.y = e.clientY;
    const V = this.W.view, dx = p.x - px, dy = p.y - py, op = this.op;
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > 8) op.moved = true;
    if (V.ride) { if (op.kind !== 'pinch') { V.ride.look = Math.max(-2.6, Math.min(2.6, V.ride.look + dx * 0.004)); V.ride.up = Math.max(-0.5, Math.min(1, V.ride.up + dy * 0.004)); } return; }
    if (op.kind === 'pinch') {
      if (this.pts.size < 2) return;
      const n = this.two(), o = this.pinch;
      this.pan(o.x, o.y, n.x, n.y); this.zoomAt(o.d / n.d, n.x, n.y);
      let da = n.a - o.a; da = Math.atan2(Math.sin(da), Math.cos(da));
      V.want.yaw += da; this.pinch = n; return;
    }
    if (op.kind === 'rotate') { V.want.yaw -= dx * 0.006; V.want.tilt += dy * 0.004; return; }
    if (op.kind === 'road') return this.roadMove(e);
    if (!op.moved) return;
    if (op.kind === 'wait') op.kind = ZONES[this.tool] || this.tool === 'break' ? 'paint' : 'pan';
    if (op.kind === 'paint') this.paint(px, py, p.x, p.y); else if (op.kind === 'pan') this.pan(px, py, p.x, p.y);
  }
  up(e, cancel) {
    const p = this.pts.get(e.pointerId); this.pts.delete(e.pointerId);
    const op = this.op;
    if (!op) return;
    if (op.kind === 'pinch') { if (this.pts.size === 0) this.op = null; return; }
    if (e.pointerId !== op.id) return;
    this.op = null;
    if (cancel) { this.cancelOp(); return; }
    if (op.kind === 'road') return this.roadUp();
    if (op.kind === 'wait' && !op.moved && p && !this.W.view.ride) this.tap(p.x, p.y);
  }
  cancelOp() { this.op = null; if (!this.bend) { this.plan = null; this.W.view.showPlan(null); } $('tag').hidden = true; }
  pan(x0, y0, x1, y1) {
    const V = this.W.view, a = V.ground(x0, y0), b = V.ground(x1, y1);
    if (!a || !b) return;
    const m = V.cam.dist * 0.5, k = v => Math.max(-m, Math.min(m, v));
    V.want.x += k(a.x - b.x); V.want.z += k(a.z - b.z);
    V.cam.x = V.want.x; V.cam.z = V.want.z; V.move(0);
  }
  zoomAt(f, x, y) {
    const V = this.W.view, w = V.want, d0 = w.dist, g = V.ground(x, y);
    w.dist = Math.max(45, Math.min(1500, d0 * f));
    if (g) { const k = 1 - w.dist / d0; w.x += (g.x - w.x) * k; w.z += (g.z - w.z) * k; }
  }

  // ---------- 道を引く ----------
  snapPoint(px, py, from) {
    const V = this.W.view, R = this.W.roads, g = V.ground(px, py);
    if (!g) return null;
    const r = Math.max(9, Math.min(26, V.cam.dist * 0.026));
    const n = R.nearestNode(g.x, g.z, r); if (n && !n.outside) return { x: n.x, z: n.z };
    let p = g;
    if (this.snap) {
      p = { x: Math.round(g.x / 20) * 20, z: Math.round(g.z / 20) * 20 };
      if (from) {
        // 上下・左右・ななめ45度に近ければ、ぴったりその向きにする
        const dx = g.x - from.x, dz = g.z - from.z, a = Math.atan2(dz, dx), q = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
        if (Math.abs(a - q) < 0.2) {
          const c = Math.cos(q), s = Math.sin(q), diag = Math.abs(c) > 0.1 && Math.abs(s) > 0.1, st = diag ? 20 * Math.SQRT2 : 20;
          let l = dx * c + dz * s; l = Math.max(0, Math.round(l / st) * st);
          p = { x: from.x + c * l, z: from.z + s * l };
          const e = R.nearestEdge(g.x, g.z, r);
          if (e) { const h = this.rayHit(from, c, s, e.e, e); if (h) return h; }
          return p;
        }
      }
    }
    const e = R.nearestEdge(g.x, g.z, r);
    if (e && !e.e.fixed) {
      if (this.snap && e.e.straight) { const q = R.nearestEdge(p.x, p.z, 11); if (q && q.e === e.e) return { x: q.x, z: q.z }; }
      return { x: e.x, z: e.z };
    }
    return p;
  }
  /** まっすぐのばした線が、今ある道にぶつかる場所 */
  rayHit(o, c, s, e, near) {
    let best = null;
    for (let i = 1; i < e.pts.length; i++) {
      const u = e.pts[i - 1], v = e.pts[i], sx = v.x - u.x, sz = v.z - u.z, den = c * sz - s * sx;
      if (Math.abs(den) < 1e-6) continue;
      const t = ((u.x - o.x) * sz - (u.z - o.z) * sx) / den, g = ((u.x - o.x) * s - (u.z - o.z) * c) / den;
      if (t > 10 && g >= 0 && g <= 1) { const x = o.x + c * t, z = o.z + s * t, d = Math.hypot(x - near.x, z - near.z); if (d < 40 && (!best || d < best.d)) best = { x, z, d }; }
    }
    return best && { x: best.x, z: best.z };
  }
  roadDown(e) {
    if (this.bend) { this.op.kind = 'road'; this.op.start = null; return; }
    const p = this.snapPoint(e.clientX, e.clientY, null); if (!p) return;
    this.op.kind = 'road'; this.op.start = p;
  }
  roadMove(e) {
    const V = this.W.view;
    if (this.bend) {
      if (!this.op.moved) return;
      const g = V.ground(e.clientX, e.clientY); if (!g) return;
      this.bend.f = g; this.makePlan(e.clientX, e.clientY); return;
    }
    if (!this.op.moved) return;
    const p = this.snapPoint(e.clientX, e.clientY, this.op.start); if (!p) return;
    this.op.end = p;
    this.plan = this.W.roads.plan(this.op.start.x, this.op.start.z, p.x, p.z, null, this.roadType);
    V.showPlan(this.plan); this.tag(e.clientX, e.clientY);
  }
  roadUp() {
    const V = this.W.view, op = this.op;
    $('tag').hidden = true;
    if (this.bend) { this.options(); return; }
    if (!this.plan) { V.showPlan(null); return; }
    void op;
    if (this.curve) {
      const P = this.plan;
      if (P.len < 30) { this.toast('もう少し長く引いてね'); this.cancelOp(); return; }
      this.bend = { ax: P.ax, az: P.az, bx: P.bx, bz: P.bz, f: { x: (P.ax + P.bx) / 2, z: (P.az + P.bz) / 2 } };
      this.makePlan(); this.options(); return;
    }
    this.build();
  }
  makePlan(x, y) {
    const b = this.bend;
    // 指の場所を道が通るように、曲がりぐあいを決める
    const c = { x: 2 * b.f.x - (b.ax + b.bx) / 2, z: 2 * b.f.z - (b.az + b.bz) / 2 };
    const flat = Math.hypot(b.f.x - (b.ax + b.bx) / 2, b.f.z - (b.az + b.bz) / 2) < 3;
    this.plan = this.W.roads.plan(b.ax, b.az, b.bx, b.bz, flat ? null : c, this.roadType);
    this.plan.handle = b.f; this.W.view.showPlan(this.plan);
    if (x != null) this.tag(x, y);
  }
  tag(x, y) {
    const t = $('tag'), P = this.plan; t.hidden = false;
    const poor = P.ok && P.cost > this.W.city.money;
    t.textContent = P.ok ? `${Math.round(P.len)}m　${yen(P.cost)}${P.water ? '（橋つき）' : ''}${poor ? '　お金が足りない' : ''}` : P.reason;
    t.classList.toggle('ng', !P.ok || poor);
    t.style.transform = `translate(${Math.min(innerWidth - 250, Math.max(8, x + 18))}px, ${Math.max(8, y - 62)}px)`;
  }
  build() {
    const P = this.plan, W = this.W, C = W.city;
    this.bend = null; this.plan = null; W.view.showPlan(null);
    if (this.tool === 'road') this.options();
    if (!P) return;
    if (!P.ok) return this.toast(P.reason);
    if (P.cost > C.money) return this.toast(C.loan < C.loanMax ? 'お金が足りません。「お金」から借りることもできるよ' : 'お金が足りません');
    C.money -= P.cost; W.roads.commit(P);
    const lost = W.roadsChanged();
    if (lost) this.toast(`道を通すために、建物が${lost}けんなくなりました`);
    this.refresh();
  }

  // ---------- 区画・こわす ----------
  paint(x0, y0, x1, y1) {
    const V = this.W.view, r = Math.max(6, Math.min(30, V.cam.dist * 0.028)), n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 12);
    for (let i = 0; i <= n; i++) { const g = V.ground(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); if (g) this.W.lots.paint(g.x, g.z, r, ZONES[this.tool] || 0); }
  }
  tap(x, y) {
    const W = this.W, V = W.view, g = V.ground(x, y); if (!g) return;
    if (ZONES[this.tool]) {
      const l = W.lots.at(g.x, g.z);
      if (!l) this.toast('道ぞいの、四角い土地をぬってね'); else if (l.b) this.toast('もう建物があるよ'); else { l.zone = ZONES[this.tool]; W.lots.version++; }
      return;
    }
    if (this.tool === 'break') return this.breakAt(g);
    if (this.tool !== 'look') return;
    // 車が近くにあれば車を選ぶ
    let best = null, bd = 30;
    if (V.cam.dist < 700) for (const c of W.traffic.cars) { const s = V.screen(c.x, 1, c.z), d = Math.hypot(s.x - x, s.y - y); if (s.ok && d < bd) { bd = d; best = c; } }
    if (best) return this.showCar(best);
    const hit = this.pickBuilding(x, y) || W.lots.at(g.x, g.z), e = W.roads.nearestEdge(g.x, g.z, 9);
    if (hit && (hit.b || hit.zone)) return this.showLot(hit);
    if (e && e.d < ROAD[e.e.type].hw) return this.showRoad(e.e);
    this.closeCard();
  }
  /** 高い建物のかべをタップしても選べるように、視線にそって調べる */
  pickBuilding(x, y) {
    const V = this.W.view, g = V.ground(x, y), o = V.camera.position; if (!g) return null;
    for (let h = 90; h >= 0; h -= 3) { const t = h / o.y, l = this.W.lots.at(g.x + (o.x - g.x) * t, g.z + (o.z - g.z) * t); if (l && l.b && this.height(l) >= h) return l; }
    return null;
  }
  height(l) { return [[7, 9, 28, 68], [5, 15, 27, 80], [7, 11, 15]][l.zone - 1][l.b.lv]; }
  breakAt(g) {
    const W = this.W, l = W.lots.at(g.x, g.z), r = W.roads.nearestEdge(g.x, g.z, 10);
    if (r && r.d < ROAD[r.e.type].hw) {
      if (r.e.fixed) return this.toast('となり町への道は、こわせないよ');
      const n = W.lots.list.filter(k => k.e === r.e.id && k.b).length;
      const go = () => { if (!W.roads.edges[r.e.id]) return; W.roads.removeEdge(r.e.id); W.roads.refresh(); W.roadsChanged(); this.refresh(); };
      return n ? this.confirm('この道をこわしますか？', `道ぞいの建物${n}けんも、いっしょになくなります。`, 'こわす', go, true) : go();
    }
    if (l && (l.b || l.zone)) W.lots.clear(l);
  }

  // ---------- 説明カード ----------
  showCard(html) { const c = $('card'); c.innerHTML = `<button class="x" aria-label="閉じる">×</button>${html}`; c.hidden = false; c.querySelector('.x').onclick = () => this.closeCard(); }
  closeCard() { this.card = null; $('card').hidden = true; }
  showLot(l) {
    this.card = { lot: l };
    const C = this.W.city, b = l.b;
    if (!b) return this.showCard(`<h3>${l.zone ? ZONE_NAME[l.zone] + 'の予定地' : '空き地'}</h3><p>${C.explain(l)}</p>`);
    const K = KIND[l.zone][b.lv], home = l.zone === 1;
    let h = `<h3>${K.name}</h3>`;
    if (b.build < 1) h += `<p>工事中…… ${Math.round(b.build * 100)}%</p>`;
    else {
      h += `<dl><dt>${home ? '住んでいる人' : '働いている人'}</dt><dd>${Math.round(b.occ)} / ${K.cap}人</dd><dt>満足度</dt><dd class="${b.sat < 45 ? 'bad' : 'good'}">${Math.round(b.sat)}</dd>`;
      if (home) {
        if (b.min) h += `<dt>会社までの時間</dt><dd>約${Math.max(1, Math.round(b.min))}分</dd>`;
        const N = { tax: '住民税', jam: '道のこみぐあい', job: '仕事の少なさ', shop: 'お店の少なさ', noise: '大通りの音' };
        for (const k in b.why || {}) { const v = Math.round(b.why[k]); if (v) h += `<dt>・${N[k]}</dt><dd class="${v < 0 ? 'bad' : 'good'}">${v > 0 ? '+' : ''}${v}</dd>`; }
      }
      h += '</dl>';
      const ex = C.explain(l), g = C.canGrow(l);
      h += `<p>${ex || (g === true ? 'もっと大きな建物に建てかえられそうです' : g)}</p>`;
    }
    this.showCard(h);
  }
  showRoad(e) {
    this.card = { road: e };
    const W = this.W, v = Math.max(W.roads.load(e, 0), W.roads.load(e, 1)), word = v < 0.4 ? 'すいている' : v < 0.7 ? 'ふつう' : v < 0.95 ? 'こんでいる' : '渋滞';
    const up = W.roads.upgradeCost(e);
    this.showCard(`<h3>${e.fixed ? 'となり町への道' : ROAD[e.type].name}</h3><dl><dt>こみぐあい</dt><dd class="${v >= 0.7 ? 'bad' : 'good'}">${word}（${Math.round(v * 100)}%）</dd><dt>車の速さ</dt><dd>時速 約${Math.round(Math.min(W.roads.speed(e, 0), W.roads.speed(e, 1)) * 3.6)}km</dd><dt>長さ</dt><dd>${Math.round(e.len)}m</dd></dl>
      ${e.fixed ? '' : `<div class="row">${e.type === 0 ? `<button class="btn main" id="cUp">大通りに広げる（${yen(up)}）</button>` : ''}</div>`}`);
    const b = $('cUp');
    if (b) b.onclick = () => {
      if (W.roads.edges[e.id] !== e) return this.closeCard();
      if (W.city.money < up) return this.toast('お金が足りません');
      W.city.money -= up; W.roads.setType(e, 1); W.roads.refresh(); W.traffic.roadsChanged(); this.showRoad(e); this.refresh();
    };
  }
  carText(c) {
    const place = p => (p.outside ? 'となり町' : p.b && p.zone ? KIND[p.zone][p.b.lv].name : '街の中');
    return { go: `会社へ（${place(c.to)}）`, back: '家に帰るところ', shop: `買い物へ（${place(c.to)}）`, truck: `荷物を運ぶ（${place(c.to)}へ）` }[c.kind];
  }
  showCar(c) {
    this.card = { car: c };
    this.showCard(`<h3>${c.kind === 'truck' ? 'トラック' : c.name + 'さんの車'}</h3><dl><dt>行き先</dt><dd>${this.carText(c)}</dd><dt>今の速さ</dt><dd>時速${Math.round(c.v * 3.6)}km</dd></dl><div class="row"><button class="btn main" id="cRide">この車に乗る</button></div>`);
    $('cRide').onclick = () => this.enterRide(c);
  }

  // ---------- 車に乗る ----------
  rideAny() {
    const cur = this.W.view.ride && this.W.view.ride.car;
    const L = this.W.traffic.cars.filter(c => c !== cur && !c.gone && c.path.length - c.i > 2);
    if (!L.length) return this.toast('まだ乗れる車がいないよ。人がふえると走りはじめるよ');
    this.enterRide(L[Math.floor(Math.random() * L.length)]);
  }
  enterRide(c) {
    const o = this.W.view.ride;
    if (c.gone) return this.toast('もう着いてしまったみたい');
    this.setTool('look'); this.closeCard();
    this.W.view.ride = { car: c, inside: o ? o.inside : false, look: 0, up: 0, dx: c.dx, dz: c.dz };
    $('hud').classList.add('riding'); $('ride').hidden = false;
  }
  leaveRide() {
    const V = this.W.view, r = V.ride; V.ride = null;
    $('hud').classList.remove('riding'); $('ride').hidden = true;
    if (r) { Object.assign(V.want, { x: r.car.x, z: r.car.z, dist: 170 }); Object.assign(V.cam, V.want); }
  }
  frame() {
    const V = this.W.view, r = V.ride;
    if (r) {
      if (r.car.gone) { this.toast(r.car.wait > 150 ? '渋滞で動けなくて、あきらめて帰りました…' : r.car.kind === 'truck' ? '荷物がとどきました！' : `${r.car.name}さん、とうちゃく！`); this.leaveRide(); return; }
      $('rideName').textContent = r.car.kind === 'truck' ? 'トラック' : r.car.name + 'さんの車';
      $('rideInfo').textContent = `${this.carText(r.car)}　時速${Math.round(r.car.v * 3.6)}km`;
    }
  }

  // ---------- 数字の表示 ----------
  refresh() {
    const C = this.W.city; if (!this.W.playing) return;
    $('cityName').textContent = C.name; $('rank').textContent = C.rank; $('pop').textContent = C.pop.toLocaleString();
    const d = C.date; $('date').textContent = `${d.year}年目 ${d.month}月 ${d.hour}時`;
    $('money').textContent = yen(C.money); $('money').className = C.money < 0 ? 'bad' : '';
    const b = C.budget().total; $('flow').textContent = `月 ${signed(b)}`; $('flow').className = b < 0 ? 'bad' : 'good';
    $('sat').textContent = C.pop ? Math.round(C.sat) : '-'; $('sat').className = C.pop && C.sat < 45 ? 'bad' : '';
    [C.want.home, C.want.shop, C.want.factory].forEach((v, i) => { $('w' + (i + 1)).style.height = Math.max(0, v) * 100 + '%'; });
    this.goal();
    const k = this.card;
    if (k && !$('card').matches(':active')) { if (k.car) { if (k.car.gone) this.closeCard(); else this.showCar(k.car); } else if (k.lot) { if (k.lot.alive) this.showLot(k.lot); else this.closeCard(); } else if (k.road) { if (this.W.roads.edges[k.road.id] === k.road) this.showRoad(k.road); else this.closeCard(); } }
  }
  goal() {
    const { city: C, roads: R, lots: L } = this.W;
    let t, p;
    let len = 0; for (const e of R.liveEdges()) if (!e.fixed && R.nodes[e.a].ok) len += e.len;
    const n = [0, 0, 0, 0]; for (const l of L.list) n[l.zone]++;
    if (C.best < 100 && len < 760) { t = '①「道」をえらんで、今ある道の先からのばそう'; p = (len - 560) / 200; }
    else if (C.best < 100 && n[1] < 10) { t = '②「住宅」をえらんで、道ぞいの土地をなぞろう'; p = n[1] / 10; }
    else if (C.best < 100 && (n[2] < 3 || n[3] < 4)) { t = '③「お店」と「工場」の場所も決めよう'; p = (Math.min(3, n[2]) + Math.min(4, n[3])) / 7; }
    else { const g = GOALS[C.goal]; if (!g) { t = '大都市になりました！どこまで育つかな？'; p = 1; } else { t = `つぎの目標：人口${g.pop.toLocaleString()}人で「${g.rank}」`; p = C.pop / g.pop; } }
    if ($('goalText').textContent !== t) $('goalText').textContent = t;
    $('goalBar').style.width = Math.max(0, Math.min(1, p)) * 100 + '%';
  }
  voice(text, at, tone) {
    const b = document.createElement('button'); b.className = `voice ${tone}`; b.textContent = text;
    if (at) { const s = document.createElement('small'); s.textContent = 'タップして見に行く'; b.append(s); }
    b.onclick = () => { if (at && !this.W.view.ride) Object.assign(this.W.view.want, { x: at.x, z: at.z, dist: 260 }); b.remove(); };
    const box = $('voices'); box.prepend(b); while (box.children.length > 3) box.lastChild.remove();
    setTimeout(() => b.remove(), 11000);
  }
  toast(t, ms = 2600) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(this._t); this._t = setTimeout(() => e.classList.remove('on'), ms); }
  setHeat(on) { this.W.view.setHeat(on); $('heatkey').hidden = !on; $('tools').querySelector('[data-a=heat]').classList.toggle('on', on); }

  // ---------- 画面いっぱいのパネル ----------
  panel(html) { $('panelBody').innerHTML = html; $('panel').hidden = false; }
  close() { $('panel').hidden = true; }
  confirm(h, t, ok, fn, red) {
    this.panel(`<h2>${esc(h)}</h2><p>${esc(t)}</p><div class="row foot"><button class="btn" data-x>やめる</button><button class="btn ${red ? 'red' : 'main'}" id="ok">${esc(ok)}</button></div>`);
    $('ok').onclick = () => { this.close(); fn(); };
  }
  budget() {
    const C = this.W.city, OKU = 1e8;
    const tax = [['home', '住民税'], ['shop', 'お店の税'], ['factory', '工場の税']];
    this.panel(`<h2>街のお金</h2><div class="taxes">${tax.map(([k, n]) => `<label>${n}<input type="range" min="0" max="30" step="1" value="${C.tax[k]}" data-k="${k}"><output>${C.tax[k]}%</output></label>`).join('')}</div>
      <p>9%くらいがふつう。高くすると収入はふえるけれど、人やお店がへりやすくなるよ。</p>
      <h3>1か月の見こみ</h3><table id="bt"></table>
      <h3>借りているお金：<span id="ln"></span></h3><p>利子はなし。返すまで金額は変わらないので、好きな時に返そう。</p>
      <div class="row"><button class="btn" data-b="1">1億円借りる</button><button class="btn" data-b="5">5億円借りる</button><button class="btn" data-r="1">1億円返す</button><button class="btn" data-r="all">返せるだけ返す</button></div><p id="lm"></p>
      <div class="row foot"><button class="btn main" data-x>閉じる</button></div>`);
    const draw = () => {
      const b = C.budget(), row = (n, v, c = '') => `<tr class="${c}"><td>${n}</td><td class="${v < 0 ? 'bad' : ''}">${signed(v)}</td></tr>`;
      $('bt').innerHTML = row('住民税', b.home) + row('お店の税', b.shop) + row('工場の税', b.factory) + row('道の修理', b.road) + row('学校・ごみ集めなどの費用', b.service) + row('合計', b.total, 'sum');
      $('ln').textContent = yen(C.loan); $('lm').textContent = `あと${yen(C.loanMax - C.loan)}まで借りられます（人口がふえると、もっと借りられる）`;
      for (const q of $('panelBody').querySelectorAll('[data-b]')) q.disabled = C.loan >= C.loanMax;
      for (const q of $('panelBody').querySelectorAll('[data-r]')) q.disabled = !C.loan || C.money <= 0;
      this.refresh();
    };
    for (const i of $('panelBody').querySelectorAll('input')) i.oninput = () => { C.tax[i.dataset.k] = +i.value; i.nextElementSibling.textContent = i.value + '%'; C.demand(); draw(); };
    for (const q of $('panelBody').querySelectorAll('[data-b]')) q.onclick = () => { C.borrow(+q.dataset.b * OKU); draw(); };
    for (const q of $('panelBody').querySelectorAll('[data-r]')) q.onclick = () => { C.repay(q.dataset.r === 'all' ? Infinity : +q.dataset.r * OKU); draw(); };
    draw();
  }
  menu() {
    const W = this.W, q = W.quality;
    this.panel(`<h2>メニュー</h2>
      <h3>画面の重さ</h3><div class="seg" id="qs"><button data-q="auto">おまかせ</button><button data-q="light">軽い</button><button data-q="pretty">きれい</button></div><p>今は1秒に約${Math.round(W.fps)}コマ・車${W.traffic.cars.length}台・歩く人${W.traffic.walkers.length}人</p>
      <h3>空の明るさ</h3><div class="seg" id="ds"><button data-d="0">昼と夜がある</button><button data-d="1">ずっと昼</button></div>
      <h3>街のデータ</h3><p>自動で、この端末の中に保存しています。ブラウザのデータを消すと街も消えるので、大事な街はファイルに書き出しておこう。</p>
      <div class="row"><button class="btn" id="mS">今すぐ保存</button><button class="btn" id="mE">ファイルに書き出す</button><button class="btn" id="mT">はじめの画面へ</button></div>
      <h3>動かし方</h3><p>1本指でなぞる：動かす ／ 2本指：広げる・せばめる・回す<br>マウス：左ボタンで動かす、右ボタンで回す、ホイールで近づく</p>
      <div class="row foot"><button class="btn main" data-x>閉じる</button></div>`);
    const mark = () => { for (const b of $('qs').children) b.classList.toggle('on', b.dataset.q === W.quality); for (const b of $('ds').children) b.classList.toggle('on', !!+b.dataset.d === W.always); };
    for (const b of $('qs').children) b.onclick = () => { W.setQuality(b.dataset.q); mark(); };
    for (const b of $('ds').children) b.onclick = () => { W.always = !!+b.dataset.d; mark(); };
    $('mS').onclick = () => this.toast(W.saveNow() ? '保存しました' : '保存できませんでした'); $('mE').onclick = () => store.exportFile(W); $('mT').onclick = () => { this.close(); W.stop(); };
    mark(); void q;
  }
  async readFile(f) {
    $('file').value = ''; if (!f) return;
    let d; try { d = JSON.parse(await f.text()); } catch { return this.toast('このファイルは読めませんでした'); }
    const n = [1, 2, 3].find(k => !store.load(k));
    if (!n) return this.toast('セーブがいっぱいです。先にどれかを消してね');
    try { this.W.start(n, d); this.toast('読みこみました'); } catch (e) { console.error(e); this.W.playing = false; this.title(); this.toast('このゲームの保存データではないみたい'); }
  }
}
void LOT_W;
