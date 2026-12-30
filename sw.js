// このファイルは _tools/make-sw.js が作る（手で直さない）。ゲームを端末に入れておき、電波がなくても開けるようにする
const NAME = 'machi-036953dd24';
const FILES = ["./","style.css","manifest.webmanifest","js/airport.js","js/album.js","js/buildings.js","js/graph.js","js/land.js","js/main.js","js/people.js","js/render.js","js/roads.js","js/save.js","js/sim.js","js/terrain.js","js/traffic.js","js/transit.js","js/ui.js","js/version.js","js/wish.js","lib/three.core.js","lib/three.module.js","icons/apple-180.png","icons/icon-192.png","icons/icon-512.png","icons/mask-512.png","sounds/bad.mp3","sounds/build.mp3","sounds/buy.mp3","sounds/goal.mp3","sounds/line.mp3","sounds/move.mp3","sounds/wish1.mp3","sounds/wish2.mp3","sounds/wish3.mp3"];
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
// 古い版の入れ物を片づける（このゲームの物だけ）
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('machi-') && n !== NAME).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(NAME).then(c => c.match(key, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
