/* 試験用の同期サーバー（追加インストール不要）
 *   node server/server.js 8080
 * アプリの配信と、Firebase Realtime Database 互換の GET / PATCH / EventSource を1つで行います。
 * 認証・暗号化・保存はありません（止めるとデータは消えます）。閉じたネットワークでの試験専用です。
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), PORT = Number(process.argv[2]) || 8080;
const photos = new Map(), rooms = new Map(), subs = new Map();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const PUBLIC = /^\/(index\.html|[\w-]+\.(js|css|webmanifest)|(icons|vendor)\/[\w.-]+)$/;
const BAD = /^(__proto__|constructor|prototype)$/;

function set(o, p, v) {
  const ks = p.split('/').filter(Boolean);
  if (!ks.length || ks.some(k => BAD.test(k))) return;
  const trail = [];
  for (const k of ks.slice(0, -1)) {
    if (!o[k] || typeof o[k] !== 'object') { if (v === null) return; o[k] = {}; }
    trail.push([o, k]); o = o[k];
  }
  const last = ks[ks.length - 1];
  if (v === null) { delete o[last]; for (const [pa, k] of trail.reverse()) { if (!Object.keys(pa[k]).length) delete pa[k]; else break; } }
  else o[last] = v;
}
const send = (res, ev, d) => res.write(`event: ${ev}\ndata: ${JSON.stringify(d)}\n\n`);

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const m = u.pathname.match(/^\/rooms\/([A-Za-z0-9-]{12,40})(?:\/([\w/-]+))?\.json$/);
  if (m) {
    const id = m[1];
    if (req.method === 'GET' && /text\/event-stream/.test(req.headers.accept || '')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      send(res, 'put', { path: '/', data: rooms.get(id) || null });
      if (!subs.has(id)) subs.set(id, new Set());
      subs.get(id).add(res);
      const t = setInterval(() => send(res, 'keep-alive', null), 25000);
      return req.on('close', () => { clearInterval(t); subs.get(id).delete(res); });
    }
    if (req.method === 'GET') {
      let d = rooms.get(id) || null;
      for (const k of (m[2] || '').split('/').filter(Boolean)) d = d && Object.hasOwn(d, k) ? d[k] : null;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(d));
    }
    if (req.method === 'PATCH' && !m[2]) {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
      return req.on('end', () => {
        let patch; try { patch = JSON.parse(body); } catch (e) { res.writeHead(400); return res.end(); }
        if (!patch || typeof patch !== 'object' || Object.keys(patch).some(k => /[.$#[\]]/.test(k))) { res.writeHead(400); return res.end(); }
        if (!rooms.has(id)) rooms.set(id, {});
        for (const [p, v] of Object.entries(patch)) set(rooms.get(id), p, v);
        (subs.get(id) || []).forEach(s => send(s, 'patch', { path: '/', data: patch }));
        res.writeHead(204); res.end();
      });
    }
    res.writeHead(405); return res.end();
  }
  const ph = u.pathname.match(/^\/photos\/([A-Za-z0-9-]{12,40})(?:\/(\w+))?\.json$/);
  if (ph) {
    const key = ph[1] + '/' + (ph[2] || '');
    if (req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(photos.get(key) || 'null'); }
    if (req.method === 'DELETE') { [...photos.keys()].filter(k => ph[2] ? k === key : k.startsWith(key)).forEach(k => photos.delete(k)); res.writeHead(204); return res.end(); }
    if (req.method === 'PUT' && ph[2]) {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 3e6) req.destroy(); });
      return req.on('end', () => { photos.set(key, body); res.writeHead(204); res.end(); });
    }
    res.writeHead(405); return res.end();
  }
  const f = u.pathname === '/' ? '/index.html' : u.pathname;
  if (!PUBLIC.test(f)) { res.writeHead(404); return res.end('not found'); }
  fs.readFile(path.join(ROOT, f), (e, d) => {
    if (e) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(f === '/config.js' ? d + '\nwindow.APP_CONFIG.dbUrl = location.origin;\n' : d);
  });
}).listen(PORT, () => console.log(`http://localhost:${PORT} で起動しました（同じWi-Fiのスマホからは このPCのIPアドレス:${PORT}）`));
