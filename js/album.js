// 街のアルバム。写真は街のセーブとは別に、この端末のブラウザの中（IndexedDB）に入れる。ネットには送らない
export const MAX = 12; // 自動の写真が12枚、自分でとった写真が12枚まで（自分の写真で、自動の写真が消えないように分ける）
const NOTE = 30, IMG = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
const $ = id => document.getElementById(id);
const when = p => `${Math.floor((p.month + 3) / 12) + 1}年目 ${(p.month + 3) % 12 + 1}月 ${p.hour}時`;
const people = p => `人口 ${p.pop.toLocaleString()}人`;
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let base = null;
const open = () => base || (base = new Promise((ok, no) => {
  const r = indexedDB.open('machi-album', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('aid', 'aid');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
const run = async (mode, f) => {
  const d = await open();
  return new Promise((ok, no) => { const t = d.transaction('photos', mode), q = f(t.objectStore('photos')); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => no(t.error); });
};
/** ファイルから来た写真も通るので、形を確かめてから使う */
function clean(list, aid) {
  const num = (v, b) => (Number.isFinite(v) ? Math.min(b, Math.max(0, Math.round(v))) : 0), out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (!p || typeof p.img !== 'string' || p.img.length > 1.5e6 || !IMG.test(p.img)) continue;
    const key = /^(start|[gy]\d{1,4})$/.test(p.key) ? p.key : ''; if (out.filter(q => !q.key === !key).length >= MAX) continue;
    out.push({ id: newId() + out.length, aid, key, title: String(p.title || '').slice(0, 30), note: String(p.note || '').slice(0, NOTE), month: num(p.month, 1e6), hour: num(p.hour, 23), pop: num(p.pop, 1e7), at: num(p.at, 1e14), img: p.img });
  }
  return out;
}

export class Album {
  constructor() { this.aid = ''; this.list = []; this.ready = false; this.turn = 0; this.onFail = () => {}; }
  sort() { this.list.sort((a, b) => a.month * 24 + a.hour - b.month * 24 - b.hour || a.at - b.at); }
  /** 街を開いた時に、その街の写真を読む */
  async open(aid) {
    const turn = ++this.turn; this.aid = aid; this.list = []; this.ready = false;
    let L = []; try { L = await run('readonly', s => s.index('aid').getAll(aid)); } catch (e) { console.warn('アルバムを開けませんでした', e); }
    if (turn !== this.turn) return; // その間に、別の街を開いた
    this.list = L.filter(p => p && IMG.test(p.img)); this.sort(); this.ready = true;
  }
  /** ファイルから読みこんだ写真を入れる */
  fill(list) { this.turn++; this.list = clean(list, this.aid); this.sort(); this.ready = true; for (const p of this.list) this.write(p); }
  write(p) { return run('readwrite', s => { s.put(p); }).catch(e => { console.warn('写真を保存できませんでした', e); this.onFail(); }); }
  get auto() { return this.list.filter(p => p.key); }
  get mine() { return this.list.filter(p => !p.key); }
  /** 写真を足す。key があれば自動の写真で、いっぱいなら古い「○年」の写真と入れかえる。自分の写真がいっぱいなら null */
  add({ key = '', title = '', month, hour, pop, img }) {
    if (!key && this.mine.length >= MAX) return null;
    const A = this.auto; if (key && A.length >= MAX) this.remove(A.find(p => p.key[0] === 'y') || A[1]); // 1枚目は、いつも残す
    const p = { id: newId(), aid: this.aid, key, title, note: '', month, hour, pop, at: Date.now(), img };
    this.list.push(p); this.sort(); this.write(p); return p;
  }
  remove(p) { this.list = this.list.filter(q => q !== p); run('readwrite', s => { s.delete(p.id); }).catch(e => console.warn('写真を消せませんでした', e)); }
  pack() { return this.list.map(({ key, title, note, month, hour, pop, at, img }) => ({ key, title, note, month, hour, pop, at, img })); }
  /** 街を消した時は、写真も消す */
  static erase(aid) { if (aid) run('readwrite', s => { const q = s.index('aid').openKeyCursor(IDBKeyRange.only(aid)); q.onsuccess = () => { const c = q.result; if (c) { s.delete(c.primaryKey); c.continue(); } }; }).catch(e => console.warn('写真を消せませんでした', e)); }
}

// ---------- 画面 ----------
const text = (t, c, s) => { const e = document.createElement(t); if (c) e.className = c; e.textContent = s; return e; };
/** 写真のならんだ画面 */
export function showAlbum(ui) {
  const { auto, mine } = ui.W.album;
  ui.panel(`<div class="album"><h2>街のアルバム</h2>
    <h3>自動の写真（${auto.length}/${MAX}枚）</h3><p>街が大きくなった時と、1年ごとに、同じ場所からとれます。いっぱいになったら、古い「○年」の写真と入れかわります。</p>
    ${auto.length > 1 ? '<div class="row"><button class="btn main" id="aP">街が育つようすを見る</button></div>' : ''}<div class="shots" id="aL"></div>
    <h3>自分でとった写真（${mine.length}/${MAX}枚）</h3>${mine.length ? '' : '<p>カメラのボタンで、好きな景色をとれるよ。乗り物に乗っている時もとれるよ。</p>'}<div class="shots" id="aM"></div>
    <div class="row foot"><button class="btn main" data-x>閉じる</button></div></div>`);
  if ($('aP')) $('aP').onclick = () => grow(ui, auto);
  for (const p of [...auto, ...mine]) {
    const b = document.createElement('button'), i = document.createElement('img'); i.src = p.img; i.alt = p.title || '街の写真'; i.decoding = 'async';
    b.append(i, text('b', '', p.note || p.title || '自分でとった写真'), text('small', '', `${when(p)}・${people(p)}`)); b.onclick = () => view(ui, p); $(p.key ? 'aL' : 'aM').append(b);
  }
}
/** 1枚を大きく見る */
function view(ui, p) {
  const A = ui.W.album, L = [...A.auto, ...A.mine], n = L.indexOf(p); if (n < 0) return showAlbum(ui);
  ui.panel(`<div class="album"><img class="big" id="aI" alt="街の写真"><h2 id="aT"></h2><p id="aW"></p>
    <input type="text" id="aN" maxlength="${NOTE}" placeholder="ひとことを書く" aria-label="ひとこと" autocomplete="off">
    <div class="row foot"><button class="btn" id="aB" ${n ? '' : 'disabled'}>前</button><button class="btn" id="aF" ${n < L.length - 1 ? '' : 'disabled'}>次</button><button class="btn" id="aS">画像を保存</button><button class="btn" id="aD">消す</button><button class="btn main" id="aR">もどる</button></div></div>`);
  $('aI').src = p.img; $('aT').textContent = p.title || '自分でとった写真'; $('aW').textContent = `${when(p)}・${people(p)}`; $('aN').value = p.note;
  $('aN').oninput = e => { p.note = e.target.value.slice(0, NOTE); }; $('aN').onchange = () => A.write(p);
  $('aN').onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) e.target.blur(); };
  $('aB').onclick = () => view(ui, L[n - 1]); $('aF').onclick = () => view(ui, L[n + 1]); $('aR').onclick = () => showAlbum(ui);
  $('aS').onclick = () => saveImage(ui, p);
  $('aD').onclick = () => { // まちがえて消さないように、もう一度おしてもらう
    if ($('aD').dataset.ok) { A.remove(p); ui.toast('写真を消しました'); return showAlbum(ui); }
    $('aD').dataset.ok = '1'; $('aD').textContent = '本当に消す'; $('aD').classList.add('red');
  };
}
function saveImage(ui, p) {
  const s = atob(p.img.split(',')[1]), u = new Uint8Array(s.length); for (let i = 0; i < u.length; i++) u[i] = s.charCodeAt(i);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([u], { type: 'image/jpeg' }));
  a.download = `${ui.W.city.name.replace(/[\\/:*?"<>|]/g, '')}_${Math.floor((p.month + 3) / 12) + 1}年目${(p.month + 3) % 12 + 1}月.jpg`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** 同じ場所からとった写真を、順番に見くらべる */
function grow(ui, L) {
  ui.panel(`<div class="album"><img class="big" id="aI" alt="街の写真"><h2 id="aT"></h2><p id="aW"></p><input type="range" id="aG" min="0" max="${L.length - 1}" step="1" value="0" aria-label="写真をえらぶ">
    <div class="row foot"><button class="btn" id="aA">もう一度</button><button class="btn main" id="aR">もどる</button></div></div>`);
  const img = $('aI'); let n = 0, timer = 0;
  const show = k => { n = k; $('aG').value = k; img.src = L[k].img; $('aT').textContent = L[k].title; $('aW').textContent = `${when(L[k])}・${people(L[k])}`; };
  const play = () => { clearInterval(timer); show(0); timer = setInterval(() => { if (!img.isConnected || $('panel').hidden || n >= L.length - 1) return clearInterval(timer); show(n + 1); }, 1300); };
  $('aG').oninput = e => { clearInterval(timer); show(+e.target.value); }; $('aA').onclick = play; $('aR').onclick = () => { clearInterval(timer); showAlbum(ui); }; play();
}
