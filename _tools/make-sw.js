// 電波がなくても開けるように、sw.js を作る。ゲームを直したら、公開の前に必ず実行する： node _tools/make-sw.js
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.resolve(__dirname, '..'), list = d => fs.readdirSync(path.join(root, d)).sort().map(f => `${d}/${f}`);
const files = ['index.html', 'style.css', 'manifest.webmanifest', ...list('js'), ...list('lib').filter(f => f.endsWith('.js')), ...list('icons'), ...list('sounds').filter(f => f.endsWith('.mp3'))];
// 版の日時。中身が変わった時だけ新しくする
const norm = f => { const d = fs.readFileSync(path.join(root, f)); return /\.(png|mp3)$/.test(f) ? d : Buffer.from(d.toString('utf8').replace(/\r\n/g, '\n')); };
const vf = path.join(root, 'js/version.js'), body = crypto.createHash('sha1'); for (const f of files) if (f !== 'js/version.js') body.update(f).update(norm(f));
const mark = body.digest('hex').slice(0, 10);
if (!fs.existsSync(vf) || !fs.readFileSync(vf, 'utf8').includes(mark)) { const d = new Date(Date.now() + 9 * 3600e3).toISOString(); fs.writeFileSync(vf, `// _tools/make-sw.js が作る（${mark}）\nexport const VERSION = '${d.slice(0, 10)} ${d.slice(11, 16)}';\n`); if (!files.includes('js/version.js')) files.push('js/version.js'); }
const h = crypto.createHash('sha1'); for (const f of files) h.update(f).update(norm(f));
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
