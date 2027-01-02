/* アプリ本体だけを端末に保存し、圏外でも起動できるようにする。記録データはここでは扱わない。 */
const CACHE = 'triage-v21';
const FILES = ['./', 'index.html', 'style.css', 'config.js', 'triage.js', 'store.js', 'photo.js', 'body.js', 'report.js', 'app.js', 'vendor/qrcode.js', 'vendor/jsQR.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('triage-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), root = new URL('./', self.location).pathname, rel = u.pathname.slice(root.length);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(root) || /^(rooms|photos)\//.test(rel)) return;
  const net = fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); } return r; });
  // 電波が弱いときに起動で待たされないよう、2.5秒で保存済みに切り替える
  e.respondWith(Promise.race([net, new Promise((_, no) => setTimeout(no, 2500))]).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || net)));
});
