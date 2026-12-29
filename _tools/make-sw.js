// 電波がなくても開けるように、sw.js を作る。ゲームを直したら、公開の前に必ず実行する： node _tools/make-sw.js
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.resolve(__dirname, '..'), list = d => fs.readdirSync(path.join(root, d)).sort().map(f => `${d}/${f}`);
const files = ['index.html', 'style.css', 'manifest.webmanifest', ...list('js'), ...list('lib').filter(f => f.endsWith('.js')), ...list('icons')];
const h = crypto.createHash('sha1'); for (const f of files) { let d = fs.readFileSync(path.join(root, f)); if (!f.endsWith('.png')) d = Buffer.from(d.toString('utf8').replace(/\r\n/g, '\n')); h.update(f).update(d); }
fs.writeFileSync(path.join(root, 'sw.js'), `// このファイルは _tools/make-sw.js が作る（手で直さない）。ゲームを端末に入れておき、電波がなくても開けるようにする
const NAME = 'machi-${h.digest('hex').slice(0, 10)}';
const FILES = ${JSON.stringify(['./', ...files.filter(f => f !== 'index.html')])};
self.addEventListener('install', e => e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
// 古い版の入れ物を片づける（このゲームの物だけ）
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('machi-') && n !== NAME).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = e.request.mode === 'navigate' ? './' : e.request;
  e.respondWith(caches.open(NAME).then(c => c.match(key, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
`);
console.log('sw.js を作りました', files.length, 'ファイル');
