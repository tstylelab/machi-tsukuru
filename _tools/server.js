// 試しに遊ぶための小さなサーバー。使い方： node _tools/server.js [ポート] [--lan]
// ふだんは、このPCからしか開けない。--lan を付けた時だけ、同じ家のWi-Fiのタブレットからも開ける
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const port = Number(process.argv[2]) || 8770, lan = process.argv.includes('--lan');
const root = path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.mp3': 'audio/mpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8' };
http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent((req.url || '/').split('?')[0]); } catch { res.writeHead(400); return res.end('400'); }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.resolve(path.join(root, p));
  // ゲームのフォルダの外や、.git などの隠しフォルダは見せない
  if (!file.startsWith(root + path.sep) || path.relative(root, file).split(path.sep).some(s => s.startsWith('.'))) { res.writeHead(403); return res.end('403'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('404'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`このPC： http://localhost:${port}/`);
  if (lan) for (const a of Object.values(os.networkInterfaces()).flat()) if (a.family === 'IPv4' && !a.internal) console.log(`タブレット： http://${a.address}:${port}/`);
});
