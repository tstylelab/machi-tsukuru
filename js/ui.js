// 操作画面：指やマウスの動き、ボタン、お知らせ、お金の画面
import { ROAD, HIGH, BIG, pointAt } from './roads.js';
import { KIND, FAC, ZONE_NAME, MOVE, moveCost, running } from './buildings.js';
import { isWater, ground, setGround, digCheck, digVolume, fillCheck, fillVolume, blockAt, DIG, HALF } from './terrain.js';
import { moodOf, portrait, newLook } from './people.js';
import { NAMES } from './traffic.js';
import { WISH, wishText } from './wish.js';
import { Album, MAX, showAlbum } from './album.js';
import { TRANSIT, COLORS, GAP, LINES } from './transit.js';
import { VERSION } from './version.js';

const WHY = { tax: '住民税', jam: '道のこみぐあい', job: '仕事の少なさ', shop: 'お店の少なさ', noise: '大通りや高速道路の音', power: '停電', water: '断水', air: '空気のよごれ', joy: '公園や神社', trash: 'たまったゴミ', crime: 'どろぼうの心配', vac: '近くの空き家', crowd: '満員のバスや電車', near: '駅やバス停の近さ', plane: '飛行機の音', school: '学校', care: '病院' };
import { Airport, PORT } from './airport.js';
import { GOALS } from './sim.js';
import { SHOT, FAR } from './render.js';
import { drawGraph } from './graph.js';
import * as store from './save.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ZONES = { home: 1, shop: 2, factory: 3 };
/** 音のファイル（sounds/）。v=大きさ gap=次に鳴らせるまでの秒 song=曲 low=曲の間は鳴らさない。元はお父さんの「タアンツ・クエスト」の音 */
const SOUND = {
  build: { f: ['build'], v: 0.3, gap: 0.25 }, move: { f: ['move'], v: 0.4, gap: 0.3 }, buy: { f: ['buy'], v: 0.5, gap: 0.3 }, line: { f: ['line'], v: 0.4, gap: 0.5 },
  wish: { f: ['wish1', 'wish2', 'wish3'], v: 0.35, gap: 1, song: true, low: true }, goal: { f: ['goal'], v: 0.42, gap: 1, song: true }, bad: { f: ['bad'], v: 0.25, gap: 25, low: true },
};

/** お金を「3億5,200万円」の形にする */
export function yen(v) {
  const s = v < 0 ? '-' : '', m = Math.round(Math.abs(v) / 1e4), o = Math.floor(m / 1e4), r = m % 1e4;
  if (!m) return '0円';
  return s + (o ? o.toLocaleString() + '億' : '') + (r ? r.toLocaleString() + '万' : '') + '円';
}
const signed = v => (v >= 0 ? '+' : '') + yen(v);

/** 新しい施設ができた時の、住民の声 */
const NEWS = { school: '学校ができた！明日から楽しみ！', uni: '大学だ！たくさん勉強するぞ！', clinic: '近くに診療所ができて、安心だね', hospital: '大きな病院ができた！たよりになるね', park: '公園ができた！遊びに行こう！', shrine: 'おまいりに行こう！', koban: 'おまわりさん、よろしくね！', police: '警察署ができて、心強いね', engine: '消防署だ！消防車がかっこいい！', wind: '風車がまわってる！', solar: 'お日さまで電気ができるんだって！', dump: 'これで街がきれいになるね', burn: 'これで街がきれいになるね' };
/** お願いした人。番号が同じなら、いつも同じ顔と名前になる */
const person = w => { let s = w.who + 1; const dice = () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; }; dice(); return { look: newLook(WISH[w.k].kid, dice), name: NAMES[w.who % NAMES.length] }; };

/** 施設をこわした時など、街の数をすぐ数え直す */
const C0 = W => W.city.scan();

export class UI {
  constructor(W) {
    this.W = W; this.tool = 'look'; this.roadType = 0; this.linkHigh = true; this.curve = false; this.snap = true;
    this.pts = new Map(); this.op = null; this.plan = null; this.bend = null; this.card = null; this.pick = new Set(); this.fac = 'wind'; this.kind = '電気'; this.draft = { kind: 'bus', pts: [], link: true, bend: false }; this.labs = [];
    try { Object.assign(W, JSON.parse(localStorage.getItem('machi-set') || '{}')); } catch { /* 設定が読めない時は、はじめの設定で動かす */ }
    if (W.sound === undefined) W.sound = true;
    this.bind();
    // 「調べる」のらんを、道具の説明のすぐ上に置く
    const up = () => { const r = $('options').getBoundingClientRect(); if (r.height) $('hud').style.setProperty('--ob', `${Math.round(innerHeight - r.top + 8)}px`); };
    new ResizeObserver(up).observe($('options')); addEventListener('resize', up);
  }

  keep() { const { sound, always } = this.W; try { localStorage.setItem('machi-set', JSON.stringify({ sound, always })); } catch { /* 保存できなくても遊べる */ } }
  /** 音を出す道具。はじめて画面にさわった時に用意して、音のファイルを読んでおく */
  sound() {
    const A = this.audio || (this.audio = new AudioContext()); if (A.state === 'suspended') A.resume();
    if (!this.snd) {
      this.snd = {}; const names = Object.values(SOUND).flatMap(s => s.f);
      (async () => { for (const n of names) try { this.snd[n] = await A.decodeAudioData(await (await fetch(`sounds/${n}.mp3`)).arrayBuffer()); } catch (e) { console.warn('音が読めませんでした', n, e); } })();
    }
    return A;
  }
  /** 効果音。SOUND にある物は音のファイル、ほかの短い音はその場で作る */
  beep(kind) {
    if (!this.W.sound) return;
    try {
      const A = this.sound(), S = SOUND[kind], t = A.currentTime, h = this.heard || (this.heard = {});
      if (S) {
        if (t < (h[kind] ?? -99) + S.gap || (S.low && t < (this.song || 0))) return; // 続けて鳴りすぎない・お祝いの曲のじゃまをしない
        const list = S.f.filter(n => this.snd[n] && (S.f.length === 1 || n !== this.lastSong)), n = list[Math.floor(Math.random() * list.length)];
        if (n) {
          h[kind] = t; const s = A.createBufferSource(), g = A.createGain(); s.buffer = this.snd[n]; g.gain.value = S.v;
          if (S.song) { // 曲は1つずつ。前の曲は、すぐ小さくして止める
            const o = this.playing; if (o) { o.g.gain.setTargetAtTime(0, t, 0.05); o.s.stop(t + 0.3); }
            this.playing = { s, g }; this.song = t + s.buffer.duration; this.lastSong = n; s.onended = () => { if (this.playing && this.playing.s === s) this.playing = null; };
          } else s.playbackRate.value = 0.96 + Math.random() * 0.08; // 毎回少しだけ高さを変えて、あきないように
          s.connect(g).connect(A.destination); s.start(t); return;
        }
      }
      ({ build: [330, 440], move: [330, 440], buy: [523, 659, 784], line: [523, 659, 784, 1047], wish: [523, 659, 784, 1047], goal: [523, 659, 784, 1047], no: [233, 185], bad: [392, 330], tap: [520], snap: [1175, 784] }[kind] || []).forEach((f, i) => {
        const o = A.createOscillator(), g = A.createGain(), at = t + i * 0.08; o.type = 'sine'; o.frequency.setValueAtTime(f * 1.12, at); o.frequency.exponentialRampToValueAtTime(f, at + 0.04);
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(kind === 'tap' ? 0.08 : 0.12, at + 0.006); g.gain.exponentialRampToValueAtTime(0.001, at + (kind === 'tap' ? 0.09 : 0.15));
        o.connect(g).connect(A.destination); o.start(at); o.stop(at + 0.18);
      });
    } catch { /* 音が出せない端末でも遊べる */ }
  }
  no(t) { this.beep('no'); this.toast(t); }
  /** カメラのボタン。今見ている景色をとる */
  shutter() {
    const W = this.W; if (!W.playing || !W.album.ready) return;
    if (!W.snap()) return this.no(`自分の写真は${MAX}枚までです。アルバムで、いらない写真を消してね`);
    const f = $('flash'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); this.beep('snap'); this.toast(`写真をとりました（${W.album.mine.length}/${MAX}枚）`, 1800);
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
        try { this.W.start(n, d); } catch (e) { console.error(e); this.toast(e.newer ? '新しい版で作った街だよ。先にゲームを新しくしてね' : 'データがこわれていて、開けませんでした'); }
      };
      if (c) row.children[1].onclick = () => this.confirm(`「${c.name}」を消しますか？`, '街と、アルバムの写真が消えます。元にはもどせません。', '消す', () => { store.erase(n); Album.erase(c.aid); this.title(); }, true);
      box.append(row);
    }
    const load = document.createElement('button'); load.className = 'btn'; load.style.color = 'var(--ink)'; load.textContent = 'ファイルから読みこむ';
    load.onclick = () => $('file').click(); box.append(load);
    if (this.W.install) {
      const app = document.createElement('button'); app.className = 'btn app'; app.textContent = 'ホーム画面にアプリとして入れる';
      app.onclick = async () => { const p = this.W.install; this.W.install = null; try { await p.prompt(); await p.userChoice; } catch (e) { console.warn(e); } this.title(); };
      box.append(app);
    }
  }
  askName(n) {
    this.panel(`<h2>街の名前を決めよう</h2><input type="text" id="nm" maxlength="14" placeholder="例：みどり市" autocomplete="off"><p>※本当の名前や住所は入れないでね</p><div class="row foot"><button class="btn" data-x>やめる</button><button class="btn main" id="ok">はじめる</button></div>`);
    const go = () => { const v = $('nm').value.trim() || 'みどり市'; this.close(); this.W.start(n, null, v); };
    $('ok').onclick = go; $('nm').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) go(); }; $('nm').focus();
  }
  begin() {
    const W = this.W, C = W.city;
    $('title').hidden = true; $('hud').hidden = false; $('voices').innerHTML = '';
    this.closeCard(); this.leaveRide(); this.setTool('look'); this.setLayer('');
    if (C.grace > C.month) this.toast('ゲームが新しくなりました！「施設」で、電気・水・ゴミ集め・消防を用意してね', 7000);
    else if (C.calm) this.toast('ゲームが新しくなりました！1年のうちに「施設」でゴミ処理場と消防署を建ててね', 7000);
    C.onSay = (t, at, tone) => this.voice(t, at, tone);
    C.onGoal = g => this.party(g);
    C.wishes.on = (w, how) => this.wishNews(w, how); this.wdone = []; this.wkey = ''; this.lastGoal = null; $('fest').hidden = true;
    this.setSpeed(1); this.refresh();
  }

  // ---------- ボタン ----------
  bind() {
    const cv = $('view');
    addEventListener('pointerup', () => { if (this.W.sound) try { this.sound(); } catch { /* 音が出せない端末でも遊べる */ } }, { once: true });
    cv.addEventListener('pointerdown', e => this.down(e)); cv.addEventListener('pointermove', e => this.moveP(e));
    for (const k of ['pointerup', 'pointercancel']) cv.addEventListener(k, e => this.up(e, k === 'pointercancel'));
    cv.addEventListener('wheel', e => { e.preventDefault(); if (this.W.view.ride) return; this.zoomAt(Math.exp(e.deltaY * 0.0012), e.clientX, e.clientY); }, { passive: false });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    for (const k of ['gesturestart', 'gesturechange']) document.addEventListener(k, e => e.preventDefault());
    $('tools').onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.t) this.setTool(b.dataset.t === this.tool ? 'look' : b.dataset.t);
      if (b.dataset.a === 'layer') { const o = $('layers').hidden; this.setLayer(o ? 'heat' : ''); }
      if (b.dataset.a === 'budget') this.budget();
      if (b.dataset.a === 'ride') this.rideMenu();
    };
    $('speed').onclick = e => { const b = e.target.closest('button'); if (b) this.setSpeed(+b.dataset.s); };
    $('layers').onclick = e => { const b = e.target.closest('[data-l]'); if (b) this.setLayer(b.dataset.l); };
    $('util').onclick = () => this.setLayer(this.W.view.layer === 'util' ? '' : 'util');
    $('undo').onclick = () => { this.setTool('look'); if (this.W.undo()) { this.beep('tap'); this.toast('ひとつ前にもどしました'); this.refresh(); } else this.no('もどせるものがないよ'); };
    $('snap').onclick = () => this.shutter(); this.W.album.onFail = () => this.toast('写真を保存できませんでした。端末のあき容量をたしかめてね', 5000);
    $('satChip').onclick = $('sign').onclick = $('graphBtn').onclick = () => this.graph();
    $('moneyChip').onclick = () => this.budget(); $('menuBtn').onclick = () => this.menu();
    $('rideOff').onclick = () => this.leaveRide(); $('rideNext').onclick = () => this.rideAny(); // 同じ種類の、ほかの乗り物へ
    $('rideView').onclick = () => { const r = this.W.view.ride; if (r) { r.inside = (r.inside + 1) % (this.seat(r.car) ? 3 : 2); r.look = r.up = 0; this.toast([ 'うしろから見る', r.car.look ? 'この人の目で見る' : r.car.kind === 'plane' ? '操縦席' : '運転席', '窓の席'][r.inside], 1200); } };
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
    const z = !!ZONES[t] || t === 'break' || t === 'fac' || t === 'move';
    if (t !== 'move') this.W.view.moving = null;
    this.draft.pts = []; this.draft.plan = null; if (this.W.transit) this.W.view.setLines(t === 'transit' || this.W.view.layer === 'line');
    this.portDraft = null; this.W.view.setPortPlan(null);
    this.W.view.landMode = t === 'land'; this.labKey = ''; this.pick.clear(); this.digShow();
    if (t === 'land' && this.W.playing) this.W.view.want.dist = Math.max(this.W.view.want.dist, 1300);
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
      o.innerHTML = `<div class="seg" data-k="type"><button data-v="0">ふつうの道<small>1m ${man(ROAD[0].cost)}</small></button><button data-v="1">大通り<small>1m ${man(ROAD[1].cost)}</small></button><button data-v="3">6車線の大通り<small>1m ${man(ROAD[BIG].cost)}</small></button><button data-v="2">高速道路${this.W.city.best < ROAD[HIGH].need ? '🔒' : ''}<small>1m ${man(ROAD[HIGH].cost)}</small></button></div>${this.roadType === HIGH ? '<div class="seg" data-k="link"><button data-v="1">坂で道につなぐ</button><button data-v="0">高いまま</button></div>' : ''}
        <div class="seg" data-k="curve"><button data-v="0">まっすぐ</button><button data-v="1">カーブ</button></div>
        <div class="seg" data-k="snap"><button data-v="1">マス目に合わせる</button><button data-v="0">自由</button></div>`;
      const cur = { link: +this.linkHigh, type: this.roadType, curve: +this.curve, snap: +this.snap };
      for (const s of o.querySelectorAll('.seg')) for (const b of s.children) {
        b.classList.toggle('on', +b.dataset.v === cur[s.dataset.k]);
        b.onclick = () => { const v = +b.dataset.v; if (s.dataset.k === 'type') { this.roadType = v; if (v === BIG) this.toast('大通りと同じ幅で、車線が多い道だよ。今ある道をなぞると、建物はそのままで6車線になるよ', 5000); if (v === HIGH) this.toast(this.W.city.best < ROAD[HIGH].need ? `高速道路は、人口が${ROAD[HIGH].need.toLocaleString()}人になると作れるよ` : '道から道へ、線を引いてね。東か西のはしまで引くと、となり町につながるよ', 5000); } if (s.dataset.k === 'link') this.linkHigh = !!v; if (s.dataset.k === 'curve') this.curve = !!v; if (s.dataset.k === 'snap') this.snap = !!v; this.options(); };
      }
    } else if (ZONES[t]) o.innerHTML = `<span>道ぞいの土地をなぞって、${ZONE_NAME[ZONES[t]]}の場所を決めよう（無料）</span>`;
    else if (t === 'land') o.innerHTML = '<span>青い土地をタップすると買えるよ。となりから順番に広げよう</span>';
    else if (t === 'dig') {
      const n = this.pick.size, sea = this.sea;
      o.innerHTML = n ? `<span>${n}か所・${yen(this.digCost)}</span><button class="btn" id="dNo">やめる</button><button class="btn main" id="dOk">${sea ? 'うめ立てる' : '平らにする'}</button>`
        : `<div class="seg"><button data-sea="0" class="${sea ? '' : 'on'}">山をけずる</button><button data-sea="1" class="${sea ? 'on' : ''}">海をうめる</button></div><span>${this.digCan ? `黄色い${sea ? '海' : '山'}をなぞって、${sea ? 'うめる' : '平らにする'}所をえらんでね（2本指で景色が動くよ）` : sea ? 'うめられる海がないよ。「土地」で、南の海のそばを買ってね' : 'けずれる山がないよ。「土地」で、山のそばを買ってね'}</span>`;
      for (const b of o.querySelectorAll('[data-sea]')) b.onclick = () => { this.sea = b.dataset.sea === '1'; this.beep('tap'); this.digShow(); this.options(); };
      if (n) { $('dNo').onclick = () => { this.pick.clear(); this.digShow(); this.options(); }; $('dOk').onclick = () => this.dig(); }
    }
    else if (t === 'name') o.innerHTML = '<span>名前をつけたい場所をタップしてね</span>';
    else if (t === 'transit') this.transitOptions(o);
    else if (t === 'fac') {
      if (this.portDraft) return this.portOptions(o);
      const pop = this.W.city.pop, kinds = [...new Set(Object.values(FAC).map(F => F.kind))];
      o.innerHTML = `<div class="seg">${kinds.map(k => `<button data-kind="${k}" class="${k === this.kind ? 'on' : ''}">${k}</button>`).join('')}</div><div class="facs">${Object.entries(FAC).filter(([, F]) => F.kind === this.kind).map(([k, F]) => `<button data-f="${k}" class="${k === this.fac ? 'on' : ''}">${F.name}${F.need > pop ? '🔒' : ''}<small>${yen(F.cost)}・毎月${yen(F.keep)}</small><small>${F.power ? `電気 ${F.power.toLocaleString()}人ぶん` : F.water ? `水 ${F.water.toLocaleString()}人ぶん` : F.trash ? `ゴミ ${F.trash.toLocaleString()}人ぶん` : F.fire ? '火事の時に消防車が出る' : F.safe ? `${F.r}mまで見守る` : F.pupils ? `${F.pupils}人が通える・${F.r}mまで` : F.care ? `${F.care.toLocaleString()}人をみる・${F.r}mまで` : F.uni ? '店と工場の税が6%ふえる' : F.port ? '650mの滑走路。海の上にも作れる' : 'まわりの家がうれしい'}${F.dirty ? '・けむり' : ''}${F.wet ? '・川か海の近く' : ''}</small></button>`).join('')}</div>`;
      for (const b of o.querySelectorAll('[data-kind]')) b.onclick = () => { this.kind = b.dataset.kind; this.fac = Object.keys(FAC).find(k => FAC[k].kind === this.kind); this.options(); if (this.kind === '空港') this.toast('空港を置きたい場所をタップしてね', 3500); };
      for (const b of o.querySelectorAll('[data-f]')) b.onclick = () => { this.fac = b.dataset.f; for (const c of b.parentNode.children) c.classList.toggle('on', c === b); if (FAC[this.fac].port) this.toast('空港を置きたい場所をタップしてね', 3500); };
    }
    else if (t === 'move') this.moveOptions(o);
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
    if (op.kind === 'wait') op.kind = ZONES[this.tool] || this.tool === 'break' ? 'paint' : this.tool === 'dig' ? 'dig' : 'pan';
    if (op.kind === 'dig') this.digPaint(px, py, p.x, p.y); else if (op.kind === 'paint') this.paint(px, py, p.x, p.y); else if (op.kind === 'pan') this.pan(px, py, p.x, p.y);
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
    const V = this.W.view, a = V.ground(x0, y0), b = V.ground(x1, y1); V.follow = null;
    if (!a || !b) return;
    const m = V.cam.dist * 0.5, k = v => Math.max(-m, Math.min(m, v));
    V.want.x += k(a.x - b.x); V.want.z += k(a.z - b.z);
    V.cam.x = V.want.x; V.cam.z = V.want.z; V.move(0);
  }
  zoomAt(f, x, y) {
    const V = this.W.view, w = V.want, d0 = w.dist, g = V.ground(x, y);
    w.dist = Math.max(9, Math.min(FAR, d0 * f));
    if (g) { const k = 1 - w.dist / d0; w.x += (g.x - w.x) * k; w.z += (g.z - w.z) * k; }
  }

  // ---------- 道を引く ----------
  snapPoint(px, py, from) {
    const V = this.W.view, R = this.W.roads, g = V.ground(px, py);
    if (!g) return null;
    const r = Math.max(9, Math.min(26, V.cam.dist * 0.026)), high = this.roadType === HIGH;
    if (high) { // 今ある高速道路と、街の東西のはしに、ぴったり合わせる
      const k = V.pickHigh(px, py, Math.max(13, r)); if (k && !k.e.fixed) { const m = R.nearestNode(k.x, k.z, 30, true); return m ? { x: m.x, z: m.z } : { x: k.x, z: k.z }; }
      if (Math.abs(g.x) > HALF - 50) return { x: Math.sign(g.x) * HALF, z: from && this.snap && Math.abs(g.z - from.z) < 30 ? from.z : this.snap ? Math.round(g.z / 20) * 20 : g.z };
    }
    const tie = !high || this.linkHigh;
    const n = tie && R.nearestNode(g.x, g.z, r); if (n && !n.outside) return { x: n.x, z: n.z };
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
          const e = tie && R.nearestEdge(g.x, g.z, r);
          if (e) { const h = this.rayHit(from, c, s, e.e, e); if (h) return h; }
          return p;
        }
      }
    }
    const e = tie && R.nearestEdge(g.x, g.z, r);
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
  /** 6車線の大通りは、建物をこわさない。じゃまな建物がある時は、引けない */
  vet(P) { if (P.ok && P.type === BIG) { const n = this.W.lots.blockers(P); if (n) { P.ok = false; P.reason = `建物が${n}けんあるよ。よけて引いてね`; } } return P; }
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
    this.plan = this.vet(this.W.roads.plan(this.op.start.x, this.op.start.z, p.x, p.z, null, this.roadType, this.linkHigh));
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
    this.plan = this.vet(this.W.roads.plan(b.ax, b.az, b.bx, b.bz, flat ? null : c, this.roadType, this.linkHigh));
    this.plan.handle = b.f; this.W.view.showPlan(this.plan);
    if (x != null) this.tag(x, y);
  }
  tag(x, y) {
    const t = $('tag'), P = this.plan; t.hidden = false;
    const poor = P.ok && P.cost > this.W.city.money;
    t.textContent = P.ok ? `${Math.round(P.len)}m　${yen(P.cost)}${P.water ? '（橋つき）' : ''}${P.tunnel ? '（トンネルつき）' : ''}${poor ? '　お金が足りない' : ''}` : P.reason;
    t.classList.toggle('ng', !P.ok || poor);
    t.style.transform = `translate(${Math.min(innerWidth - 250, Math.max(8, x + 18))}px, ${Math.max(8, y - 62)}px)`;
  }
  build() {
    const P = this.plan, W = this.W, C = W.city;
    this.bend = null; this.plan = null; W.view.showPlan(null);
    if (this.tool === 'road') this.options();
    if (!P) return;
    if (!P.ok) return this.no(P.reason);
    const high = P.type === HIGH;
    if (high && C.best < ROAD[HIGH].need) return this.no(`高速道路は、人口が${ROAD[HIGH].need.toLocaleString()}人になると作れるよ`);
    if (P.cost > C.money) return this.no(C.loan < C.loanMax ? 'お金が足りません。「お金」から借りることもできるよ' : 'お金が足りません');
    const go = () => {
      W.mark(); this.beep('build');
      C.money -= P.cost; const made = W.roads.commit(P);
      const lost = W.roadsChanged();
      if (high) {
        W.transit.change(); const n = made ? W.roads.exits(made) : 0;
        this.toast(n > 1 ? `高速道路ができました！${P.out ? 'となり町にもつながったよ' : '車が走りはじめるよ'}` : '高速道路ができました！出入口が2か所になると、車が走るよ。はじを、ふつうの道か、となり町につなげてね', 5000);
      } else if (lost) this.toast(`道を通すために、建物が${lost}けんなくなりました`);
      this.refresh();
    };
    const hit = high ? W.lots.hitBy(P).length : 0;
    return hit ? this.confirm('高速道路を作りますか？', `高速道路の下になる建物${hit}けんが、なくなります。ねだんは${yen(P.cost)}です。`, '作る', go) : go();
  }

  // ---------- 区画・こわす ----------
  paint(x0, y0, x1, y1) {
    const V = this.W.view, r = Math.max(6, Math.min(30, V.cam.dist * 0.028)), n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 12);
    for (let i = 0; i <= n; i++) { const g = V.ground(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n); if (g) this.W.lots.paint(g.x, g.z, r, ZONES[this.tool] || 0); }
  }
  tap(x, y) {
    const W = this.W, V = W.view;
    if (this.tool === 'dig') return this.digPaint(x, y, x, y, true);
    const g = V.ground(x, y); if (!g) return;
    if (ZONES[this.tool]) {
      const l = W.lots.at(g.x, g.z);
      if (!l) this.toast('道ぞいの、四角い土地をぬってね'); else if (l.b) this.toast('もう建物があるよ'); else { l.zone = ZONES[this.tool]; W.lots.version++; }
      return;
    }
    if (this.tool === 'break') return this.breakAt(g, V.pickHigh(x, y));
    if (this.tool === 'fac') return this.placeFac(g);
    if (this.tool === 'move') return this.tapMove(g);
    if (this.tool === 'transit') return this.tapTransit(g, x, y);
    if (this.tool === 'land') return this.buyLand(W.roads.land.index(g.x, g.z), g);
    if (this.tool === 'name') return this.nameArea(g);
    if (this.tool !== 'look') return;
    const A = W.roads.airport;
    if (A) { let bp = null, bq = 60; for (const p of A.planes) { const s = V.screen(p.x, p.y + 4, p.z), d = Math.hypot(s.x - x, s.y - y); if (s.ok && d < Math.min(bq, Math.max(26, 26000 / V.cam.dist))) { bq = d; bp = p; } } if (bp) return this.showCar(bp); }
    // 車が近くにあれば車を選ぶ
    let best = null, bd = 30;
    if (V.cam.dist < 320) for (const p of W.traffic.walkers) { const s = V.screen(p.x, 1, p.z), d = Math.hypot(s.x - x, s.y - y); if (s.ok && d < Math.max(24, Math.min(bd, 900 / V.cam.dist)) && d < bd) { bd = d; best = p; } }
    if (best) return this.showWalker(best);
    const line = this.lineAt(x, y); if (line) return this.showLine(line);
    if (V.cam.dist < 700) for (const c of W.traffic.cars) { const s = V.screen(c.x, 1 + (c.y || 0), c.z), d = Math.hypot(s.x - x, s.y - y); if (s.ok && d < bd) { bd = d; best = c; } }
    if (best) return this.showCar(best);
    if (A && A.inside(g.x, g.z)) return this.showPort();
    const hw = V.pickHigh(x, y); if (hw) return this.showRoad(hw.e);
    const hit = this.pickBuilding(x, y) || W.lots.at(g.x, g.z), e = W.roads.nearestEdge(g.x, g.z, 9);
    if (hit && (hit.b || hit.zone)) return this.showLot(hit);
    if (e && e.d < ROAD[e.e.type].hw) return this.showRoad(e.e);
    this.closeCard();
  }
  // ---------- 山の開拓と、海のうめ立て ----------
  digWhy(k) { const R = this.W.roads; return this.sea ? fillCheck(k, R.land, this.pick, R.airport) : digCheck(k, R.land, this.pick); }
  digShow() {
    const W = this.W, V = W.view, on = this.tool === 'dig' && W.playing;
    if (!on) return V.setDig(null);
    const can = [], M = Math.ceil(HALF / DIG); // 開拓やうめ立てができる区画をさがす
    for (let j = -M; j < M; j++) for (let i = -M; i < M; i++) { const k = blockAt(i * DIG + DIG / 2, j * DIG + DIG / 2); if (!this.digWhy(k)) can.push(k); }
    const n = this.pick.size; this.digCan = can.length;
    this.digCost = !n ? 0 : this.sea ? Math.max(n * 5e6, Math.round(fillVolume(this.pick) * 2000 / 1e5) * 1e5) : Math.max(n * 2e6, Math.round(digVolume(this.pick) * 800 / 1e5) * 1e5);
    V.setDig(can, this.pick);
  }
  digPaint(x0, y0, x1, y1, tap) {
    const W = this.W, V = W.view, n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 10); let change = false, why = '';
    for (let i = 0; i <= n; i++) {
      const f = n ? i / n : 0, g = V[this.sea ? 'ground' : 'hill'](x0 + (x1 - x0) * f, y0 + (y1 - y0) * f); if (!g) continue;
      const k = blockAt(g.x, g.z);
      if (this.pick.has(k)) { if (tap) { this.pick.delete(k); change = true; } continue; }
      why = this.digWhy(k);
      if (!why) { if (this.pick.size >= 60) { why = '一度にえらべるのは60か所までだよ'; continue; } this.pick.add(k); change = true; }
    }
    if (change) { this.digShow(); this.options(); } else if (tap && why) this.no(why);
  }
  dig() {
    const W = this.W, C = W.city, cost = this.digCost;
    if (!this.pick.size) return;
    if (cost > C.money) return this.no(`お金が足りません（${yen(cost)}かかります）`);
    W.mark(); C.money -= cost; setGround(this.sea ? ground.cuts : [...ground.cuts, ...this.pick], this.sea ? [...ground.fills, ...this.pick] : ground.fills); this.pick.clear();
    W.roads.reground(); W.roadsChanged(); this.digShow(); this.options(); this.beep('buy'); this.toast(this.sea ? '海をうめて、新しい土地ができました！道を引こう' : '山を開拓しました！道を引いて、街を広げよう'); this.refresh();
  }
  // ---------- 空港 ----------
  tapPort(g) {
    const W = this.W, C = W.city;
    if (W.roads.airport) return this.no('空港は、街に1つだけ作れるよ');
    if (C.best < PORT.need) return this.no(`空港は、人口が${PORT.need.toLocaleString()}人になると作れるよ`);
    this.closeCard(); const was = this.portDraft; let best = null;
    // 作れる向きを自動でさがす。タップした所のすぐ近くも、ためしてみる
    const turn = was ? [was.r] : [0, 2, 1, 3], near = [[0, 0]]; for (const d of [40, 80, 120]) near.push([0, d], [0, -d], [d, 0], [-d, 0]);
    for (const [ax, az] of near) for (const r of turn) { const A = new Airport(W.roads, g.x + ax, g.z + az, r), P = A.check(); A.P = P; if (P.ok) { A.link(); const v = (A.spot ? 0 : 1); if (!best || !best.P.ok || v < best.v) { best = A; best.v = v; } } else if (!best) { best = A; best.v = 9; } if (best.v === 0) break; if (P.ok && was) break; }
    this.setPort(best);
  }
  setPort(A) { this.portDraft = A; this.W.view.setPortPlan(A, A ? A.P.ok : null); this.options(); this.beep('tap'); if (A && !A.P.ok) this.toast(A.P.reason, 3200); }
  portLost(A) { return this.W.lots.list.filter(l => l.b && (A.inside(l.x, l.z, 9) || (l.zone < 4 && [[7, 8, 24, 60], [5, 13, 25, 60], [7, 10, 14]][l.zone - 1][l.b.lv] > A.roof(l.x, l.z)))); }
  portOptions(o) {
    const A = this.portDraft, P = A.P;
    o.innerHTML = `<span>${P.ok ? `空港・${yen(P.cost)}${P.sea ? '（海のうめ立てをふくむ）' : ''}` : esc(P.reason)}</span><button class="btn" id="pT">向きをかえる</button><button class="btn" id="pN">やめる</button><button class="btn main" id="pO" ${P.ok ? '' : 'disabled'}>ここに作る</button><span class="wide">黄色＝入口（道をつなぐ所）　オレンジ＝飛行機の音が聞こえる所</span>`;
    $('pT').onclick = () => { const B = new Airport(this.W.roads, A.x, A.z, A.r + 1); B.P = B.check(); if (B.P.ok) B.link(); this.setPort(B); };
    $('pN').onclick = () => this.setPort(null); $('pO').onclick = () => this.buildPort();
  }
  buildPort() {
    const W = this.W, C = W.city, A = this.portDraft; if (!A || !A.P.ok) return;
    if (A.P.cost > C.money) return this.no(`お金が足りません（${yen(A.P.cost)}かかります）`);
    const L = this.portLost(A), go = () => {
      W.mark(); C.money -= A.P.cost; for (const l of L) l.b = null; W.roads.airport = A; A.link(); W.roadsChanged(); this.beep('line'); this.setTool('look');
      Object.assign(W.view.want, { x: A.x, z: A.z, dist: 560 }); this.toast(A.on ? '空港ができました！「行き先をえらぶ」で、空路を決めよう' : '空港ができました！入口に道をつなぐと、飛行機が来るよ', 5000); this.showPort(); this.refresh();
    };
    return L.length ? this.confirm('空港を作りますか？', `空港の場所と、飛行機の通り道にある建物${L.length}けんが、なくなります。ねだんは${yen(A.P.cost)}です。`, '作る', go) : go();
  }
  showPort() {
    const W = this.W, A = W.roads.airport; if (!A) return;
    this.card = { port: A }; const C = W.city, on = A.routes.filter(r => r.n), full = on.filter(r => A.demand(C, r) > r.n * PORT.seats).length, sum = on.reduce((t, r) => t + A.gain(C, r), -PORT.keep);
    this.showCard(`<h3>${esc(A.name)}</h3>${A.on ? '' : '<p class="bad">入口に道がつながっていません。黄色い所のまわりに、道を引いてね</p>'}<dl><dt>先月のお客さん</dt><dd>${A.last === null ? '来月わかるよ' : Math.round(A.last).toLocaleString() + '人'}</dd><dt>1日の飛行機</dt><dd>${A.n}回（${PORT.max}回まで）</dd>${A.on ? `<dt>1か月のもうけ（予想）</dt><dd class="${sum < 0 ? 'bad' : 'good'}">${signed(sum)}</dd>` : ''}</dl>
      <p><b>行き先</b>：${on.map(r => r.D.name).join('・')}</p>${full && A.on ? `<p class="bad">席が足りない行き先が、${full}つあるよ</p>` : ''}
      <div class="row"><button class="btn main" id="pE">行き先をえらぶ</button><button class="btn" id="pR">飛行機に乗る</button><button class="btn" id="pM">名前をかえる</button><button class="btn red" id="pD">なくす</button></div>`);
    $('pE').onclick = () => { $('toast').classList.remove('on'); this.airRoutes(); }; $('pR').onclick = () => this.rideAny('plane');
    $('pM').onclick = () => { this.panel(`<h2>空港の名前をかえる</h2><input type="text" id="nm" maxlength="10" autocomplete="off" value="${esc(A.name)}"><div class="row foot"><button class="btn" data-x>やめる</button><button class="btn main" id="ok">決める</button></div>`); const go = () => { const t = $('nm').value.trim(); if (!t) return this.no('名前を入れてね'); A.name = t; this.close(); this.showPort(); }; $('ok').onclick = go; $('nm').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) go(); }; $('nm').focus(); };
    $('pD').onclick = () => this.confirm(`「${A.name}」をなくしますか？`, '使ったお金はもどりません。', 'なくす', () => { W.mark(); W.roads.airport = null; for (const e of W.roads.liveEdges()) e.fresh = true; W.roadsChanged(); this.closeCard(); this.refresh(); }, true);
  }
  /** 空路：行き先ごとに、1日に何回飛ばすかを決める */
  airRoutes() {
    const W = this.W, A = W.roads.airport, C = W.city; if (!A) return; const man = v => Math.round(v).toLocaleString() + '人';
    const row = (r, i) => {
      const D = r.D, w = A.demand(C, r), seat = r.n * PORT.seats, g = A.gain(C, r), name = `<div><b>${D.name}</b><small>${D.time}</small></div>`;
      if (!A.open(C, r)) return `<div class="air lock">${name}<p>人口が${D.need.toLocaleString()}人になると、飛ばせるよ</p></div>`;
      const word = !r.n ? '' : w > seat * 1.02 ? '<span class="bad">席が足りない！</span>' : w < seat * 0.5 ? '<span class="warn">空いている席が多い</span>' : '<span class="good">ちょうどいい</span>';
      return `<div class="air ${r.n ? 'fly' : ''}">${name}<p>行きたい人 ${man(w)}${r.n ? `　席 ${man(seat)}<br>${word}　もうけ <span class="${g < 0 ? 'bad' : ''}">${signed(g)}</span>` : '<br>まだ飛んでいません'}</p><div class="step"><button class="btn" data-m="${i}" aria-label="${D.name}をへらす" ${r.n && A.n > 1 ? '' : 'disabled'}>−</button><b>${r.n}</b><button class="btn" data-p="${i}" aria-label="${D.name}をふやす" ${A.n < PORT.max ? '' : 'disabled'}>＋</button></div></div>`;
    };
    const top = $('panelBody').scrollTop, was = !$('panel').hidden && !!$('panelBody').querySelector('.air'), sum = A.routes.reduce((t, r) => t + A.gain(C, r), -PORT.keep), R = A.routes.map(row);
    this.panel(`<h2>行き先をえらぶ</h2><p>1日に飛ばす回数を決めよう。1日1回で、1か月に${PORT.seats.toLocaleString()}人が乗れるよ。遠い所は運賃が高いけれど、飛ばすお金もたくさんかかる。</p>${A.on ? '' : '<p class="bad">空港の入口に道をつなぐと、飛びはじめるよ</p>'}
      <h3>日本の中</h3>${R.filter((_, i) => !A.routes[i].D.sea).join('')}<h3>海外</h3>${R.filter((_, i) => A.routes[i].D.sea).join('')}
      <p>飛行機をふやすほど、空港のまわりの家がうるさくなるよ</p><div class="airsum"><span>1日 <b>${A.n}</b>回（${PORT.max}回まで）</span><span>空港そのものの費用 ${signed(-PORT.keep)}</span><span>1か月のもうけ（予想） <b class="${sum < 0 ? 'bad' : 'good'}">${signed(sum)}</b></span><button class="btn main" data-x>できた</button></div>`);
    $('panelBody').scrollTop = was ? top : 0;
    const set = (i, d) => { A.routes[i].n += d; this.beep('tap'); this.airRoutes(); this.refresh(); };
    for (const b of $('panelBody').querySelectorAll('[data-m]')) b.onclick = () => set(+b.dataset.m, -1);
    for (const b of $('panelBody').querySelectorAll('[data-p]')) b.onclick = () => set(+b.dataset.p, 1);
  }
  // ---------- バスと電車 ----------
  transitOptions(o) {
    const D = this.draft, W = this.W, T = TRANSIT[D.kind], P = D.plan, n = D.pts.filter(p => p.st).length, rail = D.kind === 'rail', seg = (k, a) => `<div class="seg" data-k="${k}">${a.map(([v, t]) => `<button data-v="${v}" class="${String(D[k]) === String(v) ? 'on' : ''}">${t}</button>`).join('')}</div>`;
    let h = D.pts.length ? '' : seg('kind', [['bus', 'バス'], ['rail', '電車']]);
    if (rail) h += seg('bend', [[false, '駅を置く'], [true, '線路を曲げる']]) + seg('link', [[true, 'となり町とつなぐ'], [false, 'つながない']]);
    if (!D.pts.length) h += `<span class="wide">${rail ? `駅にしたい場所を、順番にタップしてね（人口${T.need.toLocaleString()}人から）` : '道の上を順番にタップして、バス停を置こう'}</span>`;
    else h += `<span>${rail ? '駅' : 'バス停'}${n}こ・${yen(P ? P.cost : 0)}</span><button class="btn" id="tB">1つもどす</button><button class="btn" id="tN">やめる</button><button class="btn main" id="tO" ${P && P.ok ? '' : 'disabled'}>できあがり</button>`;
    if (!D.pts.length && W.transit.lines.length) h += `<div class="facs lines">${W.transit.lines.map(l => `<button data-line="${l.id}"><i style="background:#${COLORS[l.c][1].toString(16).padStart(6, '0')}"></i>${esc(l.name)}</button>`).join('')}</div>`;
    o.innerHTML = h;
    for (const s of o.querySelectorAll('.seg')) for (const b of s.children) b.onclick = () => { const v = b.dataset.v, k = s.dataset.k; D[k] = k === 'kind' ? v : v === 'true'; if (k === 'kind' && v === 'rail' && W.city.best < T.need && W.city.best < TRANSIT.rail.need) this.toast(`電車は、人口が${TRANSIT.rail.need.toLocaleString()}人になると作れるよ`); this.planTransit(); };
    for (const b of o.querySelectorAll('[data-line]')) b.onclick = () => { const l = W.transit.lines.find(k => k.id === +b.dataset.line); if (l) this.showLine(l); };
    if ($('tB')) { $('tB').onclick = () => { D.pts.pop(); this.planTransit(); }; $('tN').onclick = () => { D.pts = []; this.planTransit(); }; $('tO').onclick = () => this.buildTransit(); }
  }
  planTransit() {
    const D = this.draft, X = this.W.transit; D.plan = null;
    if (D.pts.length) { if (D.kind === 'bus') D.plan = X.busPlan(D.pts); else { const k = D.link ? X.link(D.pts) : { pts: D.pts, side: '' }; D.plan = X.railPlan(k.pts, k.side); } }
    this.W.view.setLines(true, D.plan); this.options(); return D.plan;
  }
  tapTransit(g, x, y) {
    const D = this.draft, W = this.W, X = W.transit, T = TRANSIT[D.kind], last = D.pts[D.pts.length - 1];
    if (!D.pts.length) { const l = this.lineAt(x, y); if (l) return this.showLine(l); if (X.lines.length >= LINES) return this.no(`路線は、バスと電車を合わせて${LINES}本までだよ`); }
    this.closeCard();
    const far = d => !last || Math.hypot(last.x - g.x, last.z - g.z) >= d;
    if (D.kind === 'bus') {
      const r = W.roads.nearestEdge(g.x, g.z, 14); if (!r || r.e.fixed) return this.no('道の上をタップしてね');
      if (!far(50)) return this.no('前のバス停から、もう少しはなしてね'); if (D.pts.length >= 14) return this.no('バス停は14こまでだよ');
      D.pts.push({ x: r.x, z: r.z, st: true });
    } else {
      if (W.city.best < T.need) return this.no(`電車は、人口が${T.need.toLocaleString()}人になると作れるよ`);
      const why = D.bend ? (Math.abs(g.x) > HALF || Math.abs(g.z) > HALF ? 'ここは街の外だよ' : '') : X.stationCheck(g.x, g.z); if (why) return this.no(why);
      if (D.pts.length >= 24) return this.no('これ以上は、のばせないよ');
      if (!D.bend && D.pts.some(p => p.st && Math.hypot(p.x - g.x, p.z - g.z) < 150)) return this.no('駅と駅は、150m以上はなしてね'); if (!far(60)) return this.no('もう少しはなしてね');
      D.pts.push({ x: g.x, z: g.z, st: !D.bend });
    }
    const P = this.planTransit();
    if (!P.ok && (P.bend || /つながって|ほかの線路/.test(P.reason)) && D.pts.length > 1) { D.pts.pop(); this.planTransit(); return this.no(P.reason); }
    this.beep('tap'); if (!P.ok && P.stops.length > 1) this.toast(P.reason);
  }
  buildTransit() {
    const D = this.draft, W = this.W, C = W.city;
    while (D.pts.length && !D.pts[D.pts.length - 1].st) D.pts.pop();
    while (D.pts.length && !D.pts[0].st) D.pts.shift();
    const P = this.planTransit(); if (!P || !P.ok) return this.no(P ? P.reason : '駅やバス停を置いてね');
    if (P.cost > C.money) return this.no(`お金が足りません（${yen(P.cost)}かかります）`);
    const lost = P.kind === 'rail' ? W.lots.list.filter(l => l.b && W.lots.underRail(l, [P])).length : 0;
    const go = () => { W.mark(); C.money -= P.cost; const l = W.transit.add(P); W.roadsChanged(); this.beep('line'); this.setTool('look'); this.toast(`「${l.name}」が開通しました！`, 4000); if (C.pop > 60) C.say(P.kind === 'rail' ? '電車が開通した！さっそく乗りに行こう！' : 'バスが来た！これでお出かけが楽になるね', l.stops.find(s => !s.out), 'good', 24, 'newline'); this.showLine(l); this.refresh(); };
    return lost ? this.confirm('線路を作りますか？', `線路や駅の場所にある建物${lost}けんが、なくなります。ねだんは${yen(P.cost)}です。`, '作る', go) : go();
  }
  /** タップした所の、駅・バス停・電車 */
  lineAt(x, y) {
    const V = this.W.view, X = this.W.transit; let best = null, bd = 34; if (V.cam.dist > 1100) return null;
    const see = (l, a, h, b, k) => { const s = V.screen(a, h, b), d = Math.hypot(s.x - x, s.y - y) * k; if (s.ok && d < bd) { bd = d; best = l; } };
    for (const l of X.lines) { const rail = l.kind === 'rail'; for (const s of l.stops) if (!s.out) see(l, s.x, rail ? l.y + 3 : 2, s.z, rail ? 0.8 : 1.4); if (rail) for (const t of l.trains) for (let j = 0; j < l.cars; j++) { const p = X.carAt(t, j, {}); see(l, p.x, p.y + 1.5, p.z, 1.1); } }
    return best;
  }
  showLine(l) {
    const W = this.W, C = W.city, X = W.transit, T = TRANSIT[l.kind], rail = l.kind === 'rail', v = l.peak, word = v < 0.8 ? 'ゆったり' : v < 1.2 ? 'ふつう' : v < 1.6 ? 'こんでいる' : 'ぎゅうぎゅう！', most = rail ? Math.max(1, Math.min(T.max, Math.floor(l.poly.len * 2 / (l.cars * 13 + 130)))) : T.max;
    this.card = { line: l };
    const got = (l.last ?? l.month) * T.fare, one = T.unit * (rail ? l.cars : 1);
    this.showCard(`<h3><i class="dot" style="background:#${COLORS[l.c][1].toString(16).padStart(6, '0')}"></i>${esc(l.name)}</h3>${l.off ? '<p class="bad">道がとぎれて、お休みしています</p>' : ''}<dl><dt>先月乗った人</dt><dd>${l.last === null ? '来月わかるよ' : Math.round(l.last).toLocaleString() + '人'}</dd><dt>朝夕のこみ方</dt><dd class="${v >= 1.2 ? 'bad' : 'good'}">${word}（${Math.round(v * 100)}%）</dd><dt>${rail ? '電車' : 'バス'}の間かく</dt><dd>約${Math.max(1, Math.round(l.cycle / l.n / 10))}分</dd><dt>毎月のもうけ</dt><dd>${signed(got - X.keep([l]))}</dd></dl>
      <div class="step"><span>${rail ? '電車' : 'バス'}の数</span><button class="btn" id="n0" ${l.n < 2 ? 'disabled' : ''}>−</button><b>${l.n}</b><button class="btn" id="n1" ${l.n >= most ? 'disabled' : ''}>＋</button></div>
      ${rail ? `<div class="step"><span>1本の長さ</span><button class="btn" id="c0" ${l.cars < 3 ? 'disabled' : ''}>−</button><b>${l.cars}両</b><button class="btn" id="c1" ${l.cars > 5 ? 'disabled' : ''}>＋</button></div>` : ''}
      ${l.n < most && l.cycle / l.n <= GAP ? `<p class="warn">${rail ? '電車' : 'バス'}の間が、もう十分短いよ。これ以上ふやしても、運べる人はふえません</p>` : ''}<p>＋は${yen(one)}${rail ? `、2両のばすと${yen(l.n * 2 * T.unit)}` : ''}</p><div class="row"><button class="btn" id="lR">名前をかえる</button><button class="btn red" id="lD">なくす</button></div>`);
    const pay = (c, fn) => { if (c > C.money) return this.no('お金が足りません'); if (c) W.mark(); C.money -= c; fn(); X.change(); this.beep('tap'); this.showLine(l); this.refresh(); };
    $('n0').onclick = () => pay(0, () => l.n--); $('n1').onclick = () => pay(one, () => l.n++);
    if (rail) { $('c0').onclick = () => pay(0, () => { l.cars -= 2; }); $('c1').onclick = () => pay(l.n * 2 * T.unit, () => { l.cars += 2; l.n = Math.min(l.n, Math.max(1, Math.floor(l.poly.len * 2 / (l.cars * 13 + 130)))); }); }
    $('lR').onclick = () => { this.panel(`<h2>路線の名前をかえる</h2><input type="text" id="nm" maxlength="10" autocomplete="off" value="${esc(l.name)}"><div class="row foot"><button class="btn" data-x>やめる</button><button class="btn main" id="ok">決める</button></div>`); const go = () => { const t = $('nm').value.trim(); if (!t) return this.no('名前を入れてね'); l.name = t; this.close(); this.options(); }; $('ok').onclick = go; $('nm').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) go(); }; $('nm').focus(); };
    $('lD').onclick = () => this.confirm(`「${l.name}」をなくしますか？`, '使ったお金はもどりません。', 'なくす', () => { W.mark(); X.remove(l); if (rail) for (const e of W.roads.liveEdges()) e.fresh = true; W.roadsChanged(); this.closeCard(); this.options(); this.refresh(); }, true);
  }
  placeFac(g) {
    if (FAC[this.fac].port) return this.tapPort(g);
    const W = this.W, C = W.city, F = FAC[this.fac], l = W.lots.at(g.x, g.z);
    if (!l) return this.no('道ぞいの、四角い土地をタップしてね');
    if (l.b) return this.no('もう建物があるよ。先にこわしてね');
    if (F.need > C.pop) return this.no(`人口が${F.need.toLocaleString()}人になると建てられるよ`);
    if (F.wet && !this.nearWater(l)) return this.no('浄水場は、川か海の近くに建ててね');
    if (F.cost > C.money) return this.no('お金が足りません');
    W.mark(); C.money -= F.cost; W.lots.place(l, this.fac); C.scan(); this.beep('build'); if (NEWS[this.fac] && C.pop > 60 && C.connected(l)) C.say(NEWS[this.fac], l, 'good', 40, 'new' + this.fac);
    this.toast(`${F.name}ができました`); if (!C.connected(l)) this.toast('となり町への道とつなぐと、動きはじめるよ'); this.refresh();
  }
  nearWater(l) { for (let r = 20; r <= 120; r += 20) for (let i = 0; i < 16; i++) if (isWater(l.x + Math.cos(i * Math.PI / 8) * r, l.z + Math.sin(i * Math.PI / 8) * r)) return true; return false; }
  // ---------- 移設 ----------
  startMove(l) {
    if (l.b.move) return this.no('いま移設の工事中だよ');
    if (moveCost(l.f) > this.W.city.money) return this.no(`お金が足りません（${yen(moveCost(l.f))}かかります）`);
    this.setTool('move'); this.W.view.moving = { from: l, to: null }; this.W.lots.version++; this.options(); this.beep('tap');
  }
  /** 移す物と場所が、まだちゃんとあるか */
  moveOk() { const m = this.W.view.moving; return !!m && m.from.alive !== false && m.from.zone === 4 && !!m.from.b && !m.from.b.move; }
  moveOptions(o) {
    const m = this.W.view.moving; if (!m) { o.innerHTML = ''; return; }
    const C = this.W.city, F = FAC[m.from.f], on = running(m.from) && C.connected(m.from), short = (u, v) => on && v && u.have - v < u.need;
    const warn = short(C.power, F.power) ? '工事中は、電気が足りなくなるよ！先にべつの発電所を作ると安心' : short(C.water, F.water) ? '工事中は、水が足りなくなるよ！先にべつの水の施設を作ると安心' : !C.calm && short(C.trash, F.trash) ? '工事中は、ゴミを集めきれなくなるよ' : F.fire && C.run.filter(l => FAC[l.f].fire).length < 2 ? '工事中は、消防車が出られないよ' : F.pupils || F.care ? `工事の${MOVE.hours}時間は、${F.pupils ? '学校' : '病院'}がお休みになるよ` : '';
    o.innerHTML = `<span>${m.to ? `${F.name}をここに移す・${yen(moveCost(m.from.f))}` : `${F.name}を移す場所をタップしてね（${yen(moveCost(m.from.f))}）`}</span><button class="btn" id="mN">やめる</button><button class="btn main" id="mO" ${m.to ? '' : 'disabled'}>ここに移す</button><span class="wide ${warn ? 'bad' : ''}">${warn || `工事は${MOVE.hours}時間。そのあいだは止まるよ`}</span>`;
    $('mN').onclick = () => this.setTool('look'); $('mO').onclick = () => this.doMove();
  }
  tapMove(g) {
    const W = this.W, m = W.view.moving, l = W.lots.at(g.x, g.z);
    if (!this.moveOk()) { this.setTool('look'); return this.no('移す施設が、なくなっているよ'); }
    if (!l) return this.no('道ぞいの、四角い土地をタップしてね');
    if (l === m.from) return this.no('それは、今ある場所だよ');
    if (l.b) return this.no('もう建物があるよ。あいている土地をえらんでね');
    if (FAC[m.from.f].wet && !this.nearWater(l)) return this.no('浄水場は、川か海の近くに移してね');
    m.to = l; W.lots.version++; this.options(); this.beep('tap');
    if (!W.city.connected(l)) this.toast('ここは、となり町への道とつながっていないよ');
  }
  doMove() {
    const W = this.W, C = W.city, m = W.view.moving;
    if (!this.moveOk() || !m.to) { this.setTool('look'); return this.no('移す施設が、なくなっているよ'); }
    if (m.to.alive === false || m.to.b) { m.to = null; W.lots.version++; this.options(); return this.no('そこには、もう移せないよ。べつの土地をえらんでね'); }
    const f = m.from.f, cost = moveCost(f), to = m.to;
    if (cost > C.money) return this.no(`お金が足りません（${yen(cost)}かかります）`);
    W.mark(); C.money -= cost; W.lots.move(m.from, to); C.scan(); this.setTool('look'); this.beep('move');
    this.toast(`${FAC[f].name}の移設が始まりました。${MOVE.hours}時間で終わるよ`); this.showLot(to); this.refresh();
  }
  buyLand(k, g) {
    const W = this.W, C = W.city, L = W.roads.land;
    if (g && (Math.abs(g.x) > HALF || Math.abs(g.z) > HALF)) return this.no('ここは街の外だよ');
    if (L.own[k]) return this.toast('もう持っている土地だよ');
    if (!L.canBuy(k)) return this.no('持っている土地の、となりから買えるよ');
    const p = L.price(k), f = L.flat(k);
    this.confirm('この土地を買いますか？', `ねだん：${yen(p)}（今のお金：${yen(C.money)}）。広さは400m×400m。${f > 0.8 ? '平らで使いやすい土地です。' : f > 0.35 ? '山や水の場所もある土地です。' : 'ほとんどが山か水です。「山・海」の道具で、平らな土地にできます。'}`, '買う', () => {
      if (C.money < p) return this.no('お金が足りません');
      W.mark(); C.money -= p; L.buy(k); for (const e of W.roads.liveEdges()) e.fresh = true; W.roadsChanged(); this.labKey = ''; this.beep('buy'); this.toast('土地が広がりました！'); this.refresh();
    });
  }
  nameArea(g, old) {
    const C = this.W.city;
    if (!old && C.areas.length >= 30) return this.no('地区は30こまでだよ');
    this.panel(`<h2>${old ? '地区の名前をかえる' : '地区の名前を決めよう'}</h2><input type="text" id="nm" maxlength="10" placeholder="例：さくら町" autocomplete="off" value="${esc(old ? old.name : '')}"><p>この場所から260mまでが、この地区になるよ。</p><div class="row foot">${old ? '<button class="btn red" id="del">名札を消す</button>' : ''}<button class="btn" data-x>やめる</button><button class="btn main" id="ok">決める</button></div>`);
    const go = () => { const v = $('nm').value.trim(); if (!v) return this.no('名前を入れてね'); if (old) old.name = v; else C.areas.push({ name: v, x: g.x, z: g.z }); this.labKey = ''; this.beep('tap'); this.close(); };
    $('ok').onclick = go; $('nm').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) go(); };
    if (old) $('del').onclick = () => { C.areas = C.areas.filter(a => a !== old); this.labKey = ''; this.closeCard(); this.close(); };
    $('nm').focus();
  }
  showArea(a) {
    this.card = { area: a }; const i = this.W.city.areaInfo(a);
    this.showCard(`<h3>${esc(a.name)}</h3><dl><dt>人口</dt><dd>${i.pop.toLocaleString()}人</dd><dt>満足度</dt><dd>${i.sat ?? '-'}</dd><dt>住宅・お店・工場</dt><dd>${i.home}・${i.shop}・${i.factory}けん</dd></dl><div class="row"><button class="btn" id="aN">名前をかえる</button></div>`);
    $('aN').onclick = () => this.nameArea(a, a);
  }
  /** 地図の上の名札（地区の名前・土地のねだん） */
  labels() {
    const W = this.W, V = W.view, C = W.city, L = W.roads.land, buy = this.tool === 'land';
    const ask = C.wishes.list.filter(w => w.x !== undefined), key = buy ? 'b' + L.version : 'a' + C.areas.map(a => a.name).join('|') + '/' + ask.map(w => w.id).join();
    if (key !== this.labKey || this.labCity !== C.areas) {
      this.labKey = key; this.labCity = C.areas; const box = $('labels'); box.innerHTML = ''; this.labs = [];
      const add = (x, z, html, cls, fn) => { const b = document.createElement('button'); b.className = 'lab ' + cls; b.innerHTML = html; b.onclick = fn; box.append(b); this.labs.push({ b, x, z }); };
      if (buy) for (let k = 0; k < L.own.length; k++) { if (L.canBuy(k)) { const c = L.center(k); add(c.x, c.z, `${yen(L.price(k))}<small>${L.flat(k) > 0.8 ? '平らな土地' : L.flat(k) > 0.35 ? '山や水もある' : 'ほとんど山か水'}</small>`, 'buy', () => this.buyLand(k)); } }
      else for (const w of ask) add(w.x, w.z, 'お願い', 'ask', () => { if (C.wishes.has(w)) this.showWish(w); });
      if (!buy) for (const a of C.areas) add(a.x, a.z, esc(a.name), '', () => (this.tool === 'name' ? this.nameArea(a, a) : this.showArea(a)));
    }
    for (const l of this.labs) {
      const s = V.screen(l.x, buy ? 2 : 22, l.z), on = s.ok && s.x > -80 && s.y > -30 && s.x < innerWidth + 80 && s.y < innerHeight + 30;
      l.b.style.display = on ? '' : 'none'; if (on) l.b.style.transform = `translate(${s.x.toFixed(1)}px, ${s.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }
  /** 高い建物のかべをタップしても選べるように、視線にそって調べる */
  pickBuilding(x, y) {
    const V = this.W.view, g = V.ground(x, y), o = V.camera.position; if (!g) return null;
    for (let h = 90; h >= 0; h -= 3) { const t = h / o.y, l = this.W.lots.at(g.x + (o.x - g.x) * t, g.z + (o.z - g.z) * t); if (l && l.b && this.height(l) >= h) return l; }
    return null;
  }
  height(l) { return l.zone === 4 ? 12 : [[7, 9, 28, 68], [5, 15, 27, 80], [7, 11, 15]][l.zone - 1][l.b.lv]; }
  breakAt(g, hw) {
    if (hw) {
      const W = this.W, R = W.roads, e = hw.e; if (e.fixed || R.beyond(e)) return this.toast('ここは、となり町の道だよ');
      return this.confirm('この高速道路をこわしますか？', `長さ${Math.round(e.len)}mの部分が、なくなります。使ったお金はもどりません。`, 'こわす', () => { if (R.edges[e.id] !== e) return; W.mark(); this.beep('tap'); R.removeEdge(e.id); R.tidyHigh(); R.refresh(); W.roadsChanged(); W.transit.change(); this.refresh(); }, true);
    }
    const W = this.W, l = W.lots.at(g.x, g.z), r = W.roads.nearestEdge(g.x, g.z, 10);
    if (W.roads.airport && W.roads.airport.inside(g.x, g.z)) return this.showPort();
    if (r && r.d < ROAD[r.e.type].hw) {
      if (r.e.fixed || W.roads.beyond(r.e)) return this.toast('となり町への道は、こわせないよ');
      const n = W.lots.list.filter(k => k.e === r.e.id && k.b).length;
      const go = () => { if (!W.roads.edges[r.e.id]) return; W.mark(); this.beep('tap'); W.roads.removeEdge(r.e.id); W.roads.refresh(); W.roadsChanged(); this.refresh(); };
      return n ? this.confirm('この道をこわしますか？', `道ぞいの建物${n}けんも、いっしょになくなります。`, 'こわす', go, true) : go();
    }
    if (l && (l.b || l.zone)) { if (l.b) W.mark(); this.beep('tap'); W.lots.clear(l); C0(W); }
  }

  // ---------- 説明カード ----------
  showCard(html) { if (!this.card || !this.card.walker) this.W.view.follow = null; const c = $('card'); c.innerHTML = `<button class="x" aria-label="閉じる">×</button>${html}`; c.hidden = false; c.querySelector('.x').onclick = () => this.closeCard(); }
  closeCard() { this.W.view.follow = null; this.card = null; $('card').hidden = true; }
  showLot(l) {
    this.card = { lot: l };
    const C = this.W.city, b = l.b;
    if (!b) return this.showCard(`<h3>${l.zone ? ZONE_NAME[l.zone] + 'の予定地' : '空き地'}</h3><p>${C.explain(l)}</p>`);
    if (l.zone === 4) {
      const F = FAC[l.f];
      this.showCard(`<h3>${F.name}</h3><dl>${F.power ? `<dt>作る電気</dt><dd>${!running(l) ? 0 : F.power.toLocaleString()}人ぶん</dd>` : ''}${F.pupils || F.care ? `<dt>${F.pupils ? '通っている子ども' : '通っている人'}</dt><dd class="${b.full > 1.05 ? 'bad' : ''}">${Math.round(b.load).toLocaleString()} / ${(F.pupils || F.care).toLocaleString()}人</dd>` : ''}${F.trash ? `<dt>集められるゴミ</dt><dd>${!running(l) ? 0 : F.trash.toLocaleString()}人ぶん</dd>` : ''}${F.water ? `<dt>作る水</dt><dd>${!running(l) ? 0 : F.water.toLocaleString()}人ぶん</dd>` : ''}<dt>毎月のお金</dt><dd>${yen(F.keep)}</dd></dl><p>${b.move ? `移設の工事中です。あと${b.move}時間で動きはじめます` : b.broken ? `こわれています。あと${b.broken}時間で直ります` : !C.connected(l) ? C.explain(l) : F.pupils || F.care ? (b.full > 1.05 ? 'いっぱいです。近くに、もう1つ作ろう' : `まわり${F.r}mの人が${F.pupils ? '通えます' : 'みてもらえます'}`) : F.uni ? '街のお店と工場の税が6%ふえます（2つまで）。住みたい人もふえます' : F.fire ? '火事が起きると、消防車が走ります。救急車もここから出ます。道がこんでいると、おそくなるよ' : F.safe ? `まわり${F.r}mを、どろぼうから守ります` : F.happy ? `まわり${F.r}mの家がうれしくなります` : F.dirty ? 'けむりが出ます。家から遠いほうがいいよ' : '元気に動いています'}</p>${b.move ? '' : `<div class="row"><button class="btn" id="fM">移設する（${yen(moveCost(l.f))}）</button></div>`}`);
      if (!b.move) $('fM').onclick = () => this.startMove(l);
      return;
    }
    const K = KIND[l.zone][b.lv], home = l.zone === 1;
    let h = `<h3>${K.name}</h3>`;
    if (b.vac) {
      this.showCard(`<h3>${home ? '空き家' : 'シャッターのしまった店'}</h3><p>前は「${K.name}」でした。今はだれも${home ? '住んで' : '使って'}いません。近くの家の満足度が下がったり、どろぼうが来やすくなったりします。</p><p>街がくらしやすくなると、また${home ? '人が住みます' : 'お店が入ります'}。</p><div class="row"><button class="btn main" id="vF">きれいに直す（500万円）</button><button class="btn" id="vB">こわす</button></div>`);
      $('vF').onclick = () => { if (C.money < 5e6) return this.no('お金が足りません'); if ((home ? C.want.home : C.want.shop) < -0.1) return this.no(home ? '今は、住みたい人が少ないみたい' : '今は、お店を出したい人が少ないみたい'); this.W.mark(); C.money -= 5e6; b.vac = false; b.empty = 0; b.sat = Math.max(b.sat, 66); b.occ = K.cap * 0.3; this.W.lots.version++; this.beep('build'); this.refresh(); };
      $('vB').onclick = () => { this.W.mark(); l.b = null; this.W.lots.version++; C.scan(); this.beep('tap'); this.refresh(); };
      return;
    }
    if (b.fire) h += `<p class="bad">火事です！${b.help > 90 ? '消防署がないので、消せません' : `消防車が着くまで、約${Math.max(1, b.help)}時間`}</p>`;
    if (b.dark || b.dry) h += `<p class="bad">${b.dark && b.dry ? '停電と断水' : b.dark ? '停電' : '断水'}しています</p>`;
    if (b.build < 1) h += `<p>工事中…… ${Math.round(b.build * 100)}%</p>`;
    else {
      h += `<dl><dt>${home ? '住んでいる人' : '働いている人'}</dt><dd>${Math.round(b.occ)} / ${K.cap}人</dd><dt>満足度</dt><dd class="${b.sat < 45 ? 'bad' : 'good'}">${Math.round(b.sat)}</dd>`;
      if (home) {
        if (b.min) h += `<dt>会社までの時間</dt><dd>約${Math.max(1, Math.round(b.min))}分</dd>`;
        for (const k in b.why || {}) { const v = Math.round(b.why[k]); if (v) h += `<dt>・${WHY[k]}</dt><dd class="${v < 0 ? 'bad' : 'good'}">${v > 0 ? '+' : ''}${v}</dd>`; }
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
    const high = e.type === HIGH, far = e.fixed || W.roads.beyond(e), ups = far ? [] : e.type === 0 ? [1, BIG] : e.type === 1 ? [BIG] : [], n = high ? W.roads.exits(e) : 0;
    this.showCard(`<h3>${far ? (high ? 'となり町の高速道路' : 'となり町への道') : ROAD[e.type].name}</h3><dl><dt>こみぐあい</dt><dd class="${v >= 0.7 ? 'bad' : 'good'}">${word}（${Math.round(v * 100)}%）</dd><dt>車の速さ</dt><dd>時速 約${Math.round(Math.min(W.roads.speed(e, 0), W.roads.speed(e, 1)) * 3.6)}km</dd><dt>長さ</dt><dd>${Math.round(e.len)}m</dd>${high ? `<dt>出入口</dt><dd class="${n > 1 ? 'good' : 'bad'}">${n}か所</dd><dt>先月の通行料（ぜんぶ）</dt><dd>${W.city.tollLast === null ? '来月わかるよ' : yen(W.city.budget().toll)}</dd>` : ''}</dl>${high ? `<p>${n > 1 ? '信号がないので、遠くまで早く行けるよ。出入口をふやすと、もっと使ってもらえるよ' : '出入口が2か所になると、車が走りはじめるよ。はじを、ふつうの道か、となり町につなげてね'}</p>` : ''}
      ${ups.length ? `<p>道を変えても、まわりの建物はなくならないよ</p><div class="row">${ups.map(t => `<button class="btn main" data-up="${t}">${t === BIG ? '6車線にする' : '大通りに広げる'}（${yen(W.roads.upgradeCost(e, t))}）</button>`).join('')}</div>` : ''}`);
    for (const b of $('card').querySelectorAll('[data-up]')) b.onclick = () => {
      const t = +b.dataset.up, up = W.roads.upgradeCost(e, t);
      if (W.roads.edges[e.id] !== e) return this.closeCard();
      if (W.city.money < up) return this.toast('お金が足りません');
      W.mark(); this.beep('build'); W.city.money -= up; W.roads.setType(e, t); W.roads.refresh(); W.traffic.roadsChanged(); this.showRoad(e); this.refresh();
    };
  }
  carText(c) {
    if (c.kind === 'train') { const l = c.line, s = l.stops[c.t.k]; return c.t.hold > 0 ? (s && s.out ? 'となり町の駅です' : '駅に止まっています') : s && s.out ? 'となり町へ向かっています' : 'つぎの駅へ向かっています'; }
    if (c.kind === 'plane') return c.st === 'gate' ? (this.W.roads.airport && this.W.roads.airport.busy ? '前の飛行機を待っています' : 'お客さんを乗せています') : c.st === 'push' ? 'もうすぐ出発します' : c.st === 'arr' ? (c.y > 0 ? '空港へ着陸するところ' : 'ターミナルへ向かっています') : c.y > 25 ? `高さ${Math.round(c.y)}m・街の上を飛んでいます` : c.v > 14 ? '離陸します！' : '滑走路へ向かっています';
    if (c.look) return ['にこにこ', 'ふつうの気分', 'こまり顔'][moodOf(c.sat)] + (c.kid ? 'で、学校の行き帰りです' : 'で歩いています');
    const place = p => (p.air ? '空港' : p.outside ? 'となり町' : p.b && p.zone ? KIND[p.zone][p.b.lv].name : '街の中');
    return { go: `会社へ（${place(c.to)}）`, back: '家に帰るところ', shop: `買い物へ（${place(c.to)}）`, dust: 'ゴミを集めています', bus: c.hold > 0 ? 'バス停で、お客さんを乗せています' : 'お客さんを乗せて走っています', truck: `荷物を運ぶ（${place(c.to)}へ）` }[c.kind];
  }
  carName(c) { return c.kind === 'plane' ? (c.to ? (c.st === 'arr' ? c.to + 'から来た ' : c.to + '行き ') : '') + c.name : c.kind === 'train' ? c.line.name : c.look ? c.name + 'さん' : c.kind === 'truck' ? 'トラック' : c.kind === 'dust' ? 'ゴミ収集車' : c.kind === 'bus' ? c.line.name : c.name + 'さんの車'; }
  /** 歩いている人：顔と今の気持ち */
  showWalker(p) {
    const V = this.W.view, m = moodOf(p.sat), b = p.home && p.home.b; let word = ['この街はくらしやすいな！', 'まあまあかな', 'こまったなあ…'][m];
    if (m === 2 && b && b.why) { const k = Object.keys(b.why).sort((a, c) => b.why[a] - b.why[c])[0]; if (b.why[k] < -3) word = `「${WHY[k]}」でこまっている…`; }
    this.card = { walker: p };
    this.showCard(`<div class="who"><canvas id="face" width="168" height="168"></canvas><div><h3>${p.name}さん</h3><p class="${['good', '', 'bad'][m]}">${['にこにこ', 'ふつう', 'こまり顔'][m]}</p><p>${word}</p></div></div><div class="row"><button class="btn main" id="wF">${V.follow === p ? 'はなれる' : '近くで見る'}</button><button class="btn" id="wR">この人の目で見る</button></div>`);
    $('wR').onclick = () => { this.enterRide(p); if (V.ride) V.ride.inside = 1; };
    portrait($('face'), p.look, m);
    $('wF').onclick = () => {
      if (V.follow === p) { V.follow = null; V.want.dist = 160; V.want.tilt = 0; } else { V.follow = p; V.want.dist = 9; V.want.tilt = -0.1; const y = Math.atan2(p.dx, p.dz) + 0.35; V.want.yaw = V.cam.yaw + Math.atan2(Math.sin(y - V.cam.yaw), Math.cos(y - V.cam.yaw)); }
      this.showWalker(p);
    };
  }
  showCar(c) {
    this.card = { car: c };
    this.showCard(`<h3>${esc(this.carName(c))}</h3><dl>${c.to && c.kind === 'plane' ? `<dt>${c.st === 'arr' ? 'どこから' : '行き先'}</dt><dd>${c.to}</dd>` : ''}<dt>${['bus', 'dust', 'plane', 'train'].includes(c.kind) ? '今' : '行き先'}</dt><dd>${this.carText(c)}</dd><dt>今の速さ</dt><dd>時速${Math.round(c.v * 3.6)}km</dd></dl><div class="row"><button class="btn main" id="cRide">${c.kind === 'bus' ? 'このバス' : c.kind === 'plane' ? 'この飛行機' : 'この車'}に乗る</button>${c.kind === 'bus' ? '<button class="btn" id="cLine">路線を見る</button>' : ''}</div>`);
    if ($('cLine')) $('cLine').onclick = () => this.showLine(c.line);
    $('cRide').onclick = () => this.enterRide(c);
  }

  // ---------- 車に乗る ----------
  /** 乗れる物の一覧。kind＝car / bus / train / plane / man */
  riders(kind) {
    const W = this.W, C = W.traffic.cars.filter(c => !c.gone && c.path.length - c.i > 2);
    // 飛行機は、待たずに空を飛べる物からえらぶ
    const rank = p => (p.st === 'push' || (p.st === 'dep' && p.y < 120) ? 0 : p.st === 'arr' && p.y > 60 ? 1 : p.st === 'gate' ? 2 : 3);
    if (kind === 'plane') return W.roads.airport ? W.roads.airport.planes.filter(p => !p.gone).sort((a, b) => rank(a) - rank(b)) : [];
    if (kind === 'train') return W.transit.rails.flatMap(l => l.trains.map(t => ({ kind: 'train', id: `t${l.id}`, t, line: l, x: 0, y: 0, z: 0, dx: 1, dz: 0, v: 0, len: 13 })));
    if (kind === 'man') return W.traffic.walkers.filter(w => !w.gone && w.left > 40);
    return C.filter(c => (kind === 'bus') === (c.kind === 'bus') && c.kind !== 'dust');
  }
  rideMenu() {
    const K = [['car', '車', '人がふえると走りはじめるよ'], ['bus', 'バス', '「バス電車」で路線を作ると乗れるよ'], ['train', '電車', '「バス電車」で線路を作ると乗れるよ'], ['plane', '飛行機', '「施設」で空港を作ると乗れるよ'], ['man', '歩いている人', '昼間、街を人が歩いていると選べるよ']];
    this.setTool('look');
    this.panel(`<h2>何に乗る？</h2><div class="rides">${K.map(([k, n, t]) => { const ok = this.riders(k).length; return `<button class="btn" data-k="${k}" ${ok ? '' : 'disabled'}><b>${n}</b><small>${ok ? (k === 'man' ? 'この街の人の目で見る' : '乗ってみる') : t}</small></button>`; }).join('')}</div><div class="row foot"><button class="btn" data-x>やめる</button></div>`);
    for (const b of $('panelBody').querySelectorAll('[data-k]')) b.onclick = () => { this.close(); this.rideAny(b.dataset.k); };
  }
  rideAny(kind) {
    const r = this.W.view.ride, cur = r && r.car; kind = kind || (r && r.what) || 'car';
    const L = this.riders(kind).filter(c => c !== cur && !(c.t && cur && c.t === cur.t));
    if (!L.length) return this.toast(cur ? 'ほかには、いないみたい' : kind === 'plane' ? '今は飛行機がいないよ。少し待ってね' : 'まだ乗れる物がないよ');
    this.enterRide(kind === 'plane' && !cur ? L[0] : L[Math.floor(Math.random() * L.length)], kind);
  }
  enterRide(c, what = c.kind === 'bus' || c.kind === 'plane' || c.kind === 'train' ? c.kind : c.look ? 'man' : 'car') {
    const o = this.W.view.ride; if (o) o.car.vip = false;
    if (c.gone) return this.toast('もう着いてしまったみたい');
    this.setTool('look'); this.closeCard();
    if (what === 'plane') c.vip = true;
    this.W.view.ride = { car: c, what, inside: o && (o.inside < 2 || this.seat(c)) ? +o.inside : what === 'man' ? 1 : 0, look: 0, up: 0, dx: c.dx, dz: c.dz };
    $('hud').classList.add('riding'); $('ride').hidden = false;
  }
  /** 窓の席がある乗り物か */
  seat(c) { return ['bus', 'train', 'plane'].includes(c.kind); }
  leaveRide() {
    const V = this.W.view, r = V.ride; V.ride = null; if (r) r.car.vip = false;
    $('hud').classList.remove('riding'); $('ride').hidden = true;
    if (r) { const lim = v => Math.max(20 - HALF, Math.min(HALF - 20, v)); Object.assign(V.want, { x: lim(r.car.x), z: lim(r.car.z), dist: r.car.y > 60 ? 500 : 170 }); Object.assign(V.cam, V.want); }
  }
  frame() {
    const V = this.W.view, r = V.ride, f = V.fest;
    if (this.festive !== !!(f && f.watch)) { this.festive = !!(f && f.watch); $('hud').classList.toggle('festive', this.festive); }
    if (f && f.watch) { const n = Math.floor((f.t - 0.9) / SHOT); if (n !== this.shot) { this.shot = n; if (n >= 0 && n * SHOT < f.len - 5.5) this.boom(); } }
    if (this.W.playing && !r) this.labels();
    if (r) {
      if (r.car.kind === 'train' && !(this.W.transit.lines.includes(r.car.line) && r.car.line.trains.includes(r.car.t))) return this.leaveRide();
      if (r.car.kind === 'plane' && !(this.W.roads.airport && (r.car.gone || this.W.roads.airport.planes.includes(r.car)))) return this.leaveRide();
      if (r.car.gone) { this.toast(r.car.kind === 'plane' ? `飛行機は、${r.car.to || '遠くの街'}へ飛んでいきました！` : r.car.look ? `${r.car.name}さんは、家に帰りました` : r.car.wait > 150 ? '渋滞で動けなくて、あきらめて帰りました…' : r.car.kind === 'truck' ? '荷物がとどきました！' : r.car.kind === 'bus' ? '終点に着きました！' : r.car.kind === 'dust' ? 'ゴミを集め終わりました！' : `${r.car.name}さん、とうちゃく！`); this.leaveRide(); return; }
      $('rideName').textContent = this.carName(r.car);
      $('rideInfo').textContent = `${this.carText(r.car)}　時速${Math.round(r.car.v * 3.6)}km`;
    }
  }

  // ---------- 数字の表示 ----------
  refresh() {
    const C = this.W.city; if (!this.W.playing) return;
    $('cityName').textContent = C.name; $('rank').textContent = C.rank; $('pop').textContent = C.pop.toLocaleString();
    const d = C.date; $('date').textContent = `${d.year}年目 ${d.month}月 ${d.hour}時`;
    $('money').textContent = innerWidth < 960 && Math.abs(C.money) >= 1e10 ? `${(C.money / 1e8).toFixed(1)}億円` : yen(C.money); $('money').className = C.money < 0 ? 'bad' : '';
    const b = C.budget().total; $('flow').textContent = `月 ${signed(b)}`; $('flow').className = b < 0 ? 'bad' : 'good';
    $('sat').textContent = C.pop ? Math.round(C.sat) : '-'; $('sat').className = C.pop && C.sat < 45 ? 'bad' : '';
    [C.want.home, C.want.shop, C.want.factory].forEach((v, i) => { $('w' + (i + 1)).style.height = Math.max(0, v) * 100 + '%'; });
    for (const [id, u] of [['uP', C.power], ['uW', C.water], ['uG', C.trash]]) { const v = Math.round(u.need / u.have * 100), e = $(id); e.textContent = v > 100 ? '足りない！' : v + '%'; e.className = v > 100 ? 'bad' : v > 88 ? 'warn' : 'good'; }
    this.goal(); this.wishBox();
    const k = this.card;
    if (k && !$('card').matches(':active')) { if (k.wish) { if (C.wishes.has(k.wish)) this.showWish(k.wish); else this.closeCard(); } else if (k.area) this.showArea(k.area); else if (k.port) { if (this.W.roads.airport === k.port) this.showPort(); else this.closeCard(); } else if (k.line) { if (this.W.transit.lines.includes(k.line)) this.showLine(k.line); else this.closeCard(); } else if (k.walker) { if (k.walker.gone) this.closeCard(); } else if (k.car) { if (k.car.gone) this.closeCard(); else this.showCar(k.car); } else if (k.lot) { if (k.lot.alive) this.showLot(k.lot); else this.closeCard(); } else if (k.road) { if (this.W.roads.edges[k.road.id] === k.road) this.showRoad(k.road); else this.closeCard(); } }
  }
  goal() {
    const { city: C, roads: R, lots: L } = this.W;
    let t, p;
    let len = 0; for (const e of R.liveEdges()) if (!e.fixed && !R.beyond(e) && R.nodes[e.a].ok) len += e.len;
    const n = [0, 0, 0, 0, 0]; for (const l of L.list) n[l.zone]++;
    if (C.best < 100 && len < 580) { t = '①「道」をえらんで、今ある道の先からのばそう'; p = (len - 380) / 200; }
    else if (C.best < 100 && n[1] < 10) { t = '②「住宅」をえらんで、道ぞいの土地をなぞろう'; p = n[1] / 10; }
    else if (C.best < 100 && (n[2] < 3 || n[3] < 4)) { t = '③「お店」と「工場」の場所も決めよう'; p = (Math.min(3, n[2]) + Math.min(4, n[3])) / 7; }
    else if (C.power.need > C.power.have * 0.88) { t = '電気が足りない！「施設」で発電所を建てよう'; p = C.power.have / C.power.need; }
    else if (C.water.need > C.water.have * 0.88) { t = '水が足りない！「施設」で給水塔を建てよう'; p = C.water.have / C.water.need; }
    else if (!C.calm && C.trash.need > C.trash.have * 0.88) { t = 'ゴミがあふれそう！「施設」でゴミ処理場を建てよう'; p = C.trash.have / C.trash.need; }
    else if (!C.calm && C.pop > 450 && !C.fac.some(l => l.f === 'engine')) { t = '火事にそなえて、「施設」で消防署を建てよう'; p = 0; }
    else if (!C.calm3 && C.pop > 1800 && !C.fac.some(l => FAC[l.f].pupils)) { t = '子どもたちのために、「施設」で小中学校を建てよう'; p = 0; }
    else if (!C.calm3 && C.pop > 2400 && !C.fac.some(l => FAC[l.f].care)) { t = '「施設」で、病院を建てよう'; p = 0; }
    else { const g = GOALS[C.goal]; if (!g) { t = '大都市になりました！どこまで育つかな？'; p = 1; } else { t = `つぎの目標：人口${g.pop.toLocaleString()}人で「${g.rank}」`; p = C.pop / g.pop; } }
    if ($('goalText').textContent !== t) $('goalText').textContent = t;
    $('goalBar').style.width = Math.max(0, Math.min(1, p)) * 100 + '%';
  }
  // ---------- 住民のお願い ----------
  wishNews(w, how) {
    if (how === 'new') this.beep('tap');
    if (how === 'gone') this.toast(`「${WISH[w.k].name}」のお願いは、場所がなくなったので終わりました`, 4000);
    if (how === 'done') {
      const p = person(w), at = w.x === undefined ? null : { x: w.x, z: w.z }, V = this.W.view; this.beep('wish');
      this.voice(`${p.name}さん「${WISH[w.k].thanks}」`, at, 'good', 16000); this.toast(`お願いをかなえた！お礼に${yen(w.pay)}もらいました`, 5000);
      V.pop(at ? at.x : V.cam.x, at ? at.z : V.cam.z); this.wdone.push({ w, t: performance.now() + 9000 });
    }
  }
  /** 左上の札 */
  wishBox() {
    const C = this.W.city, box = $('wishes'), now = performance.now(); this.wdone = this.wdone.filter(d => d.t > now && !C.wishes.list.some(w => w.k === d.w.k)); // 「戻す」で、もう一度たのまれた時は消す
    const L = [...this.wdone.map(d => ({ w: d.w, st: 'done' })), ...C.wishes.list.map(w => ({ w, st: w.yes ? 'on' : 'new' }))].slice(0, 3), key = L.map(o => o.w.id + o.st).join();
    if (key !== this.wkey || box.children.length !== L.length) {
      this.wkey = key; box.textContent = '';
      for (const { w, st } of L) {
        const p = person(w), b = document.createElement('button'), cv = document.createElement('canvas'), d = document.createElement('div'); b.className = 'wish ' + st; cv.width = cv.height = 84;
        d.innerHTML = `<b></b><small></small>${st === 'done' ? '' : '<div class="bar"><i></i></div>'}`; d.firstChild.textContent = WISH[w.k].name; b.append(cv, d); portrait(cv, p.look, st === 'done' ? 0 : st === 'on' ? 1 : 2);
        d.children[1].textContent = st === 'done' ? `${p.name}さん「ありがとう！」` : st === 'new' ? `${p.name}さんから、お願い` : ''; if (st !== 'done') b.onclick = () => { if (C.wishes.has(w)) this.showWish(w); };
        box.append(b);
      }
    }
    L.forEach(({ w, st }, i) => { if (st !== 'on') return; if (!w.say) C.wishes.look(w); const d = box.children[i].lastChild; if (d.children[1].textContent !== w.say) d.children[1].textContent = w.say; d.querySelector('i').style.width = w.p * 100 + '%'; });
  }
  showWish(w) {
    const X = this.W.city.wishes, p = person(w), K = WISH[w.k]; if (!w.say) X.look(w);
    this.card = { wish: w };
    this.showCard(`<div class="who"><canvas id="face" width="168" height="168"></canvas><div><h3>${p.name}さんのお願い</h3><p>「${esc(wishText(w, 'text'))}」</p></div></div>
      <dl><dt>お礼</dt><dd class="good">${yen(w.pay)}</dd></dl><p><b>${esc(wishText(w, 'goal'))}</b><br>${esc(w.say)}</p><p>ヒント：${K.hint}</p>
      <div class="row">${w.yes ? '' : '<button class="btn main" id="wY">引きうける</button>'}${w.x === undefined ? '' : '<button class="btn" id="wS">場所を見る</button>'}<button class="btn" id="wN">やめておく</button></div>`);
    portrait($('face'), p.look, w.yes ? 1 : 2);
    if ($('wY')) $('wY').onclick = () => { X.accept(w); this.beep('buy'); this.toast('引きうけた！ゆっくりでいいよ。時間切れはないからね', 3500); this.showWish(w); this.wishBox(); };
    if ($('wS')) $('wS').onclick = () => Object.assign(this.W.view.want, { x: w.x, z: w.z, dist: 230 });
    $('wN').onclick = () => { X.drop(w); this.beep('tap'); this.closeCard(); this.toast('わかった。また今度ね'); this.wishBox(); };
  }

  // ---------- 街が育った時のお祝い ----------
  /** みんなが集まる場所：人がいちばん多いあたりの道 */
  square() {
    const W = this.W; let x = 0, z = 0, n = 0; for (const l of W.lots.list) if (l.zone === 1 && l.b) { x += l.x * l.b.occ; z += l.z * l.b.occ; n += l.b.occ; }
    if (n) { x /= n; z /= n; } else { x = W.view.want.x; z = W.view.want.z; }
    const r = W.roads.nearestEdge(x, z, 1500); return r ? { x: r.x, z: r.z, e: r.e, s: r.s } : { x, z, e: null };
  }
  fest(g) {
    const V = this.W.view, p = this.square(), o = {}, P = []; let dx = 0, dz = -1;
    if (p.e) {
      pointAt(p.e, p.s, o); const s = o.dx * -Math.sin(V.want.yaw) + o.dz * -Math.cos(V.want.yaw) < 0 ? -1 : 1; dx = o.dx * s; dz = o.dz * s; // 道の先に花火が見えるように
      const e = p.e, a = e.trimA + 1.5, b = e.len - e.trimB - 1.5;
      for (let i = 0; i < 44 && b > a; i++) {
        const sd = i % 2 ? 1 : -1, s = p.s + ((i >> 1) - 11) * 1.5 + Math.random(), t = s < a || s > b ? a + Math.random() * (b - a) : s, kid = i % 4 === 1; pointAt(e, t, o); const w = (ROAD[e.type].cw + 0.5 + Math.random() * (ROAD[e.type].hw - ROAD[e.type].cw - 0.8)) * sd;
        P.push({ x: o.x + o.dz * w, z: o.z - o.dx * w, dx, dz, look: newLook(kid), color: [0xc94f4f, 0x3f6fb0, 0xf0ede4, 0xe0a63c, 0x7fa36b, 0x8a6bb0, 0xf08a5a][i % 7], sat: 95, kid, t: Math.random() * 6, hop: 0.12 + Math.random() * 0.3 });
      }
    }
    V.startFest(p.x, p.z, dx, dz, GOALS.indexOf(g), P); this.shot = -9;
  }
  party(g) {
    this.lastGoal = g; this.fest(g); this.beep('goal'); this.W.due('g' + GOALS.indexOf(g), `「${g.rank}」になった日`);
    const prev = GOALS[GOALS.indexOf(g) - 1], N = [...Object.values(FAC), ROAD[HIGH]].filter(f => f.need > prev.pop && f.need <= g.pop).map(f => f.name), box = $('fest');
    box.innerHTML = `<h2>「${g.rank}」になりました！</h2><p>人口${g.pop.toLocaleString()}人。お祝い金${yen(g.gift)}がとどきました</p>${N.length ? `<p>新しく作れる：${N.join('・')}</p>` : ''}<div class="row"><button class="main" id="fV">お祝いを見に行く</button><button id="fN">閉じる</button></div>`;
    box.hidden = false; clearTimeout(this._f); this._f = setTimeout(() => { box.hidden = true; }, 20000);
    $('fV').onclick = () => this.watch(g); $('fN').onclick = () => { box.hidden = true; };
  }
  /** 花火のよく見える場所へ行く */
  watch(g) {
    const V = this.W.view; $('fest').hidden = true; this.leaveRide(); this.setTool('look'); this.setLayer(''); this.closeCard(); this.fest(g);
    const f = V.fest; f.watch = true; const y = Math.atan2(-f.dx, -f.dz);
    Object.assign(V.want, { x: f.x - f.dx * 16, z: f.z - f.dz * 16, dist: 46, tilt: -0.43, yaw: V.cam.yaw + Math.atan2(Math.sin(y - V.cam.yaw), Math.cos(y - V.cam.yaw)) });
  }
  /** 花火の「ドン」という音 */
  boom() {
    if (!this.W.sound) return;
    try {
      const A = this.sound();
      if (!this.noise) { const b = this.noise = A.createBuffer(1, A.sampleRate * 0.8, A.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / A.sampleRate * 7); }
      const s = A.createBufferSource(), f = A.createBiquadFilter(), g = A.createGain(); s.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = 260 + Math.random() * 160; g.gain.value = 0.32; s.connect(f).connect(g).connect(A.destination); s.start();
    } catch { /* 音が出せない端末でも見られる */ }
  }

  voice(text, at, tone, ms = 11000) {
    if (/停電|こわれた|水が出ない|火事だ/.test(text)) this.beep('bad');
    const b = document.createElement('button'); b.className = `voice ${tone}`; b.textContent = text;
    if (at) { const s = document.createElement('small'); s.textContent = 'タップして見に行く'; b.append(s); }
    b.onclick = () => { if (at && !this.W.view.ride) Object.assign(this.W.view.want, { x: at.x, z: at.z, dist: 260 }); b.remove(); };
    const box = $('voices'); box.prepend(b); while (box.children.length > 3) box.lastChild.remove();
    setTimeout(() => b.remove(), ms);
  }
  toast(t, ms = 2600) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(this._t); this._t = setTimeout(() => e.classList.remove('on'), ms); }
  /** 調べる地図：heat=渋滞、air=空気、util=電気と水 */
  setLayer(k) {
    const V = this.W.view; V.layer = k; V.setHeat(k === 'heat'); V.setAir(k === 'air' ? this.W.city.air : null); if (this.W.transit) V.setLines(k === 'line' || this.tool === 'transit', this.draft.plan); this.W.lots.version++;
    $('layers').hidden = !k; $('tools').querySelector('[data-a=layer]').classList.toggle('on', !!k);
    for (const b of $('layers').querySelectorAll('[data-l]')) b.classList.toggle('on', b.dataset.l === k);
    const sq = (c, t) => `<em style="background:${c}"></em>${t}`;
    $('heatkey').innerHTML = k === 'heat' ? 'すいている<i style="background:linear-gradient(90deg,#3fa66b,#9cc04a,#f0b429,#e4572e,#9b1c31)"></i>こんでいる' : k === 'air' ? 'きれい<i style="background:linear-gradient(90deg,#fff0,#a08a50,#c83c78)"></i>よごれている' : k === 'trash' ? sq('#2fae62', 'きれい') + sq('#f5a11c', 'たまっている') + sq('#a01838', 'あふれている') + sq('#8a55c0', '処理場') : k === 'safe' ? sq('#2fae62', '安心') + sq('#f5a11c', '消防車が遠い') + sq('#3b78f0', '交番が遠い') + sq('#a01838', '両方') + sq('#8a55c0', '消防・警察') : k === 'edu' ? sq('#2fae62', '安心') + sq('#f5a11c', '学校が遠い') + sq('#3b78f0', '病院が遠い') + sq('#a01838', '両方') + sq('#8a55c0', '学校・病院') : k === 'line' ? '色のついた線が、バスと電車の通る道' : sq('#2fae62', '足りている') + sq('#f5a11c', '停電') + sq('#3b78f0', '断水') + sq('#a01838', '両方') + sq('#8a55c0', '施設');
  }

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
      <h3>街の決まり</h3><label class="check"><input type="checkbox" id="cl" ${C.clean ? 'checked' : ''}>工場や発電所に、けむりをへらす機械を付ける（よごれが6割へるけれど、毎月お金がかかる）</label>
      <h3>1か月の見こみ</h3><table id="bt"></table>
      <h3>借りているお金：<span id="ln"></span></h3><p>利子はなし。返すまで金額は変わらないので、好きな時に返そう。</p>
      <div class="row"><button class="btn" data-b="1">1億円借りる</button><button class="btn" data-b="5">5億円借りる</button><button class="btn" data-r="1">1億円返す</button><button class="btn" data-r="all">返せるだけ返す</button></div><p id="lm"></p>
      <div class="row foot"><button class="btn main" data-x>閉じる</button></div>`);
    const draw = () => {
      const b = C.budget(), row = (n, v, c = '') => `<tr class="${c}"><td>${n}</td><td class="${v < 0 ? 'bad' : ''}">${signed(v)}</td></tr>`;
      $('bt').innerHTML = row('住民税', b.home) + row('お店の税', b.shop) + row('工場の税', b.factory) + row('道の修理', b.road) + row('役所などの費用', b.service) + row('発電所・学校・病院などの施設', b.fac) + (b.transit ? row('バスと電車の運賃', b.fare) + row('バスと電車の費用', b.transit) : '') + (this.W.roads.hasHigh || b.toll ? row('高速道路の通行料', b.toll) : '') + (b.portKeep ? row('空港の収入', b.port) + row('空港の費用', b.portKeep) : '') + (C.clean ? row('けむりをへらす機械', b.clean) : '') + row('合計', b.total, 'sum');
      $('ln').textContent = yen(C.loan); $('lm').textContent = `あと${yen(C.loanMax - C.loan)}まで借りられます（人口がふえると、もっと借りられる）`;
      for (const q of $('panelBody').querySelectorAll('[data-b]')) q.disabled = C.loan >= C.loanMax;
      for (const q of $('panelBody').querySelectorAll('[data-r]')) q.disabled = !C.loan || C.money <= 0;
      this.refresh();
    };
    $('cl').onchange = e => { C.clean = e.target.checked; draw(); };
    for (const i of $('panelBody').querySelectorAll('input[type=range]')) i.oninput = () => { C.tax[i.dataset.k] = +i.value; i.nextElementSibling.textContent = i.value + '%'; C.demand(); draw(); };
    for (const q of $('panelBody').querySelectorAll('[data-b]')) q.onclick = () => { C.borrow(+q.dataset.b * OKU); draw(); };
    for (const q of $('panelBody').querySelectorAll('[data-r]')) q.onclick = () => { C.repay(q.dataset.r === 'all' ? Infinity : +q.dataset.r * OKU); draw(); };
    draw();
  }
  /** 街の記録（グラフ） */
  graph() {
    const C = this.W.city, g = GOALS[C.goal - 1];
    this.panel(`<h2>街の記録</h2><p>かなえたお願い：<b>${C.wishes.done}</b>こ</p><div id="gBox"></div><div class="row foot">${C.goal > 1 ? `<button class="btn" id="gF">「${g.rank}」のお祝いをもう一度見る</button>` : ''}<button class="btn" id="gA">アルバムを見る</button><button class="btn main" data-x>閉じる</button></div>`); drawGraph($('gBox'), C, yen); $('gA').onclick = () => showAlbum(this);
    if ($('gF')) $('gF').onclick = () => { this.close(); this.watch(g); };
  }
  menu() {
    const W = this.W, q = W.quality;
    this.panel(`<h2>メニュー</h2>
      <h3>街の写真</h3><div class="row"><button class="btn" id="mA">アルバムを見る</button></div>
      <h3>画面の重さ</h3><div class="seg" id="qs"><button data-q="auto">おまかせ</button><button data-q="light">軽い</button><button data-q="pretty">きれい</button></div><p>今は1秒に約${Math.round(W.fps)}コマ・車${W.traffic.cars.length}台・歩く人${W.traffic.walkers.length}人</p>
      <h3>空の明るさ</h3><div class="seg" id="ds"><button data-d="0">昼と夜がある</button><button data-d="1">ずっと昼</button></div>
      <h3>音</h3><div class="seg" id="ss"><button data-n="1">鳴らす</button><button data-n="0">鳴らさない</button></div>
      <h3>街のデータ</h3><p>自動で、この端末の中に保存しています。ブラウザのデータを消すと街も消えるので、大事な街はファイルに書き出しておこう。</p>
      <div class="row"><button class="btn" id="mS">今すぐ保存</button><button class="btn" id="mE">ファイルに書き出す</button><button class="btn" id="mT">はじめの画面へ</button></div>
      <h3>ゲームの更新</h3><p>今の版：${VERSION}</p><div class="row"><button class="btn" id="mU">新しい版に更新する</button></div>
      <h3>動かし方</h3><p>1本指でなぞる：動かす ／ 2本指：広げる・せばめる・回す<br>マウス：左ボタンで動かす、右ボタンで回す、ホイールで近づく</p>
      <div class="row foot"><button class="btn main" data-x>閉じる</button></div>`);
    const mark = () => { for (const b of $('qs').children) b.classList.toggle('on', b.dataset.q === W.quality); for (const b of $('ds').children) b.classList.toggle('on', !!+b.dataset.d === W.always); for (const b of $('ss').children) b.classList.toggle('on', !!+b.dataset.n === W.sound); };
    for (const b of $('ss').children) b.onclick = () => { W.sound = !!+b.dataset.n; this.keep(); this.beep('tap'); mark(); };
    for (const b of $('qs').children) b.onclick = () => { W.setQuality(b.dataset.q); mark(); };
    for (const b of $('ds').children) b.onclick = () => { W.always = !!+b.dataset.d; this.keep(); mark(); };
    $('mA').onclick = () => showAlbum(this);
    $('mS').onclick = () => this.toast(W.saveNow() ? '保存しました' : '保存できませんでした'); $('mE').onclick = () => store.exportFile(W); $('mU').onclick = e => this.W.update(e.target); $('mT').onclick = () => { this.close(); W.stop(); };
    mark(); void q;
  }
  async readFile(f) {
    $('file').value = ''; if (!f) return;
    let d; try { d = JSON.parse(await f.text()); } catch { return this.toast('このファイルは読めませんでした'); }
    const n = [1, 2, 3].find(k => !store.load(k));
    if (!n) return this.toast('セーブがいっぱいです。先にどれかを消してね');
    if (d && d.city) d.city.aid = ''; // 同じ街を2つ読みこんでも、アルバムがまざらないようにする
    try { this.W.start(n, d); if (Array.isArray(d.album)) this.W.album.fill(d.album); this.toast('読みこみました'); } catch (e) { console.error(e); this.W.playing = false; this.title(); this.toast(e.newer ? '新しい版で作った街だよ。先にゲームを新しくしてね' : 'このゲームの保存データではないみたい'); }
  }
}
