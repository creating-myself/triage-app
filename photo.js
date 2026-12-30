/* 写真の保存と送信。本体の記録とは別の場所（photos/災害コード/写真ID）に置き、開いたときだけ読み込む。
 * 撮影後すぐ端末内(IndexedDB)に保存し、圏外なら後で送る。縮小して書き直すので位置情報などは残らない。 */
(function (root) {
  'use strict';
  const S = root.Store, mem = new Map(); let dbp = null, busy = false;
  const OK = /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/;
  function idb() {
    return dbp || (dbp = new Promise((ok, ng) => {
      const r = indexedDB.open('triage-photos', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('p', { keyPath: 'key' });
      r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error);
    }));
  }
  const tx = (mode, f) => idb().then(d => new Promise((ok, ng) => { const t = d.transaction('p', mode), q = f(t.objectStore('p')); t.oncomplete = () => ok(q && q.result); t.onerror = t.onabort = () => ng(t.error); }));
  const key = (room, id) => room + '/' + id;
  const url = (db, room, id) => `${db}/photos/${room}${id ? '/' + id : ''}.json`;

  async function shrink(file) {
    const u = URL.createObjectURL(file);
    try {
      const im = await new Promise((ok, ng) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ng(new Error('image')); i.src = u; });
      const k = Math.min(1, 1280 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', 0.65); if (!OK.test(out)) throw new Error('image'); return out;
    } finally { URL.revokeObjectURL(u); }
  }
  const P = {
    async add(id, file) {
      const data = await shrink(file), room = S.room, db = S.db;
      mem.set(key(room, id), data);
      await tx('readwrite', o => o.put({ key: key(room, id), room, id, db, data, sent: !db }));
      P.flush();
    },
    async get(id) { // 画像、または null（まだ届いていない）
      const room = S.room, k = key(room, id); if (mem.has(k)) return mem.get(k);
      let d = null;
      try { const r = await tx('readonly', o => o.get(k)); d = r && r.data; } catch (e) { /* 端末に保存できないブラウザ */ }
      if (!d && S.db) { try { const r = await fetch(url(S.db, room, id)); if (r.ok) d = await r.json(); } catch (e) { return null; } }
      if (typeof d !== 'string' || !OK.test(d)) return null;
      mem.set(k, d); return d;
    },
    async flush() {
      if (busy || !S.db) return; busy = true;
      try {
        const room = S.room, all = (await tx('readonly', o => o.getAll())).filter(x => x.room === room && !x.sent);
        for (const x of all) {
          const r = await fetch(url(x.db, x.room, x.id) + '?print=silent', { method: 'PUT', body: JSON.stringify(x.data) });
          if (!r.ok) break;
          await tx('readwrite', o => o.put(Object.assign(x, { sent: true })));
        }
      } catch (e) { /* 圏外：次の機会に送る */ } finally { busy = false; }
    },
    async unsent() { try { return (await tx('readonly', o => o.getAll())).filter(x => x.room === S.room && !x.sent).length; } catch (e) { return 0; } },
    async remove(id) {
      const room = S.room, db = S.db; mem.delete(key(room, id));
      try { await tx('readwrite', o => o.delete(key(room, id))); } catch (e) { /* noop */ }
      if (db) await fetch(url(db, room, id), { method: 'DELETE' }).catch(() => { });
    },
    async forget(room, remote) {
      const db = S.db; mem.clear();
      try { const ks = (await tx('readonly', o => o.getAllKeys())).filter(k => k.startsWith(room + '/')); await tx('readwrite', o => { ks.forEach(k => o.delete(k)); }); } catch (e) { /* noop */ }
      if (remote && db) await fetch(url(db, room), { method: 'DELETE' }).catch(() => { });
    }
  };
  setInterval(() => P.flush(), 10000);
  root.addEventListener('online', () => P.flush());
  root.Photo = P;
})(self);
