// 全体のまとめ役：街を用意して、毎コマ「計算 → 表示」をくり返す
import { Roads } from './roads.js';
import { Lots } from './buildings.js';
import { City } from './sim.js';
import { Traffic } from './traffic.js';
import { View } from './render.js';
import { Land } from './land.js';
import { ground, setGround } from './terrain.js';
import { Transit } from './transit.js';
import { UI } from './ui.js';
import * as store from './save.js';
import { Album } from './album.js';

const W = { slot: 0, playing: false, speed: 1, always: false, quality: 'auto', fps: 60, past: [] };
W.view = new View(document.getElementById('view')); W.album = new Album();

function fresh() {
  setGround([], []);
  W.roads = new Roads();
  const R = W.roads; R.land = new Land();
  // となり町からの道。東西に1本ずつある
  const a = R.addNode(-1500, 0, true), b = R.addNode(-1000, 0), c = R.addNode(-620, 0);
  R.addEdge(a, b, 0, 0, 0, { straight: true, fixed: true }); R.addEdge(b, c, 0, 0, 0, { straight: true });
  const d = R.addNode(1500, 0, true), e = R.addNode(1000, 0), f = R.addNode(820, 0);
  R.addEdge(d, e, 0, 0, 0, { straight: true, fixed: true }); R.addEdge(e, f, 0, 0, 0, { straight: true });
  R.refresh();
  W.lots = new Lots(R); W.lots.sync();
  W.city = new City(R, W.lots);
  const o = W.traffic; W.traffic = new Traffic(R, W.lots);
  if (o) { W.traffic.max = o.max; W.traffic.maxWalk = o.maxWalk; }
  W.city.onTrip = (k, p, q, r) => W.traffic.spawn(k, p, q, r);
  W.transit = W.city.transit = W.traffic.transit = W.lots.transit = new Transit(R, W.lots);
  R.rails = () => W.transit.rails; // 高速道路が、線路をよける時に使う
  W.city.onSend = (k, p, q, r, t) => W.traffic.send(k, p, q, r, t);
  W.transit.onLost = l => ui.toast(`バス停が足りなくなって、「${l.name}」がなくなりました`, 4000);
}
fresh();
const ui = W.ui = new UI(W);

/** 自動の写真。街が大きくなった時と1年ごとに、とる予定を入れる。道具を使っている間は待つ */
const due = new Map(); let startT = 0;
W.due = (key, title) => { if (!W.city.snap.includes(key)) due.set(key, title); };
W.snap = (key = '', title = '') => {
  const C = W.city; if (key && !C.shot) { const p = C.pop < 50 ? { x: -540, z: -20 } : ui.square(); C.shot = { x: Math.round(p.x), z: Math.round(p.z) }; }
  return W.album.add({ key, title, month: C.month, hour: C.hour, pop: C.pop, img: W.view.photo(key ? C.shot : null) });
};
function autoPhoto(now, force) {
  const C = W.city, V = W.view; if (!W.playing || !W.album.ready || now - startT < 2500) return;
  const y = C.month && C.month % 12 === 0 ? 'y' + C.month / 12 : '';
  if (!C.snap.includes('start')) W.due('start', C.pop < 50 ? '街のはじまり' : 'アルバムのはじまり'); else if (y) W.due(y, `街ができて${C.month / 12}年`);
  if (!due.size || (!force && (V.zoneMode || V.landMode || V.layer || seen.lot !== W.lots.version || seen.nature <= 0))) return;
  const [key, title] = [...due].pop(); C.snap.push(...due.keys()); if (y && !C.snap.includes(y)) C.snap.push(y); due.clear(); // いっぺんに来た時は、1枚だけとる
  W.snap(key, title);
}

W.start = (slot, data, name) => {
  fresh();
  W.view.follow = null; W.view.fest = null; W.view.pops = [];
  W.slot = slot; W.past = [];
  if (data) store.unpack(W, data); else { W.city.name = name; Object.assign(W.view.want, { x: -640, z: 10, dist: 480, yaw: 0, tilt: 0 }); }
  W.traffic.reset();
  W.speed = 1; W.playing = true; due.clear(); startT = performance.now(); W.album.open(W.city.aid);
  seen.road = seen.lot = seen.nature = seen.land = seen.transit = seen.port = -1; month = -1;
  ui.begin();
  store.save(W, slot);
};
W.stop = () => { if (due.size) autoPhoto(performance.now(), true); if (W.playing) store.save(W, W.slot); W.playing = false; W.view.ride = null; W.view.fest = null; W.view.pops = []; ui.title(); };
/** 建てる前の街をおぼえておく（5回ぶん） */
W.mark = () => { W.past.push(JSON.stringify(store.pack(W))); if (W.past.length > 5) W.past.shift(); };
W.undo = () => {
  const d = W.past.pop(); if (!d) return false;
  const C = W.city, cam = { ...W.view.want }, { air, shot, snap } = C; C.air = air.slice(); store.unpack(W, JSON.parse(d)); Object.assign(C, { air, shot, snap }); // とった写真は、もどさない
  Object.assign(W.view.want, cam); Object.assign(W.view.cam, cam);
  W.traffic.reset(); seen.road = seen.lot = seen.nature = seen.land = seen.transit = seen.port = -1;
  return true;
};
W.saveNow = () => (W.playing ? store.save(W, W.slot) : false);
/** 道や土地を変えたあとに必ず呼ぶ */
W.roadsChanged = () => { if (W.roads.airport) W.roads.airport.link(); const lost = W.lots.sync(); W.traffic.roadsChanged(); W.transit.roadsChanged(); W.city.scan(); return lost; };

const seen = { road: -1, lot: -1, nature: -1, land: -1, built: 0, transit: -1, ground: ground.version };
let month = -1, last = performance.now(), slowT = 0, alive = 0, lotT = 0, natureT = 0, heatT = 0, saveT = 0, photoT = false;
const perf = { n: 0, t: 0, bad: 0, good: 0 };

/** 重い時は自動で画面のこまかさ → 車の数 → 影 の順にへらす */
function tune(dt) {
  if (dt > 0.4) { perf.n = perf.t = 0; return; } // 画面が裏にかくれている時は数えない
  perf.n++; perf.t += dt;
  if (perf.t < 1.5) return;
  W.fps = perf.n / perf.t; perf.n = perf.t = 0;
  if (W.quality !== 'auto' || document.hidden) return;
  const v = W.view, tr = W.traffic, top = Math.min(window.devicePixelRatio || 1, 1.6);
  if (W.fps < 33) { perf.bad++; perf.good = 0; } else if (W.fps > 52) { perf.good++; perf.bad = 0; } else perf.bad = perf.good = 0;
  if (perf.bad >= 2) {
    perf.bad = 0;
    if (v.ratio > 1) v.setRatio(Math.max(1, v.ratio - 0.3));
    else if (tr.max > 180) { tr.max -= 100; tr.maxWalk = Math.max(30, tr.maxWalk - 40); }
    else if (v.shadows) { v.shadows = false; seen.lot = seen.road = -1; } else if (v.ratio > 0.7) v.setRatio(v.ratio - 0.15);
    perf.lock = 12;
  } else if (perf.good >= 6 && !(perf.lock > 0 && perf.lock--)) {
    perf.good = 0;
    if (tr.max < 500) { tr.max += 60; tr.maxWalk = Math.min(160, tr.maxWalk + 20); } else if (v.ratio < top) v.setRatio(Math.min(top, v.ratio + 0.2));
  }
}
W.setQuality = q => {
  W.quality = q;
  const v = W.view, t = W.traffic, top = Math.min(window.devicePixelRatio || 1, 2);
  if (q === 'light') { v.setRatio(Math.min(1, top)); v.shadows = false; t.max = 180; t.maxWalk = 40; }
  else if (q === 'pretty') { v.setRatio(top); v.shadows = true; t.max = 500; t.maxWalk = 160; }
  else { v.setRatio(Math.min(top, 1.6)); v.shadows = true; t.max = 380; t.maxWalk = 120; }
  seen.lot = seen.road = -1;
};

function frame(now) {
  requestAnimationFrame(frame);
  const real = (now - last) / 1000, dt = Math.min(real, 0.1);
  last = now;
  tune(real);
  W.step(dt, now);
  W.view.draw();
}
W.step = (dt, now = performance.now()) => {
  const { view, city, traffic: tr, lots, roads } = W;
  const go = W.playing && W.speed ? dt * W.speed : 0;
  if (go) { city.advance(go); tr.update(go); }
  slowT += dt;
  if (slowT > 0.25) { slowT = 0; tr.tuneCars(); if (go) tr.tuneBuses(0.25 * W.speed); tr.tuneWalkers(city.pop, city.hour, view.ride && view.ride.car); ui.refresh(); photoT = true; }
  if (seen.ground !== ground.version) { seen.ground = ground.version; view.updateTerrain(); seen.road = seen.nature = seen.land = -1; natureT = 0; }
  if (seen.road !== roads.version) { seen.road = roads.version; view.setRoads(roads); seen.nature = -1; }
  { const p = roads.airport ? roads.airport.version : 0; if (seen.port !== p) { seen.port = p; view.setAirport(roads.airport); seen.nature = -1; } }
  if (seen.transit !== W.transit.version) { seen.transit = W.transit.version; view.setRails(W.transit, roads); seen.nature = -1; }
  if (seen.lot !== lots.version && now - lotT > 90) {
    seen.lot = lots.version; lotT = now; view.setLots(lots);
    const built = city.count[1] + city.count[2] + city.count[3] + city.count[4];
    if (built !== seen.built || seen.nature < 0) { seen.built = built; seen.nature = 0; }
  }
  if (seen.nature <= 0 && now - natureT > 600) { seen.nature = 1; natureT = now; view.placeNature(roads, lots, W.transit); }
  if (seen.land !== roads.land.version || seen.landMode !== view.landMode) { seen.land = roads.land.version; seen.landMode = view.landMode; view.setLand(roads.land, view.landMode); }
  if (now - heatT > 1200) { heatT = now; if (view.heat) view.setHeat(true); if (view.layer === 'air') view.setAir(city.air); if (view.layer === 'trash' || view.layer === 'safe' || view.layer === 'edu') lots.version++; }
  if (go) alive += go;
  if (month !== city.month) { month = city.month; view.season(month); }
  saveT += dt;
  if (W.playing && saveT > 25) { saveT = 0; W.saveNow(); }
  if (photoT) { photoT = false; autoPhoto(now); }
  view.setTime(city.hour + city.frac, W.always || !W.playing);
  if (!W.playing) view.want.yaw += dt * 0.03;
  ui.frame(dt);
  view.move(dt);
  view.setMovers(tr, view.ride && view.ride.inside ? view.ride.car : null);
  view.setPlanes(roads.airport);
  view.setLights(tr);
  view.setAlive(alive);
  view.setFest(dt);
};
addEventListener('resize', () => W.view.resize());
document.addEventListener('visibilitychange', () => { if (document.hidden) W.saveNow(); last = performance.now(); });
addEventListener('pagehide', () => W.saveNow());
window.MACHI = W; // 動作確認用

// ホーム画面に置いて、アプリのように使うための準備
/** 「新しい版に更新する」ボタン。街を保存してから、新しい版を取りに行く */
W.update = async b => {
  if (!W.saveNow() && W.playing) return ui.toast('街を保存できなかったので、更新をやめました');
  const sw = navigator.serviceWorker, g = sw && await sw.getRegistration().catch(() => null);
  if (W.fresh || !g) return location.reload();
  b.disabled = true; ui.toast('新しい版をさがしています…', 20000); W.updating = true;
  try {
    await g.update();
    const n = g.installing || g.waiting;
    if (!n) { W.updating = false; b.disabled = false; return ui.toast('もう、いちばん新しい版です'); }
    n.addEventListener('statechange', () => { if (n.state === 'redundant') { W.updating = false; b.disabled = false; ui.toast('うまく更新できませんでした。あとでもう一度ためしてね'); } });
  } catch { W.updating = false; b.disabled = false; ui.toast('ネットにつながっていないみたい。つながる所で押してね'); }
};
const again = () => { if (!W.playing && document.getElementById('panel').hidden) ui.title(); };
addEventListener('beforeinstallprompt', e => { e.preventDefault(); W.install = e; again(); });
addEventListener('appinstalled', () => { W.install = null; again(); });
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.search === '?sw')) {
  let had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(e => console.warn('電波なしの準備ができませんでした', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had) { had = true; return; } // はじめて入れた時
    // はじめの画面ならすぐ切りかえる。遊んでいる時は、じゃまをしない
    if (W.updating || (!W.playing && document.getElementById('panel').hidden)) { W.saveNow(); location.reload(); }
    else ui.toast('新しい版がとどきました。「≡」の「更新する」で使えます', 6000);
    W.fresh = true;
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); // 街のデータが自動で消されにくくなる
}
ui.title();
requestAnimationFrame(frame);
