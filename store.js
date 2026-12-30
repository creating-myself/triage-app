/* 共有データの保存と同期
 *  - 画面は Store.data を読み、変更は Store.update({'patients/ID/age': 44}) で行う
 *  - 変更は項目単位で送るので、別の人が別の項目を同時に直しても消し合わない
 *  - 圏外では端末に貯め、つながったときに順番に送る
 *  - 本番サーバーへ移すときは、この通信部分（GET / PATCH / EventSource）を差し替える
 */
(function (root) {
  'use strict';
  const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));
  const BADKEY = /^(__proto__|constructor|prototype)$/;
  const isObj = o => o && typeof o === 'object';

  function setPath(obj, path, val) {
    const ks = String(path).split('/').filter(Boolean);
    if (ks.some(k => BADKEY.test(k))) return obj;
    if (!ks.length) return isObj(val) ? clone(val) : {};
    const trail = []; let o = obj;
    for (let i = 0; i < ks.length - 1; i++) {
      if (!isObj(o[ks[i]])) { if (val === null) return obj; o[ks[i]] = {}; }
      trail.push([o, ks[i]]); o = o[ks[i]];
    }
    const last = ks[ks.length - 1];
    if (val === null || val === undefined) {
      delete o[last];
      for (let i = trail.length - 1; i >= 0; i--) { const [pa, k] = trail[i]; if (!Object.keys(pa[k]).length) delete pa[k]; else break; }
    } else o[last] = clone(val);
    return obj;
  }

  const S = {
    data: {}, room: null, db: '', state: 'idle', pending: 0, bad: 0, lastSync: 0, storageError: false,
    listeners: new Set(), setPath, clone
  };
  let base = {}, ops = [], es = null, timers = [], flushing = false, rev = 0, gen = 0, saveT = null, seq = 0;
  const kBase = () => `tri:base:${S.room}`;
  const kOb = () => `tri:ob:${S.room}:`;
  const url = () => `${S.db}/rooms/${S.room}.json`;

  function emit() {
    S.data = clone(base) || {};
    ops.forEach(op => Object.entries(op.patch).forEach(([p, v]) => { S.data = setPath(S.data, p, v); }));
    S.pending = ops.filter(o => !o.bad).length;
    S.bad = ops.filter(o => o.bad).length;
    S.listeners.forEach(f => f());
  }
  function put(k, v) {
    try { localStorage.setItem(k, v); S.storageError = false; return true; } catch (e) { S.storageError = true; return false; }
  }
  function saveBase() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { if (S.room && S.db) put(kBase(), JSON.stringify(base)); }, 300);
  }
  function applyBase(patch) {
    Object.entries(patch).forEach(([p, v]) => { base = setPath(base, p, v); });
    rev++; saveBase();
  }
  function loadOps() {
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k.startsWith(kOb())) { const o = JSON.parse(localStorage.getItem(k)); o.key = k; out.push(o); }
      }
    } catch (e) { /* 保存領域が使えない端末 */ }
    return out.sort((a, b) => a.key < b.key ? -1 : 1);
  }
  function setState(s) { if (S.state !== s) { S.state = s; S.listeners.forEach(f => f()); } }

  S.on = f => { S.listeners.add(f); return () => S.listeners.delete(f); };

  S.update = patch => {
    patch = clone(patch); // undefined はここで落ちる
    if (!Object.keys(patch).length) return;
    if (!S.db) { // 端末内モード：同じブラウザの別タブとは共有される
      try { base = JSON.parse(localStorage.getItem(kBase()) || '{}'); } catch (e) { /* そのまま */ }
      applyBase(patch); clearTimeout(saveT); put(kBase(), JSON.stringify(base)); emit(); return;
    }
    const key = kOb() + String(Date.now()).padStart(14, '0') + '-' + String(seq++).padStart(5, '0') + '-' + Math.random().toString(36).slice(2, 7);
    const op = { key, patch };
    ops.push(op); put(key, JSON.stringify({ patch }));
    emit(); flush();
  };

  async function flush() {
    if (flushing || !S.db || !S.room) return;
    flushing = true; const g = gen;
    const work = async () => {
      // 別タブが貯めた分も拾い、送信済みで消えた分は外す
      loadOps().forEach(o => { if (!ops.some(x => x.key === o.key)) ops.push(o); });
      ops.sort((a, b) => a.key < b.key ? -1 : 1);
      for (;;) {
        const op = ops.find(o => !o.bad);
        if (!op || g !== gen) return;
        let res;
        try {
          const ac = new AbortController(), t = setTimeout(() => ac.abort(), 12000);
          res = await fetch(url() + '?print=silent', { method: 'PATCH', body: JSON.stringify(op.patch), headers: { 'Content-Type': 'application/json' }, signal: ac.signal });
          clearTimeout(t);
        } catch (e) { if (g === gen) setState('offline'); return; }
        if (g !== gen) return;
        if (res.ok) {
          applyBase(op.patch); ops = ops.filter(o => o !== op);
          try { localStorage.removeItem(op.key); } catch (e) { /* noop */ }
          S.lastSync = Date.now(); setState('online'); emit();
        } else if (res.status === 401 || res.status === 403) { setState('denied'); return; }
        else if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          op.bad = true; put(op.key, JSON.stringify({ patch: op.patch, bad: true })); emit();
        } else { setState('offline'); return; }
      }
    };
    try {
      if (navigator.locks) await navigator.locks.request('tri-flush-' + S.room, work); else await work();
    } finally { flushing = false; }
  }

  async function pull() { // 取りこぼし対策の全体読み直し
    if (!S.db || !S.room) return;
    const g = gen, r0 = rev;
    try {
      const ac = new AbortController(), t = setTimeout(() => ac.abort(), 12000);
      const res = await fetch(url(), { signal: ac.signal, cache: 'no-store' }); 
      if (res.status === 401 || res.status === 403) { clearTimeout(t); if (g === gen) setState('denied'); return; }
      if (!res.ok) throw new Error(String(res.status));
      const d = await res.json(); clearTimeout(t);
      if (g !== gen) return;
      S.lastSync = Date.now(); S.state = 'online';
      if (rev === r0) { base = isObj(d) ? d : {}; saveBase(); }
      emit();
    } catch (e) { if (g === gen) setState('offline'); }
  }
  function connect() {
    if (!S.db) return;
    if (es) es.close();
    const g = gen;
    es = new EventSource(url());
    const on = kind => ev => {
      if (g !== gen) return;
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (!m) return;
      const prefix = String(m.path || '/');
      if (kind === 'put') base = setPath(base, prefix, m.data);
      else Object.entries(m.data || {}).forEach(([k, v]) => { base = setPath(base, prefix + '/' + k, v); });
      rev++; saveBase(); S.lastSync = Date.now(); S.state = 'online'; emit(); flush();
    };
    es.addEventListener('put', on('put'));
    es.addEventListener('patch', on('patch'));
    es.addEventListener('cancel', () => { if (g === gen) setState('denied'); });
    es.onerror = () => { if (g === gen) { if (S.state !== 'denied') setState('offline'); } };
  }

  S.sync = () => { flush(); return pull(); };
  S.retryBad = () => { ops.forEach(o => { if (o.bad) { delete o.bad; put(o.key, JSON.stringify({ patch: o.patch })); } }); emit(); flush(); };

  S.open = (room, db) => {
    S.close();
    S.room = room; S.db = (db || '').replace(/\/+$/, '');
    try { base = JSON.parse(localStorage.getItem(kBase()) || '{}') || {}; } catch (e) { base = {}; }
    ops = S.db ? loadOps() : [];
    S.state = S.db ? 'connecting' : 'local';
    emit();
    if (S.db) {
      connect(); pull(); flush();
      timers.push(setInterval(() => { if (ops.some(o => !o.bad)) flush(); }, 4000));
      let tick = 0; // 受信が生きている間は60秒ごと、切れている間は20秒ごとに読み直す
      timers.push(setInterval(() => { if (!es || es.readyState !== 1 || ++tick % 3 === 0) pull(); if (es && es.readyState === 2) connect(); }, 20000));
    }
  };
  S.close = () => {
    gen++; clearTimeout(saveT); timers.forEach(clearInterval); timers = [];
    if (es) { es.close(); es = null; }
    base = {}; ops = []; S.data = {}; S.room = null; S.state = 'idle';
  };
  S.forget = room => { // この端末から消す
    try {
      Object.keys(localStorage).filter(k => k === `tri:base:${room}` || k.startsWith(`tri:ob:${room}:`) || k === `tri:drafts:${room}`)
        .forEach(k => localStorage.removeItem(k));
    } catch (e) { /* noop */ }
  };

  if (root.addEventListener) {
    root.addEventListener('storage', e => {
      if (!S.room || !e.key) return;
      if (!S.db && e.key === kBase()) { try { base = JSON.parse(e.newValue || '{}') || {}; } catch (x) { return; } emit(); }
      if (S.db && e.key.startsWith(kOb())) {
        if (e.newValue === null) { // 別タブが送信し終えた
          const op = ops.find(o => o.key === e.key);
          if (op) { applyBase(op.patch); ops = ops.filter(o => o !== op); emit(); }
        } else if (!ops.some(o => o.key === e.key)) {
          const o = JSON.parse(e.newValue); o.key = e.key; ops.push(o); ops.sort((a, b) => a.key < b.key ? -1 : 1); emit();
        }
      }
    });
    root.addEventListener('online', () => S.sync());
    root.addEventListener('offline', () => { if (S.db) setState('offline'); });
    if (root.document) root.document.addEventListener('visibilitychange', () => {
      if (!root.document.hidden && S.db && S.room) { if (!es || es.readyState === 2) connect(); S.sync(); }
    });
  }
  root.Store = S;
})(typeof self !== 'undefined' ? self : this);
