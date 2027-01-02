/* 画面 */
(function () {
  'use strict';
  const T = window.Triage, S = window.Store, B = window.Body, PH = window.Photo, CFG = window.APP_CONFIG || {};
  const $ = s => document.querySelector(s);
  const esc = v => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = p => p + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(5)), b => (b % 36).toString(36)).join('');
  const pad = n => String(n).padStart(2, '0');
  const hm = t => { if (!Number(t)) return ''; const d = new Date(Number(t)); return `${d.getHours()}:${pad(d.getMinutes())}`; };
  const ls = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const ROLES = { field: '現場隊員', hq: '指揮隊', dispatch: '司令課', hosp: '医療機関' };
  const ST = { wait: '待機', moving: '搬送中', arrived: '病院到着' };
  const HST = { open: '受入可', check: '未回答', closed: '受入不可' };
  // 現場に来る部隊。cap=搬送できる人数、doc=医師数の初期値
  const UNITS = { 救急隊: { cap: 4 }, ヘリ: { cap: 1 }, 大型バス: { cap: 40 }, DMAT: { cap: 0, doc: 1 }, YMAT: { cap: 0, doc: 1 }, ドクターカー: { cap: 1, doc: 1 }, その他: { cap: 1 } };
  const UST = { req: '要請中', go: '出場中', here: '現場活動中', away: '病院待機中', left: '活動終了' };
  const PLACES = ['現場', '傷病者集積場所', 'トリアージポスト', '現場救護所', '救護所'];

  /* ---------- 状態 ---------- */
  let me = null, drafts = {}, known = null, sh = null; // sh: 開いているシート
  const ui = { tab: 'tag', pid: null, face: 'front', side: 'f', cat: '', wait: false, q: '', table: null, sel: new Set(), torn: null };
  const can = { triage: () => me.role === 'field', hospital: () => me.role === 'hq' || me.role === 'dispatch', transport: () => me.role === 'hq' }; // hospital=病院情報・共有の管理（指揮隊と司令課） transport=搬送の決定（指揮隊）
  const saveMe = () => { try { sessionStorage.setItem('tri:me', JSON.stringify(me)); } catch (e) { /* noop */ } ls.set('tri:me', me); };
  const saveDrafts = () => { if (!ls.set('tri:drafts:' + me.room, drafts)) toast('端末に下書きを保存できません。空き容量を確認してください'); };
  const reg = id => (S.data.patients || {})[id];
  const patient = id => drafts[id] || (reg(id) ? Object.assign({}, reg(id), { id }) : null);
  const list = o => Object.entries(o || {}).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => Object.assign({}, v, { id }));
  const hosp = id => (S.data.hospitals || {})[id], veh = id => (S.data.vehicles || {})[id];
  /* 部隊名＝隊の名前＋種別の記号（横浜救急隊 → 横浜A） */
  const TYPES = { A: '救急隊', P: '消防隊', M: 'ミニ消防隊', 指: '指揮隊', '': 'その他' };
  const typeOpts = [['A', '救急隊 A'], ['P', '消防隊 P'], ['M', 'ミニ消防隊 M'], ['指', '指揮隊 指'], ['', 'その他']];
  const splitUnit = u => { const m = String(u || '').match(/^(.+?)([APM指])$/); return m ? { base: m[1], kind: m[2] } : { base: String(u || ''), kind: u ? '' : 'P' }; };
  function makeUnit(base, kind) { // 「横浜救急隊」「横浜A」と入力されても「横浜」に直してから組み立てる
    let b = clean(base).replace(/(ミニ消防隊|消防隊|救急隊|指揮隊)$/, '');
    if (kind && b.length > 1 && b.toUpperCase().endsWith(kind)) b = b.slice(0, -1);
    return { unit: b ? b + kind : '', org: b ? b + (kind ? TYPES[kind] : '') : '' };
  }
  // カードの番号は「部隊名-3桁」（横浜A-001）。QRの中にだけ印刷ごとの照合記号(tok)があり、同じ番号のカードが2枚あるときに気づくために使う
  const toks = {}; // 読み取ったカードの照合記号
  const numOf = c => c.slice(-3), unitOf = c => c.slice(0, -4);
  const tokOf = (p, c) => c === p.band ? p.tok : (Object.values(p.attach || {}).find(x => x && x.to === c && x.tok) || {}).tok;
  const clash = (p, c) => !!(toks[c] && tokOf(p, c) && toks[c] !== tokOf(p, c));
  const curUnit = p => { const c = T.bandState(p).code; return c ? unitOf(c) : p.unit; };
  const tagNo = p => T.bandState(p).code || `${p.unit || '?'}-仮${p.no || '?'}`;
  const catChip = c => c === null ? '<span class="cat cn">未</span>' : `<span class="cat c${c}">${T.CATS[c].sym}<small>${T.CATS[c].color}</small></span>`;
  const sexT = s => s === 'M' ? '男' : s === 'F' ? '女' : '';
  const ageT = a => a ? a + (/^\d+$/.test(a) ? '歳' : '') : '';
  const whoT = p => esc([p.name, ageT(p.age), sexT(p.sex)].filter(Boolean).join('・'));
  const hName = p => (hosp((p.tr || {}).hospitalId) || {}).name || p.hospitalText || '';
  const vName = p => (veh((p.tr || {}).vehicleId) || {}).name || p.carrier || '';
  const btn = (a, label, cls = '', extra = '') => `<button class="btn ${cls}" data-a="${a}" ${extra}>${label}</button>`;
  const N = c => `${T.CATS[c].sym}（${T.CATS[c].color}）`;
  const lastR = p => T.byEntry(p).filter(r => r.cat).pop() || {};
  const ago = p => (p.tr || {}).status === 'arrived' ? '' : T.elapsed(lastR(p).at, Date.now());
  const trendT = (p, max = 5) => { const a = T.trend(p).map(c => T.CATS[c].sym); return a.length > max ? `${a[0]}→…→${a.slice(1 - max).join('→')}` : a.join('→'); };
  // カードと搬送の注意
  function bandNote(p) {
    const b = T.bandState(p); if (p.draft) return '';
    return (b.conflict.length ? `カード要確認 ${b.conflict.join('・')}` : '') || (b.urgent ? '至急カード交換' : b.pending ? `カード未装着（表示は${T.CATS[b.mark].sym}）` : '');
  }
  const review = p => { const t = p.tr || {}, c = T.catOf(p); return (t.hospitalId || t.order) && t.cat && t.cat !== c && t.status !== 'arrived' ? `区分変更 ${T.CATS[t.cat].sym}→${T.CATS[c].sym}・搬送の見直し` : ''; };
  /* 搬送の目標時間 */
  const goal = () => T.goalRule((S.data.meta || {}).goal), goalOf = p => T.goalState(p, goal(), Date.now());
  const goalCats = g => [...g.cats].map(c => T.CATS[c].color).join('・'), goalWhat = g => g.end === 'depart' ? '搬送開始' : '搬送先の決定';
  const isOver = p => { const x = goalOf(p); return !!x && !x.done && x.over; };
  function goalNote(p) {
    if (!me || me.role === 'hosp' || p.draft) return ''; const g = goal(), x = goalOf(p); if (!x || x.done || !(x.over || x.soon)) return '';
    const w = g.end === 'depart' ? '未出発' : '搬送先未定';
    return x.over ? ` <em class="flag late">⏱ ${w} ${g.min}分以上（${T.elapsed(x.at, Date.now())}）</em>` : ` <em class="flag soon">⏱ ${w} まもなく${g.min}分</em>`;
  }
  const flags = p => { const b = bandNote(p), v = review(p), k = T.bandState(p); return goalNote(p) + (b ? ` <em class="flag ${k.urgent || k.conflict.length ? 'urg' : ''}">${esc(b)}</em>` : '') + (v ? ` <em class="flag rev">${esc(v)}</em>` : ''); };
  const did = id => `data-id="${esc(id)}"`;

  /* ---------- 共通部品 ---------- */
  let toastT;
  function toast(t) { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 3500); }
  function ask(text, ok = 'はい', cancel = 'やめる') {
    return new Promise(res => {
      const d = $('#ask');
      d.innerHTML = `<p>${esc(text).replace(/\n/g, '<br>')}</p><div class="row"><button class="btn" value="0">${esc(cancel)}</button><button class="btn pri" value="1">${esc(ok)}</button></div>`;
      const done = v => { d.onclick = d.oncancel = null; if (d.open) d.close(); res(v); };
      d.onclick = e => { const b = e.target.closest('button'); if (b) done(b.value === '1'); };
      d.oncancel = e => { e.preventDefault(); done(false); };
      d.showModal();
    });
  }
  function drop() { stopVoice(); if (sh && sh.onClose) sh.onClose(); }
  function openSheet(o) { drop(); sh = o; $('#sheetwrap').hidden = false; document.body.classList.add('locked'); drawSheet(); ($('#sheet [autofocus]') || $('#sheet')).focus(); if (o.ready) o.ready(); }
  function drawSheet() {
    const old = $('#sheet .sbody'), y = old && sh.drawn ? old.scrollTop : 0;
    $('#sheet').innerHTML = `<div class="shead"><h2>${esc(sh.title)}</h2><button class="x" data-a="closeSheet" aria-label="閉じる">×</button></div><div class="sbody">${sh.body()}</div>${sh.foot && sh.foot() ? `<div class="sfoot">${sh.foot()}</div>` : ''}`;
    $('#sheet .sbody').scrollTop = sh.steps ? 0 : y; sh.drawn = true;
  }
  function closeSheet() {
    if (!sh) return;
    if (sh.prev) { const { prev, onCancel } = sh; drop(); sh = prev; drawSheet(); $('#sheet').focus(); if (onCancel) onCancel(); return; } // 元の入力に戻る
    const cancel = sh.onCancel; drop(); sh = null; $('#sheetwrap').hidden = true; $('#sheet').innerHTML = ''; document.body.classList.remove('locked'); render(); if (cancel) cancel();
  }

  /* ---------- 音声 ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let vs = null, lastStop = 0; // vs: 聞き取り中の状態
  const micBtn = (label = '音声で入力') => `<button class="mic" data-a="mic" type="button" data-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 0-7 0v6A3.5 3.5 0 0 0 12 15zm6-3.5a6 6 0 0 1-12 0H4a8 8 0 0 0 7 7.94V22h2v-2.56a8 8 0 0 0 7-7.94z"/></svg><span>${label}</span></button><p class="vmsg" id="vmsg" aria-live="polite"></p><input id="vfall" hidden placeholder="ここを押し、キーボードのマイクで話す" aria-label="キーボードの音声入力" autocomplete="off">`;
  const vmsg = t => { const e = $('#vmsg'); if (e) e.textContent = t; };
  function micLook(cls, text) { const m = $('.mic'); if (!m) return; m.classList.remove('wait', 'on', 'hear'); if (cls) m.classList.add(cls); m.querySelector('span').textContent = text || m.dataset.label; }
  function stopVoice() {
    if (!vs) return; const v = vs; vs = null; clearTimeout(v.t1); clearTimeout(v.t2); clearTimeout(v.t3);
    if (v.r) { v.r.onstart = v.r.onaudiostart = v.r.onspeechstart = v.r.onresult = v.r.onend = v.r.onerror = null; try { v.r.abort(); } catch (e) { /* noop */ } }
    lastStop = Date.now(); micLook('');
  }
  function voiceFail(t) { stopVoice(); vmsg(t); const f = $('#vfall'); if (f && !$('#inp')) { f.hidden = false; } }
  /* 聞き取り。準備ができてから「お話しください」と出し、聞き逃したら自動で3回まで聞き直す。
   * sh.accept(候補) が値を返せたら確定する（言い終わりを待たずに反応できる） */
  function startVoice() {
    if (!SR) return voiceFail($('#inp') ? 'このブラウザは音声入力に未対応です。入力欄を押し、キーボードのマイクで話してください。' : 'このブラウザは音声入力に未対応です。下の欄からキーボードのマイクで話せます。');
    stopVoice(); const v = vs = { tries: 0, err: '' };
    const begin = () => {
      if (vs !== v) return; const r = v.r = new SR(); let alts = [], fin = false;
      r.lang = 'ja-JP'; r.interimResults = true; r.maxAlternatives = 5; r.continuous = false;
      const ready = () => { if (vs !== v || v.ready) return; v.ready = true; clearTimeout(v.t1); micLook('on', 'お話しください'); if (navigator.vibrate) navigator.vibrate(40); v.t1 = setTimeout(v.halt, 12000); };
      // 止める。スマホが「終わり」を返さないことがあるので、2秒待っても返らなければこちらで終える
      v.halt = () => { if (vs !== v || v.t3) return; clearTimeout(v.t2); try { r.stop(); } catch (e) { /* noop */ } v.t3 = setTimeout(() => { v.hung = true; end(); }, 2000); };
      const done = () => { const a = alts; stopVoice(); if (sh && sh.voice) sh.voice(a[0], a); };
      v.ready = false; v.err = ''; micLook('wait', '準備中…まだ話さないでください');
      v.t1 = setTimeout(() => { if (vs === v && !v.ready) voiceFail('音声入力を開始できませんでした。もう一度押すか、キーボードのマイクを使ってください。'); }, 5000);
      r.onstart = () => setTimeout(ready, 250); r.onaudiostart = ready;
      r.onspeechstart = () => { ready(); micLook('hear', '聞いています'); };
      r.onresult = e => {
        const rs = Array.from(e.results), head = rs.slice(0, -1).map(x => x[0].transcript).join(''), last = rs[rs.length - 1];
        const was = alts[0]; alts = Array.from(last, x => (head + x.transcript).trim()).filter(Boolean); fin = !!last.isFinal; if (!alts.length) return;
        vmsg(`「${alts[0]}」`); if (alts[0] === was && !fin && v.t2 && !(sh && sh.accept)) return; clearTimeout(v.t2);
        // 途中経過でも、答えが0.6秒変わらなければ確定する（「あり」→「ありません」の早合点を防ぐ間）
        if (sh && sh.accept && sh.accept(alts, true)) v.t2 = setTimeout(() => { if (vs === v) done(); }, fin ? 0 : 600);
        else if (!(sh && sh.accept)) v.t2 = setTimeout(v.halt, fin ? 700 : 2000); // 文章：2秒言葉が増えなければ話し終わりとみなす
      };
      r.onerror = e => { v.err = e.error; };
      const end = () => {
        if (vs !== v) return; clearTimeout(v.t1); clearTimeout(v.t2); clearTimeout(v.t3); v.t2 = v.t3 = null;
        if (alts.length) return done();
        if (v.hung && !v.stop) return voiceFail('音声入力が反応しないため、止めました。もう一度押すか、キーボードのマイクで話してください。');
        if (v.err === 'not-allowed' || v.err === 'service-not-allowed') return voiceFail('音声入力が許可されていません。ブラウザの設定でマイクを許可してください。ホーム画面から開いているときは、ブラウザで開くと使えることがあります。');
        if (v.err === 'audio-capture') return voiceFail('マイクが見つかりません。');
        if (v.err === 'network' && ++v.net > 1) return voiceFail('音声認識に接続できません。電波の良い所で試すか、画面で選んでください。');
        if (v.stop || ++v.tries >= 3) return voiceFail(v.stop ? '' : '聞き取れませんでした。スマホを口元に近づけて、もう一度押してください。');
        micLook('wait', '聞き直します…'); v.t1 = setTimeout(begin, 300);
      };
      r.onend = end;
      try { r.start(); } catch (e) { voiceFail('音声入力を開始できませんでした。もう一度押してください。'); }
    };
    const ae = document.activeElement, typing = ae && /^(INPUT|TEXTAREA)$/.test(ae.tagName); if (typing) ae.blur(); // キーボードを閉じてからマイクを使う（同時に使うと固まる機種がある）
    v.net = 0; const wait = typing || Date.now() - lastStop < 350 ? 400 : 0; // 直前の聞き取りが終わりきるのも待つ
    if (wait) { micLook('wait', '準備中…まだ話さないでください'); v.t1 = setTimeout(begin, wait); } else begin();
  }
  function micTap() {
    if (!vs) { if (sh) sh.vmode = true; return startVoice(); }
    if (sh) sh.vmode = false; const v = vs; v.stop = true;
    if (v.r && v.ready) { micLook('wait', '止めています…'); v.halt(); } else stopVoice();
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopVoice(); });

  /* ---------- QRカード ---------- */
  // QRの中身は TRIAGE:照合記号-番号:部隊名（傷病者の情報は入れない）
  const bandOf = t => {
    const x = String(t || '').normalize('NFKC').trim(), q = x.match(/^TRIAGE:([A-Z0-9]{4})-(\d{3})(?::(.{1,24}))?$/i);
    if (q) {
      const tok = q[1].toUpperCase(); let u = clean(q[3] || '');
      if (!u) { const ps = list(S.data.patients).concat(list(drafts)), hit = ps.flatMap(p => T.bandState(p).bands.map(b => b.code).filter(c => tokOf(p, c) === tok && numOf(c) === q[2]))[0]; u = hit ? unitOf(hit) : me.unit; } // 部隊名の入っていない古いカード
      if (!u) return null; const c = `${u}-${q[2]}`; toks[c] = tok; return c;
    }
    const m = x.match(/^(.*?)[\s‐-―−ー－-]*(\d{1,3})$/); if (!m || /^TRIAGE/i.test(x)) return null; // 手入力「横浜A-1」「横浜A1」、番号だけなら自分の部隊
    const u = clean(m[1]).replace(/[apm]$/, k => k.toUpperCase()) || me.unit, n = Number(m[2]); if (!u || !n) return null;
    const c = `${u}-${m[2].padStart(3, '0')}`; delete toks[c]; return c;
  };
  const clean = u => String(u || '').normalize('NFKC').replace(/[.#$\[\]\/,:]/g, '').trim();
  const oldBands = p => { const s = T.bandState(p); return s.bands.map(b => b.code).filter(b => b !== s.code); };
  // 番号から傷病者を探す。付け替え前の古いカードでも同じ人が開く
  const findBand = b => { const d = list(drafts).find(p => p.band === b), ps = list(S.data.patients); return d || ps.find(p => T.bandState(p).code === b) || ps.find(p => oldBands(p).includes(b)) || null; };
  const tearT = c => c === '3' ? 'カードはもぎらず、そのまま装着してください' : `カードを ${N(c)}が一番下になるようにもぎってください`;
  const bandPid = b => 'b' + b;
  function qrSvg(text, margin = 0) { window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8']; const q = window.qrcode(0, 'Q'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin, scalable: true }); }
  function scanSheet(o = {}) {
    const onBand = o.onBand || openBand;
    let stream = null, on = true, raf = 0; const cv = document.createElement('canvas');
    openSheet({
      title: o.title || 'QRカードを読み取る', prev: o.prev, onCancel: o.onCancel,
      body: () => `${o.lead || ''}<div class="cam"><video id="vid" playsinline muted></video><i></i></div><p class="vmsg" id="vmsg" aria-live="polite">カメラを準備しています…</p>
        <div class="inline"><label for="inp">番号で入力</label><input id="inp" placeholder="例 横浜A-1" autocapitalize="characters" autocomplete="off">${btn('saveInp', '開く')}</div>`,
      async ready() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return vmsg('この開き方ではカメラを使えません（https で開く必要があります）。番号を入力してください。');
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }); }
        catch (e) { return vmsg('カメラを使えません。ブラウザの設定で許可するか、番号を入力してください。'); }
        if (!on) return stream.getTracks().forEach(t => t.stop());
        const v = $('#vid'); v.srcObject = stream; await v.play().catch(() => { }); vmsg('カードのQRを枠に入れてください');
        let last = 0;
        const loop = t => {
          if (!on) return; raf = requestAnimationFrame(loop);
          if (t - last < 120 || !v.videoWidth) return; last = t;
          const k = Math.min(1, 640 / v.videoWidth); cv.width = v.videoWidth * k; cv.height = v.videoHeight * k;
          const c = cv.getContext('2d', { willReadFrequently: true }); c.drawImage(v, 0, 0, cv.width, cv.height);
          const r = window.jsQR(c.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
          if (r && r.data) { const b = bandOf(r.data); if (b) { if (navigator.vibrate) navigator.vibrate(80); onBand(b); } else vmsg('傷病者用カードのQRではありません。'); }
        };
        raf = requestAnimationFrame(loop);
      },
      onClose() { on = false; cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach(t => t.stop()); },
      save() { const b = bandOf($('#inp').value); if (!b) return vmsg('「横浜A-1」のように、部隊名と番号を入れてください。'); onBand(b); }
    });
  }
  function openBand(b) {
    const p = findBand(b);
    if (p && clash(p, b)) return clashSheet(p, b);
    if (p) { ui.pid = p.id; ui.face = 'front'; closeSheet(); toast(oldBands(p).includes(b) && !T.bandState(p).conflict.length ? `${b} は×を付けた古いカードです。いまの番号は ${tagNo(p)} です` : `${tagNo(p)} を開きました`); scrollTo(0, 0); return; }
    if (!can.triage()) { vmsg(`${b} はまだ登録されていません。`); return; }
    const n = T.living(S.data).filter(x => T.bandState(x).pending).length;
    if (!n) { closeSheet(); newDraft(b); return; }
    // 付け替えたのに読み取りを忘れたカードを、別人として二重登録しないための確認
    openSheet({ title: `${b} は未登録です`, body: () => `<button class="bigopt" data-a="bandNew" data-v="${b}"><b>新しい傷病者</b><span>この人のタッグを作ります</span></button><button class="bigopt" data-a="bandSwap" data-v="${b}"><b>付け替えたカード</b><span>カード未装着の人が${n}名います。続けて古いカードを読み取ります</span></button>` });
  }
  function clashSheet(p, b) { openSheet({ title: `${b} は使用済みです`, body: () => `<p class="warn">同じ番号の<b>別のカード</b>が、すでに登録されています。</p><p>別の番号のカードを付けて、読み取り直してください。</p><button class="bigopt" data-a="open" ${did(p.id)}><b>登録済みの人を見る</b><span>${catChip(T.catOf(p))} ${whoT(p) || '氏名・年齢 未記入'}</span></button>`, foot: () => btn('scan', '別のカードを読み取る', 'pri big') }); }
  function rebandDraft(id) { // 記入中のカードを別のカードに替える
    scanSheet({ title: 'カードを替える', onBand(b) {
      if (findBand(b)) return vmsg(`${b} は使用済みです。別のカードを読み取ってください。`);
      const d = drafts[id]; delete drafts[id]; d.id = bandPid(b); d.band = b; d.unit = unitOf(b); if (toks[b]) d.tok = toks[b]; else delete d.tok; drafts[d.id] = d; saveDrafts(); ui.pid = d.id; closeSheet(); toast(`番号を ${b} に替えました`);
    } });
  }
  function swapSheet(b) { // 新しいカードを先に読んだとき：古いカードで本人を特定する
    scanSheet({
      title: '古いカードを読み取る', lead: `<p>新しいカード <b>${esc(b)}</b> を付けた人の、×を付けた古いカードを読み取ってください。</p>`,
      async onBand(o) {
        const p = findBand(o); if (!p || p.draft) return vmsg(`${o} は登録されていません。`);
        if (!T.bandState(p).pending) return vmsg(`${o} の人は付け替え待ちではありません。番号を確かめてください。`);
        drop(); if (await confirmBand(p.id, b)) { attach(p.id, b); ui.pid = p.id; } closeSheet();
      }
    });
  }
  // 新しいカードを読み取り、確認して番号を返す。やめたときは null（元の入力に戻る）
  const confirmBand = (id, b, cat) => { const p = patient(id), s = T.bandState(p); return ask(`${s.code}（${T.CATS[s.mark].sym}${T.CATS[s.mark].color}）→ ${b}（${T.CATS[cat || T.catOf(p)].sym}${T.CATS[cat || T.catOf(p)].color}）\n${[p.name, ageT(p.age), sexT(p.sex)].filter(Boolean).join('・') || '氏名・年齢 未記入'}\n番号を更新します。同じ人のカードですか？`, '更新する'); };
  function newBandSheet(id, cat) {
    return new Promise(res => {
      const from = sh, p = patient(id), s = T.bandState(p), black = s.mark === '0';
      scanSheet({
        title: '新しいカードを付ける', prev: from, onCancel: () => res(null),
        lead: `<ol class="steps"><li>新しいカードを${cat === '3' ? 'もぎらずに' : ` ${catChip(cat)} が一番下になるようにもぎり`}、もう1枚装着する</li><li>前のカード <b>${esc(s.code)}</b> に大きく×を付ける${black ? '（付けてあればそのまま）' : ''}。QRには掛けない</li><li>新しいカードのQRを読み取る</li></ol>`,
        async onBand(b) {
          if (b === s.code) return vmsg(`${b} は今のカードです。新しいカードを読み取ってください。`);
          if (findBand(b)) return vmsg(`${b} は使用済みです。別のカードを読み取ってください。`);
          drop(); // カメラを止めて確認する
          if (!await confirmBand(id, b, cat)) { vmsg('更新していません。続けるときは番号を入力するか、×で戻ってやり直してください。'); return; }
          if (from) { sh = from; drawSheet(); } else { sh.onCancel = null; closeSheet(); }
          res(b);
        }
      });
    });
  }
  const seqNext = p => Math.max(Date.now(), ...T.byEntry(p).map(x => (Number(x.seq) || 0) + 1), ...Object.values(p.attach || {}).map(x => (Number(x.seq) || 0) + 1));
  const attachPatch = (p, to, seq, from) => ({ [`patients/${p.id}/attach/${uid('a')}`]: { from: from || T.bandState(p).code, to, tok: tokOf(p, to) || toks[to] || null, at: Date.now(), seq, by: me.name || '', org: me.org || me.unit || '' } });
  function attach(id, b) { const p = patient(id), old = tagNo(p); S.update(Object.assign(attachPatch(p, b, seqNext(p)), { [`patients/${id}/updatedAt`]: Date.now() })); toast(`番号を ${old} → ${b} に更新しました`); }
  async function attachLater(id) { const b = await newBandSheet(id, T.catOf(patient(id))); if (b) attach(id, b); }
  function pickBandSheet(id) { // 圏外の2隊が別々のカードを付けたとき
    openSheet({ title: '正しいカードを選ぶ', body: () => `<p>この人には、有効なカードが複数登録されています。残すカードを選び、ほかのカードに×を付けてください。</p>${T.bandState(patient(id)).conflict.map(b => `<button class="bigopt" data-a="keepBand" ${did(id)} data-v="${esc(b)}"><b>${esc(b)}</b><span>このカードを残す</span></button>`).join('')}` });
  }
  function keepBand(id, b) {
    const p = patient(id), patch = {}; let q = seqNext(p);
    T.bandState(p).conflict.filter(x => x !== b).forEach(x => Object.assign(patch, attachPatch(p, b, q++, x))); S.update(patch); closeSheet(); toast(`番号は ${b} です`);
  }
  const blocks = cat => `<span class="blocks">${T.CAT_KEYS.map(c => `<i class="${Number(c) <= Number(cat) ? 'c' + c : 'off'}">${Number(c) <= Number(cat) ? T.CATS[c].sym : ''}</i>`).join('')}</span>`;
  // 本人のカードがどう見えているべきか
  function bandGuide(p) {
    const s = T.bandState(p), c = T.catOf(p), D = did(p.id), ed = can.triage() && !p.voided && !p.draft; if (!s.code || c === null) return '';
    const msg = s.conflict.length ? `<p class="warn">有効なカードが${s.conflict.length}枚あります（${esc(s.conflict.join('・'))}）。本人のカードを確かめてください。</p>${ed ? btn('pickBand', '正しいカードを選ぶ', 'pri big', D) : ''}`
      : s.pending ? `<p class="warn">${s.urgent ? `至急カード交換：黒の部分に×を付け、余白に「${T.CATS[c].sym}」と手書きしてください。` : `カード未装着：判定は${N(c)}ですが、カードは${N(s.mark)}のままです。`}</p>${ed ? btn('attach', '新しいカードを付ける', 'pri big', D) : ''}` : '';
    return `<div class="bguide"><small>カードの表示</small>${s.bands.map(b => `<div class="bg1 ${b.gone || b.hand ? 'oldb' : ''}"><b>${esc(b.code)}</b>${blocks(b.marks[b.marks.length - 1])}</div>`).join('')}${msg}</div>`;
  }
  function printCards(unit, start, n) {
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', tok = [...crypto.getRandomValues(new Uint8Array(4))].map(x => A[x % 31]).join('');
    const one = i => {
      const no = String(start + i).padStart(3, '0');
      return `<div class="card1"><span class="ho"></span><span class="tr1">訓練用</span><div class="mid"><span class="qq">${qrSvg(`TRIAGE:${tok}-${no}:${unit}`)}</span><div class="nn"><span class="${[...unit].length > 5 ? 'lg' : ''}">${esc(unit)}</span><b>${start + i}</b><em>${esc(unit)}-${no}</em></div></div><div class="st1">${T.CAT_KEYS.map(k => `<i class="c${k}">${T.CATS[k].sym}</i>`).join('')}</div></div>`;
    };
    let html = ''; for (let i = 0; i < n; i += 6) html += `<div class="page">${Array.from({ length: Math.min(6, n - i) }, (_, k) => one(i + k)).join('')}</div>`;
    $('#print').innerHTML = html; const m = ls.get('tri:printed', {}); m[unit] = start + n; ls.set('tri:printed', m); window.print();
  }
  // 前回印刷した続きの番号（この端末で印刷した分）
  const nextPrint = u => { const n = (ls.get('tri:printed', {}))[u] || 1; return n > 999 ? 1 : n; };
  function bandsSheet() {
    formSheet('QRカードを印刷', [{ k: 'kind', l: '隊の種別', t: 'opts', o: typeOpts }, { k: 'base', l: '隊の名前', ph: '例 横浜' }, { k: 'start', l: '始めの番号', t: 'step' }, { k: 'n', l: '枚数', t: 'step' }], Object.assign(splitUnit(me.unit), { start: nextPrint(me.unit), n: 12 }), v => {
      const n = T.capNum(v.n), a = T.capNum(v.start), u = makeUnit(v.base, v.kind).unit; if (!u) return '隊の名前を入力してください。'; if (n < 1 || n > 200) return '1〜200枚で指定してください。'; if (a < 1 || a + n - 1 > 999) return '番号は1〜999にしてください。';
      closeSheet(); printCards(u, a, n);
    }, null, true);
  }

  /* ---------- 1項目の入力シート ---------- */
  function editSheet(o) {
    openSheet({
      title: o.title,
      body() {
        if (o.options) return `<div class="opts">${o.options.map((x, i) => `<button class="opt ${String(x.v) === String(o.value) ? 'sel' : ''}" data-a="optPick" data-i="${i}">${esc(x.label)}</button>`).join('')}</div>${micBtn()}${o.value ? '<button class="link" data-a="optClear">選択を消す</button>' : ''}`;
        const dt = o.type === 'datetime';
        if (o.pad) return `<div class="agein"><input id="inp" type="text" inputmode="none" value="${esc(o.value)}" placeholder="${esc(o.ph)}" aria-label="${esc(o.title)}" autocomplete="off"><span>歳</span></div><div class="pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '消す', '0'].map(k => `<button data-a="key" data-v="${k}">${k}</button>`).join('')}<button class="go" data-a="saveInp">決定</button></div>${micBtn()}<p class="lab">正確に分からないとき</p><div class="chips">${o.quick.map(q => `<button class="chip" data-a="quick" data-v="${esc(q)}">${esc(q)}</button>`).join('')}</div>`;
        return `${o.quick ? `<div class="chips">${o.quick.map(q => `<button class="chip" data-a="quick" data-v="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}<input id="inp" type="${dt ? 'datetime-local' : 'text'}" ${o.mode ? `inputmode="${o.mode}"` : ''} value="${esc(o.value)}" placeholder="${esc(o.ph)}" aria-label="${esc(o.title)}" autocomplete="off" ${o.quick || (SR && !dt && !matchMedia('(hover:hover) and (pointer:fine)').matches) ? '' : 'autofocus'}>${dt ? '' : micBtn()}`;
      },
      key(k) { const i = $('#inp'), v = /^\d*$/.test(i.value) && !this.fresh ? i.value : ''; this.fresh = false; i.value = k === '消す' ? '' : (v + k).replace(/^0+(?=\d)/, '').slice(0, 3); },
      fresh: !!o.pad, // 最初の1打で前の値を置き換える
      foot: o.options || o.pad ? null : () => btn('saveInp', '保存', 'pri big'),
      pick(v) { closeSheet(); o.onSave(v); },
      optPick(i) { this.pick(o.options[i].v); },
      save() { this.pick($('#inp').value.trim()); },
      accept: o.options ? a => T.firstOf(a, x => T.matchOption(x, o.options)) : null,
      voice(t, alts = [t]) {
        if (o.options) { const m = this.accept(alts); if (m) { this.pick(m.v); toast(`音声：${m.label}`); } else vmsg(`「${t}」は選択肢に当てはまりません。`); return; }
        const i = $('#inp'), num = T.firstOf(alts, T.parseNumber), n = T.normNum(t);
        if (o.mode === 'tel') i.value = n.replace(/[^\d-]/g, '');
        else if (o.mode === 'numeric') { if (num !== null) i.value = /代/.test(n) ? num + '代' : num; }
        else i.value = t.replace(/[。、]$/, '');
        vmsg(`「${t}」 内容を確かめて保存してください。`);
      }
    });
  }

  /* ---------- 傷病者（タッグ）の編集 ---------- */
  function setField(id, path, v) {
    const val = v === '' || v === undefined ? null : v;
    if (drafts[id]) { S.setPath(drafts[id], path, val); saveDrafts(); render(); }
    else S.update({ [`patients/${id}/${path}`]: val, [`patients/${id}/updatedAt`]: Date.now() });
  }
  function nextNo(unit) {
    return Math.max(0, ...list(S.data.patients).concat(list(drafts)).filter(p => !p.band && p.unit === unit).map(p => Number(p.no) || 0)) + 1;
  }
  const who = () => ({ by: me.name || '', org: me.org || me.unit || '', qual: me.qual || 'その他', place: me.place || '現場' });
  function newDraft(band) {
    const id = band ? bandPid(band) : uid('p');
    drafts[id] = Object.assign({ id, draft: true, unit: band ? unitOf(band) : me.unit, createdAt: Date.now(), rounds: { [uid('r')]: who() } }, band ? Object.assign({ band }, toks[band] ? { tok: toks[band] } : {}) : { no: nextNo(me.unit) });
    saveDrafts(); ui.pid = id; ui.face = 'front'; ui.tab = 'tag'; render(); scrollTo(0, 0);
  }
  const F2 = a => a.map(v => ({ v, label: v }));
  const FIELD = {
    unit: () => ({ title: '部隊名' }), no: () => ({ title: 'No.', mode: 'numeric' }),
    name: () => ({ title: '氏名', quick: ['不詳'] }),
    age: () => ({ title: '年齢', mode: 'numeric', pad: true, quick: ['乳児', '幼児', '小学生', '10代', '20代', '30代', '40代', '50代', '60代', '70代', '80代', '90代', '不明'], ph: '例 8' }),
    sex: () => ({ title: '性別', options: [{ v: 'M', label: '男（M）', say: ['男', '男性'] }, { v: 'F', label: '女（F）', say: ['女', '女性'] }] }),
    addr: () => ({ title: '住所', quick: ['不詳'] }), tel: () => ({ title: '電話', mode: 'tel' }),
    at: () => ({ title: 'トリアージ実施月日・時刻', type: 'datetime' }),
    by: () => ({ title: 'トリアージ実施者氏名', quick: me.name ? [me.name] : null }),
    place: () => ({ title: 'トリアージ実施場所', quick: PLACES }),
    org: () => ({ title: 'トリアージ実施機関（実施隊名）', quick: [me.org || me.unit].filter(Boolean) }),
    qual: () => ({ title: '実施者の資格', options: F2(['医師', '救急救命士', 'その他']) }),
    carrier: () => ({ title: '搬送機関名', quick: list(S.data.vehicles).map(v => v.name).slice(0, 12) }),
    hospitalText: () => ({ title: '収容医療機関名', quick: list(S.data.hospitals).map(v => v.name).slice(0, 12) }),
    rescue: () => ({ title: '救助活動', options: [{ v: '有', label: '有', say: ['あり', 'ある'] }, { v: '無', label: '無', say: ['なし', 'ない'] }] }),
    rescuePlace: () => ({ title: '救出場所', ph: '例 先頭車両運転席' }),
    rescueTeam: () => ({ title: '救出隊名', quick: [me.org || me.unit].filter(Boolean) }),
    rescueKind: () => ({ title: '救出した隊の種別', options: F2(['消防隊', '救助隊', '救急隊']) })
  };
  const ROUND_KEYS = ['at', 'by', 'place', 'org', 'qual'];
  const localDT = t => { const d = new Date(Number(t) || Date.now()); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  function editField(id, k) {
    const p = patient(id); if (!p) return;
    if (k === 'cat') return triageMenu(id);
    if (k === 'note') return noteSheet(id);
    if (k === 'no' && p.band) return p.draft ? rebandDraft(id) : toast('番号はカードの番号です。軽症化のときは新しいカードを付けてください');
    const t = p.tr || {};
    if ((k === 'carrier' && t.vehicleId) || (k === 'hospitalText' && t.hospitalId)) return toast('搬送調整で決められています。変更は指揮隊・司令課が行います');
    const last = T.byEntry(p).pop(), isR = ROUND_KEYS.includes(k), cur = isR ? (last || {})[k] : p[k];
    editSheet(Object.assign({}, FIELD[k](), {
      value: k === 'at' ? localDT(cur) : cur,
      onSave(v) {
        if (k === 'at') { v = new Date(v).getTime(); if (!v) return; }
        if (k === 'age') { v = String(v).normalize('NFKC').replace(/[歳才]$/, ''); if (/^\d+$/.test(v) && Number(v) > 120) return toast('年齢を確認してください'); }
        if (k === 'no') { v = T.parseNumber(v); if (!v) return toast('No. は数字で入力してください'); }
        if (k === 'unit' && !v) return;
        if (k === 'place' && v) { me.place = v; saveMe(); }
        if (isR) { if (last) setField(id, `rounds/${last.id}/${k}`, v); } else setField(id, k, v);
        if (k === 'rescue' && v === '有' && !p.rescueTeam && drafts[id]) setField(id, 'rescueTeam', me.org || me.unit);
      }
    }));
  }
  function addNote(id, text) { setField(id, `notes/${uid('n')}`, { text, org: me.org || me.unit || '', by: me.name || '', at: Date.now() }); }
  const SYMPTOMS = ['歩行不能', '意識障害', '呼吸苦', '胸痛', '腹痛', '頭部外傷', '頸部痛', '背部痛', '活動性出血', '挟圧', '熱傷', 'しびれ・麻痺', '打撲・擦過傷', '過換気', 'ショック', '既往歴あり', '応急処置済'];
  function noteSheet(id) {
    openSheet({
      title: '症状等・特記事項',
      body: () => `<div class="chips">${SYMPTOMS.map(s => `<button class="chip" data-a="sym" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>
        <textarea id="inp" rows="4" aria-label="症状等" placeholder="例 呼吸浅30、脈拍120、血圧90/50、ショック"></textarea>${micBtn()}
        <p class="hint">書き足す形で記録します。隊名は自動で付きます。</p>`,
      foot: () => btn('saveInp', '追記する', 'pri big'),
      add(t) { const i = $('#inp'); i.value = i.value ? i.value + '、' + t : t; },
      save() { const v = $('#inp').value.trim(); if (v) addNote(id, v); closeSheet(); },
      voice(t) { this.add(t.replace(/[。、]$/, '')); vmsg('内容を確かめて追記してください。'); }
    });
  }
  function bulkSheet(id) {
    let got = null;
    openSheet({
      title: 'まとめて音声入力',
      body: () => `<p>例：「<b>44歳 男性 歩行不能 右足から出血</b>」</p>${micBtn('話す')}<textarea id="inp" rows="3" aria-label="読み取った文" placeholder="ここに文字で入力してもかまいません"></textarea><div id="got"></div>`,
      foot: () => btn('saveInp', 'タッグに記入', 'pri big'),
      onInput() { got = T.parseSpoken($('#inp').value); $('#got').innerHTML = `<dl class="kv"><dt>年齢</dt><dd>${esc(got.age || '―')}</dd><dt>性別</dt><dd>${sexT(got.sex) || '―'}</dd><dt>症状等</dt><dd>${esc(got.note || '―')}</dd></dl>`; },
      voice(t) { $('#inp').value = t; this.onInput(); vmsg('読み取った内容を確かめてください。'); },
      save() { const g = got || {}; ['age', 'sex'].forEach(k => { if (g[k]) setField(id, k, g[k]); }); if (g.note) addNote(id, g.note); closeSheet(); }
    });
  }

  /* ---------- 裏面：人体図・写真 ---------- */
  function regionSheet(id, k) {
    const R = B.REGIONS[k]; if (!R) return;
    const cur = ((patient(id) || {}).inj || {})[k] || {}, s = { k: [].concat(cur.k || []), note: cur.note || '' };
    openSheet({
      title: R.name,
      body: () => `<div class="checks two">${B.FINDINGS.map((x, i) => `<button class="chk ${s.k.includes(x) ? 'on' : ''}" aria-pressed="${s.k.includes(x)}" data-a="regChk" data-i="${i}">${x}</button>`).join('')}</div>
        <label class="fld">補足<input id="inp" value="${esc(s.note)}" placeholder="例 長さ5cm、圧迫止血中" autocomplete="off"></label>${micBtn('所見を話す')}`,
      foot: () => btn('regPhoto', 'この部位の写真を付ける', 'big') + btn('saveInp', '反映する', 'pri big'),
      chk(i) { const x = B.FINDINGS[i]; s.k.includes(x) ? s.k.splice(s.k.indexOf(x), 1) : s.k.push(x); drawSheet(); },
      onInput() { s.note = $('#inp').value; },
      voice(t) {
        let rest = t; const hit = B.FINDINGS.filter(f => f.split('・').some(w => { if (rest.includes(w)) { rest = rest.split(w).join(''); return true; } return false; }));
        hit.forEach(f => { if (!s.k.includes(f)) s.k.push(f); });
        if (!hit.length) s.note = (s.note ? s.note + '、' : '') + t.replace(/[。、]$/, '');
        drawSheet(); vmsg(`「${t}」 内容を確かめて反映してください。`);
      },
      put() { const ok = s.k.length || s.note.trim(); setField(id, `inj/${k}`, ok ? { k: s.k, note: s.note.trim() || null, by: me.name || '', org: me.org || '', at: Date.now() } : null); },
      save() { this.put(); closeSheet(); },
      photo() { this.put(); closeSheet(); photoSheet(id, k); }
    });
  }
  function photoSheet(id, region) {
    openSheet({
      title: region ? `${B.REGIONS[region].name}の写真` : '負傷状況の写真',
      body: () => `<div class="opts two"><label class="opt filelab">撮影する<input type="file" accept="image/*" capture="environment" data-file="1"></label><label class="opt filelab">写真を選ぶ<input type="file" accept="image/*" data-file="1"></label></div><p class="vmsg" id="vmsg" aria-live="polite"></p><p class="hint">写真は縮小し、位置情報を除いて保存します。圏外では端末に保存し、つながったときに送ります。</p>`,
      async file(f) {
        vmsg('保存しています…'); const ph = uid('f');
        try { await PH.add(ph, f); } catch (e) { return vmsg('この写真は読み込めませんでした。別の写真を選んでください。'); }
        setField(id, `photos/${ph}`, { at: Date.now(), by: me.name || '', org: me.org || me.unit || '', region: region || null });
        closeSheet(); toast('写真を付けました');
      }
    });
  }
  const photosOf = p => list(p.photos).filter(x => /^\w+$/.test(x.id)).sort((a, b) => Number(a.at) - Number(b.at));
  const photoCap = x => `${B.REGIONS[x.region] ? B.REGIONS[x.region].name + '　' : ''}${hm(x.at)} ${x.org || ''}`;
  function viewPhoto(id, ph) {
    const x = ((patient(id) || {}).photos || {})[ph]; if (!x) return;
    openSheet({ title: photoCap(x), wide: true, body: () => `<img class="full" data-ph="${esc(ph)}" alt="${esc(photoCap(x))}">`, foot: () => can.triage() ? btn('delPhoto', '写真を削除', '', `${did(id)} data-ph="${esc(ph)}"`) : '', ready: loadPhotos });
  }
  function loadPhotos() {
    document.querySelectorAll('img[data-ph]:not([src])').forEach(async im => { const d = await PH.get(im.dataset.ph); if (d) im.src = d; else im.closest('button,div').classList.add('nophoto'); });
  }
  function backHTML(p, ed) {
    const en = B.entries(p), ph = photosOf(p);
    return `<article class="tag back ${p.draft ? 'init' : 'site'}"><div class="paper"><div class="hole"></div><div class="thead"><b>${esc(tagNo(p))}</b><span class="org"><small>裏面</small></span></div>
      <div class="seg only-s">${[['f', '前面'], ['b', '背面']].map(([k, l]) => `<button class="${ui.side === k ? 'sel' : ''}" aria-pressed="${ui.side === k}" data-a="side" data-v="${k}">${l}${en.filter(([r]) => r[0] === k).length ? `（${en.filter(([r]) => r[0] === k).length}）` : ''}</button>`).join('')}</div>
      <div class="bodies s-${ui.side}">${['f', 'b'].map(s => `<figure class="fig-${s}"><figcaption>${s === 'f' ? '前面' : '背面'}</figcaption>${B.svg(s, p, ed).replace(/data-a="region"/g, `data-a="region" ${did(p.id)}`)}</figure>`).join('')}</div>
      ${ed ? '<p class="hint c">部位に触れると、所見を選べます。</p>' : ''}
      <h3>部位の所見</h3>${en.length ? `<ul class="inj">${en.map(([k, v]) => `<li>${ed ? `<button class="tl" data-a="region" ${did(p.id)} data-k="${k}">${esc(B.text(k, v))}</button>` : esc(B.text(k, v))}<small>${esc([v.org, hm(v.at)].filter(Boolean).join('　'))}</small></li>`).join('')}</ul>` : '<p class="mut">記録はありません。</p>'}
      <h3>写真</h3><div class="photos">${ph.map(x => `<button data-a="photo" ${did(p.id)} data-ph="${esc(x.id)}"><img data-ph="${esc(x.id)}" alt="${esc(photoCap(x))}"><small>${esc(photoCap(x))}</small></button>`).join('')}${ed ? `<button class="addph" data-a="addPhoto" ${did(p.id)}>＋ 写真を付ける</button>` : ph.length ? '' : '<p class="mut">写真はありません。</p>'}</div></div></article>`;
  }

  /* ---------- トリアージ実施 ---------- */
  // opt.now: 新しいカードまで続けて行う ／ 指定なし: 判定だけ記録（必要なら「カード未装着」になる）
  async function commitRound(id, r, opt = {}) {
    let p = patient(id), band = null; if (!p) return false;
    const prev = T.catOf(p), need = !p.draft && T.needsBand(p, r.cat), milder = !p.draft && prev !== null && Number(r.cat) > Number(prev);
    if (need && opt.now) { band = await newBandSheet(id, r.cat); if (!band) return false; p = patient(id); }
    else if (milder && !p.band && !await ask(`区分 ${N(prev)}→ ${N(r.cat)}\n軽症側への変更です。先のタッグに×を付け、新しいタッグに記入します。`, '新しいタッグにする')) return false;
    const now = Date.now(), all = T.byEntry(p), seq = seqNext(p), old = tagNo(p), body = S.clone(Object.assign(r, { at: now, seq }));
    if (p.draft) { const rid = all[0].id, d = drafts[id]; d.rounds[rid] = Object.assign(who(), d.rounds[rid], body); saveDrafts(); }
    else S.update(Object.assign({ [`patients/${id}/rounds/${uid('r')}`]: Object.assign(who(), body), [`patients/${id}/updatedAt`]: now }, band ? attachPatch(p, band, seq + 1) : {}));
    ui.torn = { id, from: milder || prev === null ? 3 : Number(prev) };
    if (p.draft) return true;
    if (band) toast(`番号を ${old} → ${band} に更新しました`);
    else if (need) toast(T.bandState(p).mark === '0' ? `黒に×を付け、余白に「${T.CATS[r.cat].sym}」と手書きしてください` : '記録しました。新しいカードはあとで付けてください');
    else if (prev === r.cat) toast('変化なしで記録しました');
    else if (p.band) toast(tearT(r.cat));
    return true;
  }
  // 登録済みの人の再トリアージ：結果に合わせて出すボタンを変える
  function recFoot(p, c, a) {
    if (c === null) return btn(a, '区分を選んでください', 'pri big', 'disabled');
    const prev = T.catOf(p), need = T.needsBand(p, c), kind = c === prev ? '変化なし' : prev === '0' ? '区分変更' : Number(c) > Number(prev) ? '軽症化' : '重症化';
    const head = `<p class="chg">${catChip(prev)} → ${catChip(c)}　<b>${kind}</b></p>`;
    if (!need) return head + btn(a, c === prev ? '変化なしで記録' : `区分 ${N(c)}で記録`, 'pri big', 'data-v=""');
    return head + btn(a, kind === '軽症化' ? '軽症化（新しいカードを付ける）' : kind === '区分変更' ? '区分変更（新しいカード）' : '記録して新しいカードを付ける', 'pri big', 'data-v="now"') + btn(a, '先に記録して、カードはあとで付ける', 'big', 'data-v=""');
  }
  // 前回の結果（参考表示。自動では入力しない）
  function prevBox(p) {
    if (p.draft) return ''; const l = lastR(p);
    return `<div class="prev"><small>前回　${hm(l.at)}（${T.elapsed(l.at, Date.now())}${/未満/.test(T.elapsed(l.at, Date.now())) ? '' : '経過'}）　${T.byEntry(p).filter(x => x.cat).length}回目</small><div>${catChip(l.cat)} ${esc([].concat(l.findings || []).join('、') || '所見の記録なし')}</div></div>`;
  }
  async function complete(id) {
    const d = drafts[id]; if (!d) return false;
    const c = T.catOf(d); if (c === null) { toast('トリアージ区分が決まっていません'); return false; }
    if (!d.band && list(S.data.patients).some(p => !p.band && p.unit === d.unit && Number(p.no) === Number(d.no) && !p.voided)) {
      const n = nextNo(d.unit); if (await ask(`No.${d.no} は同じ部隊の別の傷病者に使われています。No.${n} に変更しますか？`, `No.${n} にする`, 'このまま登録')) d.no = n;
    }
    const o = S.clone(d), hit = d.band && list(S.data.patients).find(p => T.bandState(p).bands.some(x => x.code === d.band)), pid = hit ? hit.id : id, base = reg(pid), patch = {}; delete o.draft; delete o.id;
    if (base && d.tok && tokOf(base, d.band) && d.tok !== tokOf(base, d.band)) { await ask(`${d.band} は、同じ番号の別のカードで登録済みです。\n別の番号のカードに付け替えてから完了してください。`, 'カードを替える') && rebandDraft(id); return false; }
    if (base) { // 同じカードを別の人が先に登録していた：相手の記入を消さずに合流する
      if (!await ask(`${tagNo(d)} は、記入中にほかの隊員が登録しました。\n同じ人であれば、あなたの判定を追記します。違う人のときは、やめてカードを確認してください。`, '追記する')) return false;
      const seq = Math.max(...T.byEntry(base).map(r => Number(r.seq) || 0)) + 1; Object.values(o.rounds).forEach(r => { r.seq = Math.max(Number(r.seq) || 0, seq); });
    }
    o.updatedAt = Date.now();
    Object.entries(o).forEach(([k, v]) => {
      if (v && typeof v === 'object') Object.entries(v).forEach(([k2, v2]) => { if (!(k === 'inj' && base && (base.inj || {})[k2])) patch[`patients/${pid}/${k}/${k2}`] = v2; });
      else if (!base || base[k] === undefined || k === 'updatedAt') patch[`patients/${pid}/${k}`] = v;
    });
    S.update(patch); delete drafts[id]; if (ui.pid === id) ui.pid = pid; saveDrafts(); render();
    toast(d.band ? `一覧へ反映しました。${tearT(c)}` : `${tagNo(o)} を傷病者一覧へ反映しました`);
    return true;
  }
  const catBtns = (act, cur, id, cls = '') => `<div class="catrow ${cls}">${T.CAT_KEYS.map(k => `<button class="catbtn c${k} ${cur === k ? 'sel' : ''}" aria-pressed="${cur === k}" data-a="${act}" ${id ? did(id) : ''} data-c="${k}">${T.CATS[k].sym}<small>${T.CATS[k].color}</small></button>`).join('')}</div>`;
  function triageMenu(id) {
    let c = null; const p0 = patient(id);
    openSheet({
      title: p0.draft ? 'トリアージ' : '再トリアージ',
      body: () => `${prevBox(p0)}<button class="bigopt" data-a="start" ${did(id)}><b>START法</b><span>質問に答えると区分が決まります</span></button>
        <button class="bigopt" data-a="pat" ${did(id)}><b>PAT法</b><span>生理学的・解剖学的評価</span></button>
        <h3>区分を直接選ぶ</h3>${catBtns('manual', p0.draft ? T.catOf(patient(id)) : c, id)}`,
      foot: () => p0.draft || c === null ? '' : recFoot(patient(id), c, 'rec'),
      async pick(k) { if (!p0.draft) { c = k; return drawSheet(); } if (await commitRound(id, { method: '直接', phase: 1, cat: k })) closeSheet(); },
      async rec(v) { if (await commitRound(id, { method: '直接', phase: 2, cat: c }, { now: v === 'now' })) closeSheet(); }
    });
  }
  const Q = {
    walk: { q: '歩けますか', o: [{ v: true, label: '歩ける', say: ['はい', 'あるける', '歩けます', 'あるけます', '歩行可能', '歩行できる', '歩行できます', 'できる'] }, { v: false, label: '歩けない', say: ['いいえ', 'いえ', 'あるけない', '歩けません', 'あるけません', '歩行不能', '歩行できない', '歩行できません', '歩行不可能', 'できない', '無理'] }] },
    breath: { q: '自発呼吸はありますか', o: [{ v: true, label: '呼吸あり', say: ['あり', 'ある', 'あります', 'はい', 'している', 'してる', 'しています'] }, { v: false, label: '呼吸なし', say: ['なし', 'ない', 'ありません', 'いいえ', 'いえ', 'していない', 'してない', 'していません', '止まっている', '無呼吸'] }] },
    airway: { q: '気道確保で自発呼吸が出ましたか', o: [{ v: true, label: '呼吸が出た', say: ['出た', 'でた', '出ました', 'あり', 'あります', 'はい', '再開'] }, { v: false, label: '呼吸なし', say: ['なし', '出ない', 'でない', '出ません', 'ありません', 'いいえ', 'いえ'] }] },
    circ: { q: '橈骨動脈は触れますか', hint: '循環不全の徴候：皮膚の蒼白・冷汗、微弱な脈、頻脈、毛細血管再充満時間2秒超。乳幼児では上腕動脈なども参考にします。', o: [{ v: 'ok', label: '触れる', say: ['はい', 'ふれる', '触れます', 'ふれます', 'さわれる', '触知可能', '脈あり', 'あり', 'あります'] }, { v: 'none', label: '触れない', say: ['いいえ', 'いえ', 'ふれない', '触れません', 'ふれません', '触知不可', '触知不可能', '触知不能', '脈なし', 'なし', 'ありません'] }, { v: 'poor', label: '触れるが循環不全の徴候あり', say: ['循環不全', '循環不全あり', '循環不全の徴候あり', '脈が弱い', '弱い', '冷や汗', '冷汗', '蒼白', '顔面蒼白'] }] },
    obey: { q: '簡単な指示に応じますか', hint: '例：「手を握ってください」', o: [{ v: true, label: '応じる', say: ['はい', 'おうじる', '応じます', 'おうじます', '従う', '従える', 'できる', '握れる', '反応あり'] }, { v: false, label: '応じない', say: ['いいえ', 'いえ', 'おうじない', '応じません', 'おうじません', '従わない', '従えない', 'できない', '握れない', '反応なし'] }] }
  };
  function startSheet(id) {
    const a = {}, trail = [], C = T.CRITERIA.start;
    const go = (k, v) => { stopVoice(); a[k] = v; trail.push(k); drawSheet(); $('#sheet').focus(); if (sh.vmode) { if (T.evalStart(a).next) startVoice(); else sh.vmode = false; } }; // 音声で始めたら次の質問も続けて聞く
    openSheet({
      title: patient(id).draft ? 'START法（1次トリアージ）' : 'START法（再トリアージ）', steps: true,
      body() {
        const r = T.evalStart(a), pv = trail.length && r.next !== 'rr' ? '' : prevBox(patient(id)), back = trail.length ? '<button class="link" data-a="stBack">← ひとつ戻る</button>' : '';
        if (!r.next) return `<div class="result c${r.cat}"><b>${T.CATS[r.cat].sym}</b><div>${T.CATS[r.cat].color}<small>${T.CATS[r.cat].name}</small></div></div><p class="reasons">${r.reasons.map(esc).join(' → ')}</p>${back}`;
        if (r.next === 'rr') return `${pv}<p class="q">呼吸数は何回／分ですか</p><div class="opts">${[['low', `${C.rrLow}回以下`], ['mid', `${C.rrLow + 1}〜${C.rrHigh - 1}回`], ['high', `${C.rrHigh}回以上`]].map(([v, l]) => `<button class="opt" data-a="stBand" data-v="${v}">${l}</button>`).join('')}</div>
          <div class="inline"><label for="inp">数で記録</label><input id="inp" type="text" inputmode="numeric" maxlength="3"><span>回/分</span>${btn('saveInp', '次へ')}</div>${micBtn()}${back}`;
        const x = Q[r.next];
        return `${pv}<p class="q">${x.q}</p><div class="opts">${x.o.map((o, i) => `<button class="opt" data-a="optPick" data-i="${i}">${o.label}</button>`).join('')}</div>${x.hint ? `<p class="hint">${x.hint}</p>` : ''}${micBtn()}${back}`;
      },
      foot() {
        if (T.evalStart(a).next) return '';
        const m = missPrio(patient(id)).length;
        return patient(id).draft ? (m ? btn('stPrio', `優先項目を入力する（あと${m}つ）`, 'yel big') + btn('stDone', '区分だけ先に反映する（1次トリアージ完了）', 'sub big') : btn('stDone', '1次トリアージ完了（一覧へ反映）', 'pri big') + btn('stTag', '先に他の項目を記入する', 'sub big')) : recFoot(patient(id), T.evalStart(a).cat, 'rec');
      },
      optPick(i) { const k = T.evalStart(a).next; go(k, Q[k].o[i].v); },
      band(v) { delete a.rr; go('rrBand', v); },
      save() { const n = T.parseNumber($('#inp').value); if (n === null || n > 150) return vmsg('呼吸数を数字で入力してください。'); go('rr', n); },
      back1() { stopVoice(); this.vmode = false; delete a[trail.pop()]; drawSheet(); },
      accept(alts) { const k = T.evalStart(a).next; return !k ? null : k === 'rr' ? (n => n !== null && n <= 150 ? { n } : null)(T.firstOf(alts, T.parseNumber)) : T.firstOf(alts, x => T.matchOption(x, Q[k].o)); },
      voice(t, alts = [t]) {
        const k = T.evalStart(a).next; if (!k) return;
        const m = this.accept(alts);
        if (k === 'rr') { const n = m && m.n; if (n !== null) { $('#inp').value = n; vmsg(`${n}回/分　よければ「次へ」を押してください。`); } else vmsg(`「${t}」から数を読み取れません。`); return; }
        if (m) { toast(`音声：${m.label}`); go(k, m.v); } else voiceFail(`「${t}」は選択肢に当てはまりません。「はい」「いいえ」でも答えられます。`);
      },
      rec(v) { return this.finish(false, v === 'now'); },
      async finish(done, now) {
        const r = T.evalStart(a);
        if (!await commitRound(id, { method: 'START', phase: 1, cat: r.cat, findings: r.reasons }, { now })) return;
        if (done) await complete(id);
        ui.face = 'front'; closeSheet();
      }
    });
  }
  function patSheet(id) {
    const s = { v: {}, anat: [], mech: [], vuln: [] }, pvit = (T.byEntry(patient(id)).filter(r => r.vitals).pop() || {}).vitals || {}; let pick = null;
    const pv = k => T.num(pvit[k]) === null ? '' : ` <small class="mut">前回 ${esc(pvit[k])}</small>`;
    const N = [['rr', '呼吸', '回/分'], ['hr', '脈拍', '回/分'], ['sbp', '血圧（上）', 'mmHg'], ['dbp', '血圧（下）', 'mmHg'], ['spo2', 'SpO2', '%'], ['temp', '体温', '℃']];
    const src = { anat: T.PAT_ANATOMY, mech: T.PAT_MECHANISM, vuln: T.PAT_VULNERABLE };
    const chkB = (on, l, attr) => `<button class="chk ${on ? 'on' : ''}" aria-pressed="${on}" ${attr}>${esc(l)}</button>`;
    const checks = k => `<div class="checks">${src[k].map((x, i) => chkB(s[k].includes(x), x, `data-a="patChk" data-k="${k}" data-i="${i}"`)).join('')}</div>`;
    const tog = (k, v, l) => chkB(s[k] === v, l, `data-a="patTog" data-k="${k}" data-v="${v}"`);
    const N2 = c => `${T.CATS[c].sym}（${T.CATS[c].color}）`;
    openSheet({
      title: patient(id).draft ? 'PAT法' : 'PAT法（再トリアージ）',
      body: () => `${prevBox(patient(id))}${micBtn('バイタルをまとめて話す')}<p class="hint">例：「呼吸30 脈拍120 血圧90の50 SpO2 95」</p>
        <h3>第1段階　生理学的評価</h3>
        <div class="checks">${tog('walk', true, '歩ける')}${tog('walk', false, '歩けない')}${tog('apnea', true, '気道確保しても呼吸なし')}${tog('shock', true, 'ショック症状')}</div>
        <p class="lab">意識（JCS）${pv('jcs')}</p><div class="chips">${T.JCS.map(j => `<button class="chip ${String(s.v.jcs) === j ? 'sel' : ''}" aria-pressed="${String(s.v.jcs) === j}" data-a="patJcs" data-v="${j}">${j}</button>`).join('')}</div>
        <div class="vit">${N.map(([k, l, u]) => `<label>${l}${pv(k)}<span><input type="text" inputmode="decimal" maxlength="5" data-pv="${k}" value="${esc(s.v[k])}"> ${u}</span></label>`).join('')}</div>
        <h3>第2段階　解剖学的評価</h3>${checks('anat')}<h3>第3段階　受傷機転</h3>${checks('mech')}<h3>第4段階　災害時に配慮が必要な人</h3>${checks('vuln')}`,
      foot() {
        const r = T.evalPat(s), c = pick || r.cat, miss = r.missing.map(esc).join('、');
        const why = r.cat === null ? `未入力：${miss}` : `提案 <b>${N2(r.cat)}</b>　${r.reasons.map(esc).join('、')}${r.stage === 4 ? '（必要に応じて判断）' : ''}${miss ? `<br><span class="mut">未測定：${miss}</span>` : ''}`;
        return `<p class="why">${why}</p>${catBtns('patPick', c, null, 's')}${patient(id).draft ? btn('rec', c === null ? '区分を選んでください' : `区分 ${N2(c)}で記録`, 'pri big', c === null ? 'disabled' : '') : recFoot(patient(id), c, 'rec')}`;
      },
      refoot() { $('#sheet .sfoot').innerHTML = this.foot(); },
      chk(k, i) { const x = src[k][i], a = s[k]; a.includes(x) ? a.splice(a.indexOf(x), 1) : a.push(x); drawSheet(); },
      tog(k, v) { s[k] = s[k] === v ? undefined : v; drawSheet(); },
      jcs(v) { s.v.jcs = String(s.v.jcs) === v ? undefined : v; drawSheet(); },
      pick(c) { pick = pick === c ? null : c; this.refoot(); },
      onInput(e) { const k = e.target.dataset.pv; if (k) { const n = T.parseNumber(e.target.value); s.v[k] = n === null ? undefined : n; this.refoot(); } },
      voice(t, alts = [t]) { const g = alts.map(T.parseVitals).sort((x, y) => Object.keys(y).length - Object.keys(x).length)[0]; if (!Object.keys(g).length) return vmsg(`「${t}」からバイタルを読み取れません。`); Object.assign(s.v, g); drawSheet(); vmsg(`読み取り：${T.vitalsText(g).join('、')}　値を確かめてください。`); },
      async rec(v) {
        const r = T.evalPat(s), c = pick || r.cat; if (c === null) return;
        const f = T.patFindings(s);
        if (r.cat !== null && r.cat !== c) f.push(`実施者判断で提案${T.CATS[r.cat].sym}を${T.CATS[c].sym}に変更`);
        if (await commitRound(id, { method: 'PAT', phase: 2, cat: c, findings: f, vitals: s.v }, { now: v === 'now' })) { ui.face = 'front'; closeSheet(); }
      }
    });
  }

  /* ---------- タッグ表面 ---------- */
  function tagHTML(p, ti, editable) {
    const tags = T.splitTags(p), rs = tags[ti] || [], isLast = ti === tags.length - 1, L = rs[rs.length - 1] || {}, ed = editable && isLast;
    const cat = (rs.filter(r => r.cat).pop() || {}).cat || null, empty = '<i class="nil">未記入</i>';
    const cell = (k, label, val, cls = '', blank) => {
      const inner = `<span class="lb">${label}</span><span class="vl">${val || (ed && !blank ? empty : '')}</span>`;
      return ed ? `<button class="cell ${cls}" data-a="edit" ${did(p.id)} data-k="${k}">${inner}</button>` : `<div class="cell ${cls}">${inner}</div>`;
    };
    const circ = (on, t) => `<span class="${on ? 'circ' : 'nc'}">${t}</span>`;
    const uniq = (k, n) => [...new Set(rs.map(r => r[k]).filter(Boolean))].slice(-n).map(esc).join('<br>');
      const stamps = rs.filter(r => Number(r.at)).slice(-3).map(r => { const d = new Date(Number(r.at)), H = d.getHours(); return `<span class="tm">${d.getMonth() + 1}月${d.getDate()}日 ${circ(H < 12, 'AM')}${circ(H >= 12, 'PM')} <b>${H > 12 ? H - 12 : H}</b>時<b>${d.getMinutes()}</b>分</span>`; }).join('');
    const passed = rs.map(r => r.cat);
    const cats = T.CAT_KEYS.map(c => `<span class="${c === cat ? 'circ' : passed.includes(c) ? 'circ gone' : 'nc'}">${T.CATS[c].sym}</span>`).join('');
    const seqOf = i => Number(((tags[i] || [])[0] || {}).seq) || 0;
    const lo = ti === 0 ? 0 : seqOf(ti), hi = isLast ? Infinity : seqOf(ti + 1);
    const notes = rs.filter(r => r.findings).map(r => ({ at: Number(r.seq) || 0, t: `${r.method && r.method !== '直接' ? r.method + '：' : ''}${[].concat(r.findings).join('、')}`, org: r.org }))
      .concat(list(p.notes).filter(n => (Number(n.at) || 0) >= lo && (Number(n.at) || 0) < hi).map(n => ({ at: Number(n.at), t: n.text, org: n.org })))
      .concat(isLast ? B.entries(p).map(([k, v]) => ({ at: Number(v.at) || 0, t: B.text(k, v), org: v.org })) : []).sort((a, b) => a.at - b.at)
      .map(n => `<span class="ln">${esc(n.t)}${n.org ? `（${esc(n.org)}）` : ''}</span>`).join('');
    const strip = (c, t) => `<div class="strip c${c} ${t ? 'torn' : ''}" ${t ? 'aria-hidden="true"' : ''}>${T.CATS[c].sym}</div>`;
    const left = T.CAT_KEYS.filter(c => cat === null || Number(c) <= Number(cat));
    const torn = isLast && cat !== null && ui.torn && ui.torn.id === p.id ? T.CAT_KEYS.filter(c => Number(c) > Number(cat) && Number(c) <= ui.torn.from) : [];
    const bs = T.bandState(p), bd = bs.code && (isLast ? bs.code : bs.at[(rs.filter(r => r.cat).pop() || {}).id] || bs.code), no = bd ? `<b class="no">${esc(numOf(bd))}</b><small class="bid">${esc(bd)}</small>` : `<b class="no">仮${esc(p.no)}</b>`;
    return `<article class="tag ${p.draft ? 'init' : 'site'} ${isLast ? '' : 'crossed'}"><div class="paper"><div class="hole"></div>
      <div class="thead"><span>（部隊名：${ed && p.draft && !p.band ? `<button class="inl" data-a="edit" ${did(p.id)} data-k="unit">${esc(p.unit) || empty}</button>` : `<b>${esc(bd ? unitOf(bd) : p.unit)}</b>`}）</span><span class="org"><small>（${p.draft ? '初期情報用' : '災害現場用'}）</small><b>${esc(CFG.orgName)}</b></span></div>
      <div class="box">
        <div class="r r1">${cell('no', p.band ? 'カードNo.' : 'No.', no)}${cell('name', '氏名(Name)', esc(p.name), '', true)}${cell('age', '年齢(Age)', p.age ? `<b class="ag">${esc(p.age)}</b>` : '', 'y')}${cell('sex', '性別(Sex)', `${circ(p.sex === 'M', '男(M)')}${circ(p.sex === 'F', '女(F)')}`, 'y stack')}</div>
        <div class="r r2">${cell('addr', '住所(Address)', esc(p.addr), '', true)}${cell('tel', '電話(Phone)', esc(p.tel), '', true)}</div>
        <div class="r r3">${cell('at', 'トリアージ実施月日・時刻', stamps || (ed ? '<i class="nil">判定時に自動記入</i>' : ''), 'y')}${cell('by', 'トリアージ実施者氏名', uniq('by', 3), 'y')}</div>
        <div class="r r2b">${cell('carrier', '搬送機関名', esc(vName(p)), '', true)}${cell('hospitalText', '収容医療機関名', esc(hName(p)), '', true)}</div>
      </div><div class="box">
        <div class="r r5">${cell('place', 'トリアージ実施場所', uniq('place', 2), 'y')}${cell('cat', 'トリアージ区分', `<span class="cats">${cats}</span>`, 'y')}</div>
        <div class="r r6">${cell('org', 'トリアージ実施機関(実施隊名)', uniq('org', 3), 'y')}${cell('qual', '', ['医師', '救急救命士', 'その他'].map(q => circ(L.qual === q, q)).join(''), 'y stack sm')}</div>
        <div class="r r7">${cell('rescue', '救助活動', `<span>${circ(p.rescue === '有', '有')}・${circ(p.rescue === '無', '無')}</span>`, 'y')}${cell('rescuePlace', '救出場所', esc(p.rescuePlace), 'y', p.rescue !== '有')}${cell('rescueTeam', '救出隊名', esc(p.rescueTeam), 'y nb', p.rescue !== '有')}${cell('rescueKind', '', ['消防隊', '救助隊', '救急隊'].map(q => circ(p.rescueKind === q, q)).join(''), 'y stack sm')}</div>
        <div class="r r8">${cell('note', '症状等・特記事項', notes)}</div>
      </div></div><div class="strips">${left.map(c => strip(c)).join('')}${torn.map(c => strip(c, 1)).join('')}</div></article>`;
  }
  // 黄色い欄（優先記入項目）のうち、まだ書いていないもの。区分と時刻は判定すると入る。救出の3項目は救助活動「有」のときだけ
  function missPrio(p) {
    const L = T.byEntry(p).pop() || {}, a = [['age', '年齢', p.age], ['sex', '性別', p.sex], ['by', '実施者氏名', L.by], ['place', '実施場所', L.place], ['org', '実施機関', L.org], ['qual', '資格', L.qual], ['rescue', '救助活動', p.rescue]];
    if (p.rescue === '有') a.push(['rescuePlace', '救出場所', p.rescuePlace], ['rescueTeam', '救出隊名', p.rescueTeam], ['rescueKind', '救出隊の種別', p.rescueKind]);
    return a.filter(x => !x[2]);
  }
  const missBar = (p, m) => m.length ? `<p class="miss"><b>黄色の未記入 ${m.length}</b>${m.map(([k, l]) => `<button class="chip" data-a="edit" ${did(p.id)} data-k="${k}">${l}</button>`).join('')}</p>` : '';
  /* 優先項目を1画面でまとめて入れる。開いたときに空だった項目を、入れた後も見えるように残す */
  function prioSheet(id) {
    const keys = new Set(missPrio(patient(id)).map(x => x[0])), tx = {}, RK = ['rescuePlace', 'rescueTeam', 'rescueKind'], RD = ['by', 'place', 'org', 'qual'];
    const val = k => { const p = patient(id) || {}; return k in tx ? tx[k] : RD.includes(k) ? (T.byEntry(p).pop() || {})[k] : p[k]; };
    const put = (k, v) => { const p = patient(id); if (!p) return; if (RD.includes(k)) setField(id, `rounds/${T.byEntry(p).pop().id}/${k}`, v); else setField(id, k, v); };
    const left = () => missPrio(Object.assign({}, patient(id))).filter(x => !has(tx[x[0]])).length, flush = () => Object.keys(tx).forEach(k => { const v = has(tx[k]); delete tx[k]; if (patient(id) && v !== (val(k) || '')) put(k, k === 'age' ? String(v).normalize('NFKC').replace(/[歳才]$/, '') : v); });
    const opts = (k, a) => `<div class="chips">${a.map(([v, l]) => `<button class="chip ${val(k) === v ? 'sel' : ''}" aria-pressed="${val(k) === v}" data-a="fOpt" data-k="${k}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`, same = x => x.map(v => [v, v]);
    const txt = (k, l, ph = '', m = '') => `<input data-f="${k}" value="${esc(val(k))}" placeholder="${esc(ph)}" aria-label="${l}" autocomplete="off" ${m}>`;
    const AGE = ['乳児', '幼児', '小学生', '10代', '20代', '30代', '40代', '50代', '60代', '70代', '80代', '90代', '不明'];
    const F = { sex: ['性別', () => opts('sex', [['M', '男'], ['F', '女']])], age: ['年齢', () => `<div class="inline">${txt('age', '年齢', '数字', 'inputmode="numeric" maxlength="4"')}<span>歳　または</span></div>${opts('age', same(AGE))}`], rescue: ['救助活動', () => opts('rescue', [['有', '有'], ['無', '無']])], rescuePlace: ['救出場所', () => txt('rescuePlace', '救出場所', '例 先頭車両運転席')], rescueTeam: ['救出隊名', () => txt('rescueTeam', '救出隊名')], rescueKind: ['救出した隊の種別', () => opts('rescueKind', same(['消防隊', '救助隊', '救急隊']))], place: ['実施場所', () => opts('place', same(PLACES))], by: ['実施者氏名', () => txt('by', '実施者氏名')], org: ['実施機関', () => txt('org', '実施機関')], qual: ['資格', () => opts('qual', same(['医師', '救急救命士', 'その他']))] };
    openSheet({
      title: '優先項目の入力',
      body: () => { if (val('rescue') === '有') RK.forEach(k => { if (!has(val(k))) keys.add(k); }); const c = T.catOf(patient(id));
        return `<p class="who">${c === null ? '' : catChip(c)} <b>${esc(tagNo(patient(id)))}</b></p>${Object.keys(F).filter(k => keys.has(k) && (!RK.includes(k) || val('rescue') === '有')).map(k => `<section class="pf ${has(val(k)) ? 'done' : ''}" data-pf="${k}"><h3>${F[k][0]}</h3>${F[k][1]()}</section>`).join('')}${micBtn('年齢・性別・症状を話す')}<p class="hint">例：「44歳 男性 右足から出血」</p>`; },
      foot() { const n = left(), p = patient(id); if (!p) return ''; if (!p.draft || T.catOf(p) === null) return btn('saveInp', n ? `保存して閉じる（あと${n}つ）` : '保存して閉じる', n ? 'sub big' : 'pri big'); return n ? btn('saveInp', `あと${n}つ未入力のまま完了する`, 'sub big') : btn('saveInp', 'トリアージ完了（一覧へ反映）', 'pri big'); },
      refoot() { $('#sheet .sfoot').innerHTML = this.foot(); },
      fopt(k, v) { delete tx[k]; const on = val(k) === v; put(k, on ? '' : v); if (k === 'rescue' && v === '有' && !on && !has(val('rescueTeam')) && splitUnit(me.unit).kind !== 'A') put('rescueTeam', me.org || me.unit); if (k === 'place' && !on) { me.place = v; saveMe(); } drawSheet(); },
      onInput(e) { const k = e.target.dataset.f; if (!k) return; tx[k] = e.target.value; const s = e.target.closest('.pf'); if (s) s.classList.toggle('done', !!has(tx[k])); this.refoot(); },
      voice(t) { const g = T.parseSpoken(t), r = /救助(活動)?(は|が)?\s*(あり|有|ある)/.test(t) ? '有' : /救助(活動)?(は|が)?\s*(なし|無|ない)/.test(t) ? '無' : ''; flush(); if (g.age) put('age', g.age); if (g.sex) put('sex', g.sex); if (r) put('rescue', r); const n = has(String(g.note || '').replace(/救助(活動)?(は|が)?\s*(あり|有|ある|なし|無|ない)/, '')); if (n) addNote(id, n); drawSheet(); vmsg(`「${t}」${n ? ` 症状等に「${n}」を追記しました` : ''}`); },
      onClose() { flush(); },
      async save() { const age = has(tx.age); if (age && /^\d+$/.test(age.normalize('NFKC')) && Number(age.normalize('NFKC')) > 120) return toast('年齢を確認してください'); flush(); const p = patient(id); if (p && p.draft && T.catOf(p) !== null) { if (await complete(id)) closeSheet(); } else closeSheet(); }
    });
  }
  function viewPatient() {
    const p = patient(ui.pid); if (!p) { ui.pid = null; return viewMain(); }
    const tags = T.splitTags(p), ed = can.triage() && !p.voided, c = T.catOf(p), D = did(p.id), t = p.tr || {}, nb = B.entries(p).length + photosOf(p).length;
    const miss = missPrio(p);
    const acts = !ed ? '' : `<div class="acts">${p.draft ? btn('start', 'START法で判定', c === null ? 'pri' : '', D) + btn('pat', 'PAT法', '', D) : btn('pat', 'PAT法で再判定', 'pri', D) + btn('start', 'START法', '', D)}${btn('bulk', 'まとめて音声', '', D)}${btn('req', '医師を要請する', 'dngb', D)}</div>`;
    const dock = p.draft ? `<div class="dock">${missBar(p, miss)}${c !== null && miss.length ? btn('prio', `優先項目を入力する（あと${miss.length}つ）`, 'yel big', D) + btn('complete', '未入力のまま トリアージ完了（一覧へ反映）', 'sub big', D) : `<button class="btn pri big" data-a="complete" ${D} ${c === null ? 'disabled' : ''}>${c === null ? '区分を判定すると完了できます' : 'トリアージ完了（一覧へ反映）'}</button>`}</div>`
      : ed ? `<div class="dock">${missBar(p, miss)}${miss.length ? btn('prio', `優先項目を入力する（あと${miss.length}つ）`, 'yel big', D) : ''}${btn('scan', '次の傷病者のQRを読む', miss.length ? 'sub big' : 'pri big')}</div>` : '';
    const hist = T.byEntry(p).filter(r => r.cat).reverse();
    return `<div class="detail"><button class="link" data-a="back">← 戻る</button>${p.voided ? '<p class="warn">誤登録として取り消されたタッグです。集計には入りません。</p>' : ''}${review(p) ? `<p class="warn">${esc(review(p))}</p>` : ''}${acts}${me.role === 'hosp' ? '' : reqList().filter(x => x.pid === p.id && x.st !== 'cancel').map(reqCard).join('')}
      <div class="cols"><div>${p.draft ? '' : `<p class="since">${hm(lastR(p).at)} 判定（${ago(p) || '―'}）　${trendT(p, 6)}　${hist.length}回${goalNote(p)} <button class="chip pdf" data-a="pdf" ${D}>PDFで出力</button></p>`}${bandGuide(p)}<div class="seg">${[['front', '表面（タッグ）'], ['back', `裏面（人体図・写真）${nb ? ' ' + nb : ''}`]].map(([k, l]) => `<button class="${ui.face === k ? 'sel' : ''}" aria-pressed="${ui.face === k}" data-a="face" data-v="${k}">${l}</button>`).join('')}</div>
      ${ui.face === 'back' ? backHTML(p, ed) : tagHTML(p, tags.length - 1, ed) + (tags.length > 1 ? `<details class="old"><summary>先に装着したタッグ（${tags.length - 1}枚）</summary>${tags.slice(0, -1).map((_, i) => tagHTML(p, i, false)).reverse().join('')}</details>` : '')}</div>
      ${p.draft ? '' : `<aside><section class="card"><h3>搬送</h3><dl class="kv"><dt>順位</dt><dd>${esc(t.order || '未定')}</dd><dt>搬送先</dt><dd>${esc(hName(p) || '未定')}</dd><dt>搬送部隊</dt><dd>${esc(vName(p) || '未定')}</dd><dt>状況</dt><dd>${ST[t.status] || ST.wait}</dd>${[['toldAt', '伝達'], ['departAt', '搬送開始'], ['arriveAt', '病院到着']].filter(([k]) => t[k]).map(([k, l]) => `<dt>${l}</dt><dd>${hm(t[k])}</dd>`).join('')}</dl>${can.transport() && !p.voided ? btn('assign', '搬送を決める', 'pri', D) : ''}</section>
      <section class="card"><h3>判定の経過（${hist.length}回）</h3><p class="tl2"><b>${trendT(p, 9)}</b>　最終判定から${ago(p) || '―'}</p><ol class="hist">${hist.map(r => `<li>${catChip(r.cat)}<div><b>${hm(r.at)}　${esc(r.method)}${r.method === '直接' ? '選択' : '法'}</b><br>${esc([].concat(r.findings || []).join('、'))}<br><span class="mut">${esc([r.org, r.by, r.qual, r.place].filter(Boolean).join('・'))}</span></div></li>`).join('')}</ol>${list(p.attach).length ? `<h3>カードの付け替え</h3><ul class="inj">${list(p.attach).sort((x, y) => y.seq - x.seq).map(x => `<li>${esc(x.from)} → ${esc(x.to)}<small>${esc([x.org, hm(x.at)].filter(Boolean).join('　'))}</small></li>`).join('')}</ul>` : ''}</section>
      ${me.role === 'hosp' ? '' : `<button class="link dng" data-a="void" ${D}>${p.voided ? '取り消しを戻す' : '誤登録として取り消す'}</button>`}</aside>`}
      </div>${p.draft ? `<button class="link dng" data-a="dropDraft" ${D}>この下書きを捨てる</button>` : ''}${dock}</div>`;
  }

  /* ---------- 各画面 ---------- */
  function lastNote(p) {
    return T.byEntry(p).filter(r => r.findings).map(r => ({ at: r.seq, t: [].concat(r.findings).join('、') })).concat(list(p.notes).map(n => ({ at: n.at, t: n.text })), B.entries(p).map(([k, v]) => ({ at: v.at, t: B.text(k, v) })))
      .sort((x, y) => y.at - x.at).map(x => x.t).join('／');
  }
  const brief = p => { const n = lastNote(p); return n.length > 26 ? n.slice(0, 26) + '…' : n; };
  const pcard = (p, extra = '', mark = '') => `<button class="pcard" data-a="open" ${did(p.id)}>${catChip(T.catOf(p))}<span><b>${esc(tagNo(p))}</b>${mark}　${whoT(p)}${extra || `<small>${esc(brief(p))}</small>`}</span><i class="dt">詳細</i></button>`;
  function viewTag() {
    const ds = list(drafts), mine = T.living(S.data).filter(p => p.unit === me.unit || T.byEntry(p).some(r => r.org && r.org === me.org)).sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
    const ms = mine.filter(p => missPrio(p).length), mk = p => { const n = missPrio(p).length; return n ? ` <em class="flag ymark">優先項目 あと${n}つ</em>` : ''; };
    return `${crewCard()}${myOrders()}${myReqs()}<button class="btn pri huge" data-a="scan">QRカードを読み取る</button>${btn('new', 'カードなしでタッグを作る', 'big')}${btn('req', '医師を要請する', 'big dngb')}
      ${ds.length ? `<h2>記入中（まだ一覧に出ていません）</h2>${ds.map(p => pcard(p)).join('')}` : ''}
      <h2>${esc(me.unit)} が扱ったタッグ</h2>${ms.length ? `<p class="ymsg">優先項目が残っている人が <b>${ms.length}名</b> います。</p>` : ''}${mine.length ? mine.map(p => pcard(p, '', mk(p))).join('') : '<p class="mut">まだありません。傷病者に付けたカードのQRを読み取って始めてください。</p>'}`;
  }
  const prio = c => c === '0' ? 9 : Number(c);
  const firstAt = p => (T.byEntry(p)[0] || {}).at || 0;
  const byPrio = (a, b) => prio(a.cat) - prio(b.cat) || firstAt(a) - firstAt(b);
  const ordOf = p => Number((p.tr || {}).order) || 1e9;
  const sorted = ps => ps.sort((a, b) => ordOf(a) - ordOf(b) || byPrio(a, b));
  const decided = p => !!(hosp((p.tr || {}).hospitalId) && veh((p.tr || {}).vehicleId));
  const isWait = p => !p.tr || !p.tr.status || p.tr.status === 'wait';
  const isTable = () => ui.table === null ? innerWidth >= 860 : ui.table;
  function tiles() {
    const ps = T.living(S.data), n = f => ps.filter(f).length;
    return `<div class="tiles"><button class="tile all ${ui.cat === '' ? 'sel' : ''}" data-a="fcat" data-c=""><small>傷病者</small><b>${ps.length}</b><small>未搬送 ${n(isWait)}</small></button>${['1', '2', '3', '0'].map(c => `<button class="tile c${c} ${ui.cat === c ? 'sel' : ''}" aria-pressed="${ui.cat === c}" data-a="fcat" data-c="${c}"><small>${T.CATS[c].sym} ${T.CATS[c].color}</small><b>${n(p => p.cat === c)}</b><small>未搬送 ${n(p => p.cat === c && isWait(p))}</small></button>`).join('')}</div>`;
  }
  function shown() {
    const q = ui.q.trim().toLowerCase();
    return T.living(S.data).filter(p => (!ui.cat || p.cat === ui.cat) && (!ui.wait || isWait(p)) && (!ui.pend || bandNote(p)) && (!ui.late || isOver(p)) && (!q || [tagNo(p), ...T.bandState(p).bands.map(b => b.code), p.unit, p.name, p.addr, lastNote(p), p.rescuePlace, hName(p)].join(' ').toLowerCase().includes(q))).sort(byPrio);
  }
  function plist() {
    const all = T.living(S.data), dup = {}; all.forEach(p => { const k = tagNo(p); dup[k] = (dup[k] || 0) + 1; });
    const ps = shown();
    if (!ps.length) return `<p class="empty">${all.length ? '条件に合う傷病者はいません。' : 'まだ傷病者は登録されていません。1次トリアージが完了すると、ここに表示されます。'}</p>`;
    const mark = p => (oldBands(p).length ? ` <small class="was-no">旧 ${esc(oldBands(p).join('、'))}</small>` : '') + (dup[tagNo(p)] > 1 ? ` <em class="dup">番号重複</em>` : '') + flags(p);
    const go = p => { const t = p.tr || {}; return `${ST[t.status] || ST.wait}${hName(p) ? '　→ ' + hName(p) : ''}`; };
    if (!isTable()) return ps.map(p => pcard(p, `<small class="tr">${ago(p) ? '判定から' + ago(p) + '　' : ''}${esc(go(p))}</small>`, mark(p))).join('');
    if (!ui.full) return `<div class="twrap" data-keep="ps"><table class="grid"><thead><tr>${['区分', '番号', '年齢・性別', '症状', '経過', '搬送', ''].map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${ps.map(p => `<tr data-a="open" ${did(p.id)}><td>${catChip(p.cat)}</td><td><b>${esc(tagNo(p))}</b>${mark(p)}</td><td>${esc([ageT(p.age), sexT(p.sex)].filter(Boolean).join('・'))}</td><td>${esc(brief(p))}</td><td>${ago(p)}</td><td>${esc(go(p))}</td><td><button class="chip dt">詳細</button></td></tr>`).join('')}</tbody></table></div>`;
    const COL = ['区分', '番号', '氏名', '年齢', '性別', '症状等・特記事項', '初回', '前回', '推移', '回数', '経過', '搬送順位', '搬送先', '搬送部隊', '状況', '実施者', '実施機関', '実施場所', '救助', '救出場所', '救出隊名', '住所', '電話', '写真'];
    const rr = r => r ? `${T.CATS[r.cat].sym} <span class="mut">${hm(r.at)}</span>` : '―';
    return `<div class="twrap" data-keep="pt"><table class="grid"><thead><tr>${COL.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${ps.map(p => {
      const rs = T.byEntry(p).filter(r => r.cat), L = rs[rs.length - 1], t = p.tr || {};
      return `<tr data-a="open" ${did(p.id)}><td>${catChip(p.cat)}</td><td><button class="tl">${esc(tagNo(p))}</button>${mark(p)}</td>${[p.name, p.age, sexT(p.sex)].map(v => `<td>${esc(v)}</td>`).join('')}<td class="wd">${esc(lastNote(p))}</td><td>${rr(rs[0])}</td><td>${rr(rs[rs.length - 2])}</td><td>${trendT(p)}</td><td class="n">${rs.length}</td><td>${ago(p)}</td>${[t.order, hName(p), vName(p), ST[t.status] || ST.wait, L.by, L.org, L.place, p.rescue, p.rescuePlace, [p.rescueTeam, p.rescueKind].filter(Boolean).join(' '), p.addr, p.tel, photosOf(p).length || ''].map(v => `<td>${esc(v)}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
  }
  const viewPatients = () => `<h1>傷病者一覧表</h1><div id="tiles">${tiles()}</div>
      <div class="tools"><input id="q" type="search" placeholder="番号・氏名・症状で探す" value="${esc(ui.q)}" aria-label="傷病者を探す"><button class="chip" data-a="scan">QRで探す</button><button class="chip ${ui.wait ? 'sel' : ''}" aria-pressed="${ui.wait}" data-a="fwait">未搬送のみ</button>${T.living(S.data).some(bandNote) || ui.pend ? `<button class="chip ${ui.pend ? 'sel' : ''}" aria-pressed="${!!ui.pend}" data-a="fpend">カード未装着・要確認</button>` : ''}${me.role !== 'hosp' && (T.living(S.data).some(isOver) || ui.late) ? `<button class="chip ${ui.late ? 'sel' : ''}" aria-pressed="${!!ui.late}" data-a="flate">${goal().min}分以上のみ</button>` : ''}<button class="chip" data-a="ttoggle">${isTable() ? 'カードで表示' : '表で表示'}</button>${isTable() ? `<button class="chip ${ui.full ? 'sel' : ''}" aria-pressed="${!!ui.full}" data-a="full">全項目を表示</button>` : ''}<button class="chip" data-a="csv">CSV</button><button class="chip" data-a="pdfList">PDF</button></div><div id="plist">${plist()}</div>`;
  function viewHospitals() {
    const hs = list(S.data.hospitals).sort((a, b) => (Number(a.eta) || 999) - (Number(b.eta) || 999)), load = T.hospitalLoad(S.data), ed = can.hospital(), KS = ['1', '2', '3'];
    const cap = (h, c) => T.capNum(h[T.CAP_KEY[c]]), use = (h, c) => (load[h.id] || {})[c] || 0, rem = (h, c) => T.remaining(h, load[h.id], c);
    const tot = (c, f) => hs.reduce((s, h) => s + (h.status === 'closed' ? 0 : f(h, c)), 0);
    const th = l => `<th scope="col" rowspan="2">${l}</th>`;
    const nego = hs.filter(h => h.neg), g = [['連絡中', nego], ['受入可', hs.filter(h => !h.neg && h.status === 'open')], ['未回答', hs.filter(h => !h.neg && h.status !== 'open' && h.status !== 'closed')], ['受入不可', hs.filter(h => !h.neg && h.status === 'closed')]];
    const card = h => { const op = h.status === 'open', D = did(h.id), other = h.neg && h.neg.by !== whoAmI(), call = op ? '追加を頼む（電話）' : '電話する';
      return `<section class="hc1 ${h.neg ? 'neg' : esc(h.status)}"><div class="hh"><b>${esc(h.name)}</b><span class="st ${esc(h.status)}">${HST[h.status] || HST.check}</span><button class="chip dt" data-a="${ed ? 'hosp' : 'hinfo'}" ${D}>${ed ? '詳細・変更' : '詳細'}</button></div>
        ${op ? `<div class="caps">${KS.map(c => `<span class="k${c}">${T.CATS[c].color}<b class="${rem(h, c) < 0 ? 'over' : ''}">${rem(h, c)}</b><small>／${cap(h, c)}</small></span>`).join('')}${h.eta ? `<small>約${esc(h.eta)}分</small>` : ''}</div>` : ''}
        ${h.neg ? `<p class="ng">${h.neg.k === 'more' ? '追加を依頼中' : '連絡中'}：<b>${esc(h.neg.by)}</b>　${hm(h.neg.at)}〜</p>` : ''}<p class="mut">${h.noMore ? `追加は不可（${hm(h.noMore)}）　` : ''}${h.updatedAt ? `${hm(h.updatedAt)}　${esc(h.updatedBy || '')}` : ''}${h.note ? `　${esc(h.note)}` : ''}</p>
        ${!ed ? '' : `<div class="tbtn">${!telNum(h.tel) ? btn('negOn', '連絡中にする', '', D) : other ? btn('negCall', call, '', D) : `<a class="btn" href="tel:${esc(telNum(h.tel))}" data-a="neg" ${D}>${call}</a>`}${btn('ans', op ? '追加の回答を入力' : '回答を入力', h.neg || !op ? 'pri' : '', D)}</div>${h.neg ? `<button class="link" data-a="negOff" ${D}>連絡中を取り消す</button>` : ''}`}</section>`; };
    return `<h1>${me.role === 'hq' ? '病院交渉' : '病院の受入情報'}</h1>${needBox()}
      ${hs.length ? `<div class="h2r"><p class="mut">大きな数字は<b>空き</b>、／の右は受入可の人数です。</p><button class="chip ${ui.full ? 'sel' : ''}" aria-pressed="${!!ui.full}" data-a="full">表で見る</button></div>` : ''}
      ${hs.length && !ui.full ? g.filter(x => x[1].length).map(([l, x]) => `<h2>${l}（${x.length}）</h2><div class="hcs">${x.map(card).join('')}</div>`).join('') : ''}
      ${hs.length && ui.full ? `<div class="twrap" data-keep="ht"><table class="grid hos"><thead><tr>${th('病院名')}${th('受入')}${KS.map(c => `<th scope="colgroup" colspan="3" class="hc c${c}">${T.CATS[c].sym} ${T.CATS[c].color}</th>`).join('')}${['所要', 'ヘリ', '派遣可能医師', '電話', '備考', '更新'].map(th).join('')}</tr>
      <tr>${KS.map(() => '<th scope="col">受入可</th><th scope="col">割当</th><th scope="col">残り</th>').join('')}</tr></thead><tbody>
      ${hs.map(h => `<tr class="${h.status === 'closed' ? 'off' : ''}" ${ed ? `data-a="hosp" ${did(h.id)}` : ''}><th scope="row">${ed ? `<button class="tl">${esc(h.name)}</button>` : esc(h.name)}</th><td><span class="st ${esc(h.status)}">${HST[h.status] || HST.check}</span></td>${KS.map(c => `<td class="n">${cap(h, c)}</td><td class="n">${use(h, c)}</td><td class="n rem ${rem(h, c) < 0 ? 'over' : ''}">${rem(h, c)}</td>`).join('')}<td class="n">${h.eta ? esc(h.eta) + '分' : ''}</td><td>${h.heli ? '可' : ''}</td><td class="n">${h.doctors ? esc(h.doctors) + '名' : ''}</td><td>${esc(h.tel)}</td><td class="wd">${esc(h.note)}</td><td class="mut">${hm(h.updatedAt)}</td></tr>`).join('')}
      </tbody><tfoot><tr><th scope="row" colspan="2">合計（受入不可を除く）</th>${KS.map(c => `<td class="n">${tot(c, cap)}</td><td class="n">${tot(c, use)}</td><td class="n rem">${tot(c, (h, k) => Math.max(0, rem(h, k)))}</td>`).join('')}<td colspan="6"></td></tr></tfoot></table></div><p class="hint">「割当」は搬送先に決めた人数です。区分が変わると自動で数え直します。</p>` : ''}${hs.length ? '' : '<p class="empty">病院はまだ登録されていません。</p>'}${ed ? `<div class="tools">${btn('hosp', '＋ 病院を追加', hs.length ? '' : 'pri')}${missing('h').length ? `<button class="chip" data-a="fromMaster" data-t="h">事前登録から追加（${missing('h').length}件）</button>` : ''}${me.db ? btn('hjoin', '医療機関用のQR') : ''}<button class="btn" data-a="tab" data-v="con">連絡先</button></div><details><summary>ファイルでまとめて登録</summary>${dropBox()}</details>` : '<p class="mut">病院情報は指揮隊・司令課が入力します。</p>'}`;
  }
  const whoAmI = () => [ROLES[me.role], me.name].filter(Boolean).join(' ');
  function need() { // 区分ごとの、搬送先が未決定の人数と空き
    const todo = waiting().filter(p => !hosp((p.tr || {}).hospitalId)), load = T.hospitalLoad(S.data), op = list(S.data.hospitals).filter(h => h.status === 'open');
    return ['1', '2', '3'].map(c => { const u = todo.filter(p => p.cat === c).length, k = op.reduce((s, h) => s + Math.max(0, T.remaining(h, load[h.id], c)), 0); return { c, u, k, s: Math.max(0, u - k) }; });
  }
  function needBox() {
    const n = need(), s = n.filter(x => x.s); return `<section class="need ${s.length ? 'ng' : ''}"><b>${s.length ? `受入れが足りません：${s.map(x => `${T.CATS[x.c].color} ${x.s}名分`).join('、')}` : n.some(x => x.u) ? '今の傷病者は、受入れの空きに収まっています' : '搬送先が未決定の傷病者はいません'}</b><span>${n.map(x => `<span>${catChip(x.c)} 未決定 <b>${x.u}</b>・空き <b>${x.k}</b></span>`).join('')}</span></section>`;
  }
  const negSet = id => S.update({ [`hospitals/${id}/neg`]: { k: (hosp(id) || {}).status === 'open' ? 'more' : 'first', by: whoAmI(), at: Date.now() } });
  async function negCall(id) { const h = hosp(id); if (!h || !h.neg) return; if (!await ask(`${h.neg.by} が ${hm(h.neg.at)} から${h.name}に連絡中です。\nそれでも電話しますか？`, '電話する')) return; negSet(id); location.href = 'tel:' + telNum(h.tel); }
  function ansSheet(id) { // 病院の回答。受入可の病院では、追加できる人数だけを聞く
    const h = hosp(id); if (!h) return; const op = h.status === 'open', CAP = [['r', '赤 Ⅰ', 'k1'], ['y', '黄 Ⅱ', 'k2'], ['g', '緑 Ⅲ', 'k3']], now = CAP.map(([k, l]) => `${l.slice(0, 1)}${T.capNum(h[k])}`).join('・');
    const base = { updatedAt: Date.now(), updatedBy: whoAmI(), neg: null }, steps = p => CAP.map(([k, l, c]) => ({ k: 'n' + k, l: p + l, t: 'step', c }));
    formSheet(`${h.name} の回答`, op ? [{ t: 'info', l: `今の受入可：${now}` }, { k: 'more', l: '追加の受入れ', t: 'opts', o: [['1', 'できる'], ['0', 'できない']] }, ...steps('追加 ')] : [{ k: 'status', l: '受入れ', t: 'opts', o: [['open', '受入可'], ['closed', '受入不可'], ['check', '回答待ち']] }, ...steps(''), { k: 'eta', l: '現場からの所要時間（分・わかれば）', m: 'numeric' }], op ? { more: '1', nr: 0, ny: 0, ng: 0 } : { status: 'open', nr: T.capNum(h.r), ny: T.capNum(h.y), ng: T.capNum(h.g), eta: h.eta || '' }, v => {
      const n = CAP.map(([k]) => T.capNum(v['n' + k])), sum = n.reduce((x, y) => x + y, 0); base.updatedAt = Date.now();
      if (op) { if (v.more === '0') Object.assign(base, { noMore: Date.now() }); else { if (!sum) return '追加できる人数を入れてください。できないときは「できない」を選びます。'; CAP.forEach(([k], i) => { base[k] = T.capNum(h[k]) + n[i]; }); base.noMore = null; } }
      else { if (v.status === 'open' && !sum) return '受け入れられる人数を入れてください。'; Object.assign(base, { status: v.status, eta: T.parseNumber(v.eta) }); if (v.status === 'open') CAP.forEach(([k], i) => { base[k] = n[i]; }); if (v.status === 'check') base.neg = h.neg || null; }
      const patch = {}; Object.entries(base).forEach(([k, x]) => { patch[`hospitals/${id}/${k}`] = x === undefined ? null : x; }); S.update(patch); toast(`${h.name} の回答を登録しました`);
    }, null, 'plain');
  }
  const hCells = (h, f) => ['1', '2', '3'].map(c => `<td>${f(c)}</td>`).join('');
  /* 搬送調整：①部隊の登録 → ②決める → ③伝達・出発 → ④搬送中・到着 */
  const by = x => x && !Object.values(ROLES).includes(x) ? ` <span class="mut">${esc(x)}が入力</span>` : '';
  const elapsedMin = t => T.elapsed(t, Date.now());
  const pline = (p, extra = '') => `<div class="pl">${catChip(p.cat)}<b>${esc(tagNo(p))}</b><span>${whoT(p)}</span>${flags(p)}${extra}<button class="chip dt" data-a="open" ${did(p.id)}>詳細</button></div>`;
  const groupOf = ps => { const g = {}; ps.forEach(p => { const k = `${p.tr.vehicleId}/${p.tr.hospitalId}`; (g[k] = g[k] || []).push(p); }); return Object.values(g); };
  function viewTransport() {
    const ed = can.transport(), ps = T.living(S.data), st = p => (p.tr || {}).status, load = T.hospitalLoad(S.data), hs = list(S.data.hospitals), us = list(S.data.vehicles);
    const act = waiting(), todo = act.filter(p => !decided(p)), go = act.filter(decided), mov = ps.filter(p => st(p) === 'moving'), arr = ps.filter(p => st(p) === 'arrived'), blk = ps.filter(p => p.cat === '0' && isWait(p));
    ui.sel.forEach(id => { if (!todo.some(p => p.id === id)) ui.sel.delete(id); });
    const step = ui.step || 'plan', ids = a => a.map(p => p.id).join(',');
    const KS = ['1', '2', '3'], n = (a, c) => a.filter(p => p.cat === c).length, cap = c => hs.filter(h => h.status === 'open').reduce((s, h) => s + Math.max(0, T.remaining(h, load[h.id], c)), 0);
    const sum = `<table class="sum"><thead><tr><th></th><th scope="col">未決定</th><th scope="col">出発待ち</th><th scope="col">搬送中</th><th scope="col">到着</th><th scope="col">病院の空き</th></tr></thead><tbody>${KS.map(c => { const u = n(todo, c), k = cap(c); return `<tr><th scope="row">${catChip(c)}</th><td class="big">${u}</td><td>${n(go, c)}</td><td>${n(mov, c)}</td><td>${n(arr, c)}</td><td class="${u > k ? 'over' : ''}">${k}${u > k ? `<small>${u - k}名分不足</small>` : ''}</td></tr>`; }).join('')}</tbody></table>`;
    const tabs = `<div class="steps4" role="tablist">${[['unit', '1', '部隊', vCount().n], ['plan', '2', '決める', todo.length], ['go', '3', '伝達・出発', groupOf(go).length], ['run', '4', '搬送中', groupOf(mov).length]].map(([k, i, l, c]) => `<button role="tab" aria-selected="${step === k}" data-a="step" data-v="${k}"><small>${i}</small>${l}<b>${c}</b></button>`).join('')}</div>`;
    let body = '';
    if (step === 'unit') {
      const card = u => { const s = u.state || 'here', z = vst(u); return `<li class="unit"><span class="kd">${esc(u.kind)}</span><b>${esc(u.name)}</b><span class="ust ${z.free ? 'free' : ''}">${s === 'left' ? UST.left : z.l}</span><small>${esc([s === 'here' && u.arrivedAt ? hm(u.arrivedAt) + '現着' : '', T.capNum(u.doctors) ? `医師${T.capNum(u.doctors)}名` : '', T.capNum(u.cap) > 1 && u.kind !== '救急隊' ? `定員${T.capNum(u.cap)}名` : ''].filter(Boolean).join('・'))}</small>${ed ? `<span class="ubtn">${s === 'req' || s === 'go' ? btn('here', '現着', 'sm pri', did(u.id)) : z.k === 'away' ? btn('ret', '現場へ戻る', 'sm', did(u.id)) : ''}<button class="chip dt" data-a="veh" ${did(u.id)}>詳細</button></span>` : ''}</li>`; };
      const by = f => us.filter(f).sort((a, b) => Object.keys(UNITS).indexOf(a.kind) - Object.keys(UNITS).indexOf(b.kind) || (Number(a.arrivedAt) || 0) - (Number(b.arrivedAt) || 0)), up = new Set(crewsOn().filter(c => c.duty === 'tr').map(c => c.unit)), here = by(u => ['here', 'req', 'go', 'away'].includes(u.state || 'here') && !up.has(u.name)), left = by(u => u.state === 'left');
      body = `${crewBoard()}${ed ? `<div class="h2r"><h2>ほかの部隊を登録</h2><button class="chip" data-a="rule">救急隊の乗車基準</button></div><p class="mut">アプリを使わない救急隊、DMAT、ヘリなどは、ここから登録します。</p>${idle().length || missing('a').length ? `<p>${idle().length ? btn('goSheet', `救急隊を名簿から選ぶ（${idle().length}隊）`, 'pri') : ''}${missing('a').length ? ` <button class="chip" data-a="fromMaster" data-t="a">事前登録を名簿に追加（${missing('a').length}隊）</button>` : ''}</p>` : ''}<div class="kinds">${Object.keys(UNITS).map(k => `<button class="btn" data-a="veh" data-kind="${k}">＋ ${k}</button>`).join('')}</div>` : ''}${here.length ? '<h2>登録した部隊</h2>' : ''}${here.length ? `<ul class="res">${here.map(card).join('')}</ul>` : (up.size ? '' : '<p class="empty">部隊はまだ登録されていません。</p>')}${left.length ? `<details><summary>活動終了（${left.length}）</summary><ul class="res">${left.map(card).join('')}</ul></details>` : ''}`;
    } else if (step === 'plan') {
      body = `<div class="h2r"><h2>搬送先を決める傷病者（${todo.length}名）</h2>${ed && todo.length > 1 ? '<button class="chip" data-a="auto">赤→黄→緑の順に並べる</button>' : ''}</div>
        ${todo.length ? `<ol class="tlist">${todo.map((p, i) => `<li class="trow">${ed ? `<input type="checkbox" data-a="sel" ${did(p.id)} ${ui.sel.has(p.id) ? 'checked' : ''} aria-label="${esc(tagNo(p))}を選ぶ">` : ''}<span class="ord">${i + 1}</span>${pline(p, hosp((p.tr || {}).hospitalId) || veh((p.tr || {}).vehicleId) ? `<em class="flag">${hosp((p.tr || {}).hospitalId) ? '部隊が未定' : '病院が未定'}</em>` : '')}${ed ? `<span class="mv"><button data-a="up" ${did(p.id)} aria-label="${esc(tagNo(p))}の順位を上げる" ${i === 0 ? 'disabled' : ''}>▲</button><button data-a="down" ${did(p.id)} aria-label="${esc(tagNo(p))}の順位を下げる" ${i === todo.length - 1 ? 'disabled' : ''}>▼</button></span>${btn('assign', '決める', 'pri sm', did(p.id))}` : ''}</li>`).join('')}</ol>` : `<p class="empty">${ps.length ? '搬送先が未定の傷病者はいません。' : '傷病者はまだ登録されていません。'}</p>`}
        ${blk.length ? `<details><summary>区分0（${blk.length}名）</summary>${blk.map(p => `<div class="trow">${pline(p)}${ed ? btn('assign', '決める', 'sm', did(p.id)) : ''}</div>`).join('')}</details>` : ''}`;
    } else {
      const box = (g, kind) => {
        const t = g[0].tr, h = hosp(t.hospitalId) || {}, v = veh(t.vehicleId) || {}, D = `data-ids="${esc(ids(g))}"`, told = g.every(p => p.tr.toldAt), at = t.departAt;
        return `<section class="trip"><h3>${esc(v.name || '部隊未定')}<i>→</i>${esc(h.name || '病院未定')}</h3>${g.map(p => pline(p)).join('')}
          <p class="when">${kind === 'go' ? (told ? `✓ 伝達済 ${hm(t.toldAt)}` : '<b class="over">まだ伝達していません</b>') : kind === 'run' ? `搬送開始 <b>${hm(at)}</b>（${elapsedMin(at)}）${by(t.departBy)}${h.eta && at ? `　到着見込み ${hm(Number(at) + Number(h.eta) * 60000)}` : ''}` : `搬送開始 ${hm(at)}　病院到着 <b>${hm(t.arriveAt)}</b>${by(t.arriveBy)}`}</p>
          ${!ed ? '' : kind === 'go' ? `<div class="tbtn">${btn('tell', told ? '伝達内容を見る' : '救急隊に伝達する', told ? '' : 'pri', D)}${btn('time', '搬送開始の報告を受けた', told ? 'pri' : '', `data-s="moving" ${D}`)}</div>${g.length === 1 ? `<button class="link" data-a="assign" ${did(g[0].id)}>決定を変更する</button>` : `<button class="link" data-a="assignIds" ${D}>${g.length}名の決定を変更する</button>`}`
          : kind === 'run' ? `<div class="tbtn">${btn('time', '病院到着の報告を受けた', 'pri', `data-s="arrived" ${D}`)}</div><button class="link" data-a="time" data-s="moving" data-fix="1" ${D}>搬送開始時刻を直す</button>　<button class="link" data-a="undo" ${D}>搬送開始を取り消す</button>` : ''}</section>`;
      };
      const all = (a, k, none) => a.length ? `<div class="trips">${groupOf(a).map(g => box(g, k)).join('')}</div>` : `<p class="empty">${none}</p>`;
      body = step === 'go' ? `<h2>伝達・搬送開始待ち</h2>${all(go, 'go', '「2 決める」で部隊と病院を決めると、ここに出ます。')}` : `<h2>搬送中</h2>${all(mov, 'run', '搬送中の部隊はいません。')}${arr.length ? `<h2>病院到着（${arr.length}名）</h2>${all(arr, 'arr', '')}` : ''}`;
    }
    return `<h1>搬送調整</h1>${ed ? '' : '<p class="mut">決定は指揮隊が行います。</p>'}${tabs}${step === 'plan' ? goalBar() + sum : step === 'unit' ? crewLine() : ''}${body}${ed && step === 'plan' && ui.sel.size ? `<div class="dock">${btn('assignSel', `選んだ${ui.sel.size}名をまとめて決める`, 'pri big')}</div>` : ''}`;
  }
  function goalBar() {
    if (me.role === 'hosp') return ''; const g = goal(), xs = T.living(S.data).map(goalOf).filter(x => x && !x.done), o = xs.filter(x => x.over).length, n = xs.filter(x => x.soon).length;
    return `<div class="goal ${o ? 'late' : n ? 'soon' : ''}"><span>⏱ 目標：最初の判定から<b>${g.min}分以内</b>に${g.end === 'depart' ? '搬送を開始' : '搬送先を決定'}（${goalCats(g)}）</span>${o ? `<b>${g.min}分以上 ${o}名</b>` : ''}${n ? `<b class="n">まもなく ${n}名</b>` : ''}${can.transport() ? '<button class="chip" data-a="goal">変更</button>' : ''}</div>`;
  }
  function goalSheet() {
    const g = goal();
    formSheet('搬送の目標時間', [{ t: 'info', l: '最初の判定から数えます。再トリアージをしても、振り出しには戻りません。' }, { k: 'min', l: '目標（分）', m: 'numeric' }, { k: 'end', l: 'いつまでの時間か', t: 'opts', o: [['hosp', '搬送先が決まるまで'], ['depart', '搬送を開始するまで']] }, { k: 'cats', l: '対象の区分', t: 'opts', o: [['1', '赤'], ['12', '赤・黄'], ['123', '赤・黄・緑']] }], Object.assign({}, g),
      v => { const m = T.parseNumber(v.min); if (!(m >= 5 && m <= 600)) return '5〜600分で入力してください。'; S.update({ 'meta/goal': { min: m, end: v.end, cats: v.cats } }); toast('目標時間を変更しました'); }, null, 'plain');
  }
  let lateSeen = null;
  function goalAlert() { // 目標を過ぎた人が出たときに、1人につき1回だけ知らせる
    if (!me || !can.transport()) { lateSeen = null; return; } const now = T.living(S.data).filter(isOver), first = !lateSeen, fresh = first ? [] : now.filter(p => !lateSeen.has(p.id));
    lateSeen = lateSeen || new Set(); now.forEach(p => lateSeen.add(p.id));
    if (fresh.length) { const g = goal(); toast(`⏱ 判定から${g.min}分以上　${fresh.slice(0, 2).map(tagNo).join('、')}${fresh.length > 2 ? ` ほか${fresh.length - 2}名` : ''}　${g.end === 'depart' ? '未出発' : '搬送先未定'}`); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); if (!sh && !setup.edit) schedule(); }
  }

  /* ---------- 参加した部隊の担当と現場到着 ----------
   * crews/c部隊名 に1部隊1件。搬送を担当する救急隊は、搬送調整の部隊（vehicles）にも自動で載せる */
  const DUTY = { post: 'トリアージ', aid: '仮救護所', tr: '搬送', lead: '統括救急隊' }, CST = { go: '出場中', here: '現場活動中', left: '活動終了' };
  const crewId = u => 'c' + clean(u), crewOf = u => (S.data.crews || {})[crewId(u)], vehBy = u => { const v = list(S.data.vehicles).filter(x => x.name === u); return v.find(x => x.state !== 'left') || v[0]; };
  const crewBusy = u => { const v = vehBy(u); return !!v && T.living(S.data).some(p => p.tr && p.tr.vehicleId === v.id && p.tr.status !== 'arrived'); };
  function crewPatch(u, o) {
    const now = Date.now(), c = crewOf(u) || {}, n = Object.assign({ st: 'go' }, c, o), patch = patchOf(`crews/${crewId(u)}`, Object.assign(c.unit ? {} : { unit: u, org: me.unit === u ? me.org || u : u, kind: splitUnit(u).kind, st: 'go', goAt: now }, o)), v = vehBy(u), set = (st, at) => { patch[`vehicles/${v.id}/state`] = st; patch[`vehicles/${v.id}/arrivedAt`] = at; };
    if (n.duty === 'tr' && splitUnit(u).kind === 'A') {
      if (!v) Object.assign(patch, n.st === 'left' ? {} : patchOf(`vehicles/u${clean(u)}`, { kind: '救急隊', name: u, cap: UNITS.救急隊.cap, state: n.st, arrivedAt: n.hereAt || null }));
      else if (['left', 'go', 'req'].includes(v.state) || o.st) set(n.st, n.st === 'go' ? null : n.hereAt || v.arrivedAt || null);
    } else if (v && v.state !== 'left' && (c.duty === 'tr' || (o.duty && o.duty !== 'tr'))) set('left', v.arrivedAt || null);
    else if (v && o.st && v.state !== 'left') set(o.st, n.hereAt || v.arrivedAt || null);
    return patch;
  }
  async function setDuty(d) {
    const c = crewOf(me.unit) || {}; if (d !== 'tr' && crewBusy(me.unit)) return toast('搬送の指示が残っています。病院到着を報告するか、指揮隊に確かめてから変えてください');
    const o = d === 'lead' && crewsOn().find(x => x.duty === 'lead' && x.unit !== me.unit); if (o && !await ask(`${o.unit} がすでに統括救急隊です。\n交代するときだけ進み、${o.unit} の担当も変えてもらってください。`, '統括救急隊にする')) return;
    if (d === 'aid' || me.place === '現場救護所') { me.place = d === 'aid' ? '現場救護所' : '現場'; saveMe(); } S.update(crewPatch(me.unit, { duty: d, dutyBy: me.unit })); render(); toast(`担当を「${DUTY[d]}」にしました`);
  }
  function arrive() { const now = Date.now(); S.update(crewPatch(me.unit, { st: 'here', hereAt: now })); render(); toast(S.db && S.state !== 'online' ? `現場到着 ${hm(now)} を記録しました。つながると指揮隊に届きます` : `現場到着 ${hm(now)} を指揮隊に報告しました`); }
  const dutyBtns = cur => `<div class="opts two">${Object.entries(DUTY).map(([k, l]) => `<button class="opt ${cur === k ? 'sel' : ''}" aria-pressed="${cur === k}" data-a="duty" data-v="${k}">${l}</button>`).join('')}</div>`;
  function crewCard() {
    if (!isA(me.unit)) return '';
    const c = crewOf(me.unit) || {}, here = c.st === 'here', v = vehBy(me.unit), vs = c.duty === 'tr' && v && v.state !== 'left' ? vst(v).k : '';
    if (!c.duty || c.st === 'left') return `<section class="crew ask"><h2>${esc(me.unit)} の担当を選んでください</h2>${dutyBtns(c.st === 'left' ? '' : c.duty)}${here ? `<p class="mut">✓ 現着 ${hm(c.hereAt)}</p>` : btn('arrive', '現場に到着した', 'big')}<p class="hint">担当は後から変えられます。統括救急隊は、状況・搬送・病院の画面も見られます。</p></section>`;
    const bar = `<b>${esc(me.unit)}</b>　${DUTY[c.duty]}　${vs === 'run' || vs === 'away' ? vst(v).l : here ? `✓ 現着 ${hm(c.hereAt)}` : CST[c.st] || ''}`;
    return (here ? `<section class="crew slim"><span>${bar}</span><button class="chip" data-a="dutySheet">変更</button></section>` : `<section class="crew ask"><p>${bar} <button class="chip" data-a="dutySheet">担当を変える</button></p>${btn('arrive', '現場に到着した', 'pri big')}</section>`);
  }
  function dutySheet() { const c = crewOf(me.unit) || {}; openSheet({ title: `${me.unit} の担当`, body: () => `${dutyBtns(c.duty)}<p class="hint">同じ部隊のスマホは、全員同じ担当になります。</p>${c.st === 'here' ? `<button class="link dng" data-a="crewLeave">この現場での活動を終える</button>` : ''}` }); }
  const idle = () => list(S.data.roster).filter(r => r.name && !(crewOf(r.name) && crewOf(r.name).st !== 'left') && !((vehBy(r.name) || { state: 'left' }).state !== 'left')).sort((x, y) => String(x.kana || x.name).localeCompare(y.kana || y.name, 'ja'));
  function goSheet() { // アプリを使わない救急隊を、名簿から選んで出場中にする
    const on = new Set(); let q = ''; const lst = () => idle().filter(r => on.has(r.name) || T.hit(q, [r.name, r.kana])).map(r => `<button class="chip ${on.has(r.name) ? 'sel' : ''}" aria-pressed="${on.has(r.name)}" data-a="goPick" data-v="${esc(r.name)}">${esc(r.name)}</button>`).join('') || '<p class="mut">見つかりません。</p>';
    openSheet({ title: '出場中の救急隊を選ぶ', body: () => `<input type="search" id="goq" value="${esc(q)}" placeholder="隊の名前で探す" aria-label="隊の名前で探す"><div class="rl tall" id="golist">${lst()}</div><p class="hint">隊員がアプリで参加した隊は自動で出場中になるので、選ばなくてかまいません。</p>`, foot: () => btn('saveInp', on.size ? `${on.size}隊を出場中にする` : '隊を選んでください', 'pri big', on.size ? '' : 'disabled'),
      onInput(e) { if (e.target.id === 'goq') { q = e.target.value; $('#golist').innerHTML = lst(); } }, pick(n) { if (on.has(n)) on.delete(n); else on.add(n); drawSheet(); },
      save() { const ok = new Set(idle().map(r => r.name)), patch = {}; let n = 0; list(S.data.roster).filter(r => on.has(r.name) && ok.has(r.name)).forEach(r => { Object.assign(patch, patchOf(`vehicles/u${clean(r.name)}`, { kind: '救急隊', name: r.name, cap: UNITS.救急隊.cap, state: 'go', arrivedAt: null, tel: r.tel, note: r.note })); n++; }); if (n) S.update(patch); closeSheet(); toast(`${n}隊を出場中にしました`); } });
  }
  function crewSheet(id) { // 指揮隊が担当や到着を直す
    const c = (S.data.crews || {})[id]; if (!c) return;
    formSheet(c.unit, [{ k: 'duty', l: '担当', t: 'opts', o: Object.entries(DUTY).concat([['', '未定']]) }, { k: 'st', l: '状況', t: 'opts', o: Object.entries(CST) }, { k: 'time', l: '現着時刻', t: 'time' }, { t: 'info', l: '担当を変えると、その部隊のスマホにもお知らせが出ます。' }], { duty: c.duty || '', st: c.st || 'go', time: toHM(c.hereAt) }, v => {
      if (crewBusy(c.unit) && ((v.duty && v.duty !== 'tr') || (c.duty === 'tr' && !v.duty) || v.st === 'left')) return '搬送の指示が残っています。先に搬送の決定を変えてください。';
      const o = {}; if (v.duty !== (c.duty || '')) Object.assign(o, { duty: v.duty || null, dutyBy: ROLES[me.role] }); if (v.st !== c.st) o.st = v.st; const at = v.st === 'go' ? null : v.time ? fromHM(v.time) : v.st === 'here' ? Date.now() : c.hereAt || null; if (at !== (c.hereAt || null) && !(v.time && v.time === toHM(c.hereAt))) o.hereAt = at; if (Object.keys(o).length) S.update(crewPatch(c.unit, o));
    }, async () => { if (crewBusy(c.unit)) { toast('搬送の指示が残っています'); return false; } if (!await ask(`${c.unit} を参加部隊の一覧から削除しますか？`, '削除する')) return false; S.update({ [`crews/${id}`]: null }); }, 'plain');
  }
  const isA = u => splitUnit(u).kind === 'A', crewsA = () => list(S.data.crews).filter(c => c.unit && isA(c.unit)), crewsOn = () => crewsA().filter(c => c.st !== 'left'); // 部隊として管理するのは救急隊だけ。消防隊などはトリアージに参加する
  /* 搬送隊の状態：出場中 → 現場活動中 → 搬送中 → 病院待機中 →（現場に戻るなら）出場中 */
  function vst(v) {
    const ps = T.living(S.data).filter(p => p.tr && p.tr.vehicleId === v.id && p.tr.status !== 'arrived'), s = v.state || 'here', k = ps.some(p => p.tr.status === 'moving') ? 'run' : s;
    return { k, n: ps.length, free: k === 'here' && !ps.length && T.capNum(v.cap) > 0, l: k === 'run' ? '搬送中' : UST[k] + (k === 'here' && ps.length ? `・${ps.length}名割当` : '') };
  }
  const crewV = c => c.duty === 'tr' ? vehBy(c.unit) : null, crewState = c => { const v = crewV(c); return v && v.state !== 'left' ? vst(v) : { k: c.st, l: CST[c.st] || CST.go, n: 0 }; };
  const late1 = c => c.st === 'go' && T.living(S.data).some(p => p.unit === c.unit && T.byEntry(p).some(r => r.at > (c.goAt || 0))); // 現着の押し忘れ：出場中のままタッグを記入している
  /* 救急隊の数。担当に関係なく、参加した救急隊（A）と、指揮隊が登録した救急隊を合わせて数える。ヘリ・バス・DMATなどは数えない */
  function vCount() {
    const o = { req: [], go: [], here: [], run: [], away: [] }, cs = crewsOn(), seen = new Set(); let free = 0, n = 0;
    const add = (name, s, c) => { n++; if (s.free) free++; o[s.k].push({ name, note: s.k !== 'here' ? '' : s.n ? '割当済' : s.free ? '' : c && DUTY[c.duty] || '担当未定' }); };
    cs.forEach(c => { const v = vehBy(c.unit), on = v && v.state !== 'left'; if (v) seen.add(v.id); const s = on ? vst(v) : null; add(c.unit, s && s.k !== 'req' ? s : { k: c.st === 'here' ? 'here' : 'go', n: 0 }, c); });
    list(S.data.vehicles).filter(v => v.kind === '救急隊' && v.state !== 'left' && !seen.has(v.id)).forEach(v => add(v.name, vst(v)));
    Object.values(o).forEach(x => x.sort((p, q) => String(p.name).localeCompare(q.name, 'ja'))); return { o, free, n };
  }
  function crewLine() { const a = crewsOn(), x = vCount(); if (!(a.length || x.n) || !can.transport()) return ''; const no = a.filter(c => !c.duty).length; return `<button class="crewline" data-a="step" data-v="unit"><span>救急隊 <b>${x.n}</b>隊</span>${['go', 'here', 'run', 'away'].map(k => `<span>${k === 'run' ? '搬送中' : UST[k]} <b>${x.o[k].length}</b></span>`).join('')}<span>すぐ出せる隊 <b>${x.free}</b></span>${no ? `<span class="over">担当未定 ${no}隊</span>` : ''}</button>`; }
  function crewBoard() {
    const a = crewsOn().sort((x, y) => String(x.unit).localeCompare(y.unit, 'ja')); const g = Object.entries(DUTY).concat([['', '担当が未定']]), end = crewsA().filter(c => c.st === 'left'), ed = can.transport(), lead = a.filter(c => c.duty === 'lead').length;
    const chip = c => { const s = crewState(c), v = crewV(c), k = s.k === 'go' ? 'go' : s.free ? 'free' : '', miss = late1(c), inn = `<b>${esc(c.unit)}</b><small>${esc(s.l)}${s.k === 'here' && c.hereAt ? `　${hm(c.hereAt)}現着` : ''}</small>`;
      return `<div class="cwr">${ed ? `<button class="cw ${k}" data-a="crew" ${did(c.id)}>${inn}</button>` : `<span class="cw ${k}">${inn}</span>`}${ed && s.k === 'go' ? btn('crewHere', '現着', 'sm pri', did(c.id)) : ed && s.k === 'away' ? btn('ret', '現場へ戻る', 'sm', did(v.id)) : ''}</div>${miss ? '<p class="over miss1">タッグの記入が始まっています。現着の押し忘れかもしれません。</p>' : ''}`; };
    return `<h2>アプリで参加している救急隊（${a.length}隊）</h2>${lead > 1 ? `<p class="warn">統括救急隊が${lead}隊になっています。1隊に直してください。</p>` : a.length && !lead ? '<p class="mut">統括救急隊はまだ決まっていません。</p>' : ''}${a.length ? `<div class="crews">${g.map(([k, l]) => { const x = a.filter(c => (DUTY[c.duty] ? c.duty : '') === k); return !x.length && !k ? '' : `<section class="${k ? '' : 'none'}"><h3>${l}<b>${x.length}</b></h3>${x.map(chip).join('') || '<p class="mut">なし</p>'}</section>`; }).join('')}</div><p class="hint">「現着」は、報告がない隊の到着を指揮隊が入れるボタンです。時刻や担当は、隊の名前を押すと直せます。</p>` : '<p class="mut">隊員がアプリで参加すると、ここに自動で出ます。</p>'}${end.length ? `<details><summary>活動終了（${end.length}隊）</summary><div class="crews"><section>${end.map(chip).join('')}</section></div></details>` : ''}`;
  }

  const isLead = () => me.role === 'field' && isA(me.unit) && (crewOf(me.unit) || {}).duty === 'lead';

  /* ---------- 状況（指揮隊・司令課の最初の画面） ---------- 傷病者の内訳・搬送隊・搬送先 */
  function viewSituation() {
    const ps = T.living(S.data), ed = can.transport(), K = ['1', '2', '3', '0'], st = p => (p.tr || {}).status, load = T.hospitalLoad(S.data), hs = list(S.data.hospitals), x = vCount(), todo = waiting().filter(p => !decided(p));
    const cnt = (c, f) => ps.filter(p => (!c || p.cat === c) && f(p)).length, cols = [['総数', () => true], ['未搬送', isWait], ['搬送中', p => st(p) === 'moving'], ['病院到着', p => st(p) === 'arrived']];
    const nr = reqList().filter(r => ['new', 'ack'].includes(r.st)).length, open = hs.filter(h => h.status === 'open'), nd = need(), chk = hs.filter(h => h.status !== 'open' && h.status !== 'closed').length, neg = hs.filter(h => h.neg).length, go = (k, l, act) => hasTab(k) ? `<button class="link" data-a="${act || 'tab'}" data-v="${k}">${l}</button>` : '', late = ps.filter(isOver).length, miss = crewsOn().filter(late1);
    const ask3 = [nr && can.hospital() && `<button class="alert" data-a="reqGo">医師の要請 <b>${nr}件</b> に答えてください</button>`, late && hasTab('pat') && `<button class="alert" data-a="lateGo">判定から${goal().min}分以上たった人が <b>${late}名</b> います</button>`, miss.length && ed && `<button class="alert y" data-a="unitGo">現着の押し忘れかもしれない隊：<b>${miss.map(c => esc(c.unit)).join('、')}</b></button>`, !todo.length || x.free || !hasTab('tr') ? '' : '<button class="alert y" data-a="unitGo">すぐ出せる救急隊がありません</button>'].filter(Boolean).join('');
    const vs = [['go', '出場中'], ['here', '現場活動中'], ['run', '搬送中'], ['away', '病院待機中']].concat(x.o.req.length ? [['req', '要請中']] : []);
    return `<h1>状況</h1>${ask3}<div class="sit">
      <section class="card"><h2><i>1</i>傷病者 <b class="tot">${ps.length}名</b></h2><table class="sum"><thead><tr><th></th>${cols.map(c => `<th scope="col">${c[0]}</th>`).join('')}</tr></thead><tbody>${K.map(c => `<tr><th scope="row">${catChip(c)}</th>${cols.map((f, i) => `<td class="${i < 2 ? 'big' : ''}">${cnt(c, f[1])}</td>`).join('')}</tr>`).join('')}</tbody></table>${go('pat', '傷病者一覧を開く')}</section>
      <section class="card"><h2><i>2</i>救急隊 <b class="tot">${x.n}隊</b></h2><p class="freeq ${x.free ? '' : 'zero'}">すぐ出せる隊 <b>${x.free}</b></p><dl class="vs">${vs.map(([k, l]) => `<div class="${k}"><dt>${l}<b>${x.o[k].length}</b></dt><dd>${x.o[k].map(v => `<span>${esc(v.name)}${v.note ? `（${v.note}）` : ''}</span>`).join('') || '―'}</dd></div>`).join('')}</dl>${go('tr', ed ? '部隊の一覧・現着の入力' : '部隊の一覧', 'unitGo')}</section>
      <section class="card"><h2><i>3</i>搬送先 <b class="tot">${open.length}病院</b></h2><table class="sum hz"><thead><tr><th scope="col">空き</th>${['1', '2', '3'].map(c => `<th scope="col">${catChip(c)}</th>`).join('')}</tr></thead><tbody>${open.map(h => `<tr><th scope="row">${esc(h.name)}${h.neg ? '<small>追加を依頼中</small>' : ''}</th>${hCells(h, c => { const r = T.remaining(h, load[h.id], c); return r < 0 ? `<b class="over">${r}</b>` : r; })}</tr>`).join('')}<tr class="t"><th scope="row">空き 合計</th>${nd.map(x => `<td><b>${x.k}</b></td>`).join('')}</tr><tr><th scope="row">搬送先が未決定</th>${nd.map(x => `<td>${x.u}</td>`).join('')}</tr>${nd.some(x => x.s) ? `<tr class="ng"><th scope="row">不足</th>${nd.map(x => `<td>${x.s ? `<b class="over">${x.s}</b>` : '―'}</td>`).join('')}</tr>` : ''}</tbody></table>${chk || neg ? `<p class="mut">${[neg && `連絡中 ${neg}病院`, chk && `未回答 ${chk}病院`].filter(Boolean).join('・')}</p>` : ''}${go('hos', me.role === 'hq' ? '病院と交渉する' : '病院の受入情報を開く')}</section></div>
      ${reqBox()}<h2>搬送順位　上位${Math.min(5, todo.length)}名${todo.length > 5 ? `（未決定 ${todo.length}名）` : ''}</h2>${todo.length ? `<ol class="tlist">${todo.slice(0, 5).map((p, i) => `<li class="trow"><span class="ord">${i + 1}</span>${pline(p)}${ed ? btn('assign', '決める', 'pri sm', did(p.id)) : ''}</li>`).join('')}</ol>` : `<p class="empty">${ps.length ? '搬送先が未定の傷病者はいません。' : '傷病者はまだ登録されていません。'}</p>`}${hasTab('tr') ? `<p>${btn('planGo', ed ? '順位を変える・まとめて決める' : '搬送順位を全部見る')}</p>` : ''}`;
  }
  let crewKnown = null;
  function crewAlert() {
    if (!me || me.role === 'hosp' || !S.data.meta) return; const a = crewsA();
    if (crewKnown) a.forEach(c => { const o = crewKnown[c.id] || {}; if (can.transport() && c.st === 'here' && o.st !== 'here') toast(`${c.unit} 現着（${DUTY[c.duty] || '担当未定'}）`); if (me.role === 'field' && c.unit === me.unit && c.duty && c.duty !== o.duty && c.dutyBy !== me.unit) { toast(`指揮隊から：担当は「${DUTY[c.duty]}」です`); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } });
    crewKnown = Object.fromEntries(a.map(c => [c.id, { st: c.st, duty: c.duty }]));
  }
  function crewJoin() { // 参加したら、向かっている部隊として1回だけ載せる
    const k = me && me.role === 'field' && isA(me.unit) ? me.room + '|' + me.unit + ((S.data.meta || {}).resetAt ? '|' + S.data.meta.resetAt : '') : ''; if (!k || me.crewIn === k || !S.data.meta || !['online', 'local'].includes(S.state)) return;
    me.crewIn = k; saveMe(); setTimeout(() => { if (!me || me.crewIn !== k) return; const c = crewOf(me.unit), v = vehBy(me.unit), now = Date.now(); if (c && c.st !== 'left') return; // 先に登録されていた隊は、その状態を引き継ぐ。活動終了の隊が戻ったら出場中
      S.update(crewPatch(me.unit, v && v.state === 'here' ? { st: 'here', hereAt: v.arrivedAt || now } : c ? { st: 'go', goAt: now, hereAt: null } : v && v.state === 'req' ? { st: 'go' } : {})); }, 0);
  }

  /* ---------- 医師の要請 ---------- */
  const RST = { new: '要請中', ack: '確認済み・調整中', sent: '派遣決定', no: '派遣できない', arrived: '医師到着', cancel: '取り消し' }, ROPEN = ['new', 'ack', 'sent'];
  const WHY = ['救出に時間がかかる', '気道の確保が難しい', '出血が止まらない', 'ショック症状', '容体が悪化した', '痛みが強く動かせない', '傷病者が多く手が足りない', '医師の判断が必要'];
  const reqList = () => list(S.data.reqs).sort((x, y) => Number(y.at) - Number(x.at)), reqAct = r => ROPEN.includes(r.st);
  function reqCard(r) {
    const p = patient(r.pid), D = did(r.id), c = p ? T.catOf(p) : T.validCat && r.cat ? r.cat : null, hq = can.hospital(), mine = me.role === 'field';
    const who = r.pid ? `${c !== null && T.CATS[c] ? catChip(c) : ''}<b>${esc(p ? tagNo(p) : r.no)}</b> ${p ? whoT(p) : ''}` : '<b>傷病者の指定なし</b>';
    const b = !reqAct(r) ? '' : [hq && btn('reqTeam', r.st === 'sent' ? '派遣チームを変える' : '派遣するチームを決める', r.st === 'sent' ? '' : 'pri', D), hq && r.st === 'new' && btn('reqSt', '確認した（調整中）', '', D + ' data-v="ack"'), hq && r.st !== 'sent' && btn('reqSt', '派遣できない', '', D + ' data-v="no"'), r.st === 'sent' && btn('reqSt', '医師が到着した', mine ? 'pri' : '', D + ' data-v="arrived"')].filter(Boolean).join('');
    return `<div class="reqc ${reqAct(r) ? esc(r.st) : 'end'}"><div class="rh"><span class="rst">医師要請　${RST[r.st] || RST.new}</span><small>${hm(r.at)}（${T.elapsed(r.at, Date.now())}）</small></div>
      <p>${who}${r.pid && p && !p.draft ? ` <button class="chip dt" data-a="open" ${did(r.pid)}>詳細</button>` : ''}</p><p><small>来てほしい場所</small> <b>${esc([r.place, r.where].filter(Boolean).join('　'))}</b></p><p><small>理由</small> ${esc(r.why)}</p><p class="mut">${esc([r.org, r.by].filter(Boolean).join('・'))} から</p>
      ${r.team || r.ansAt ? `<p class="ans">${r.team ? `<b>${esc(r.team)}</b> が向かいます　` : ''}<small>${esc([hm(r.ansAt), r.ansBy].filter(Boolean).join('　'))}</small></p>` : ''}${b ? `<div class="tbtn">${b}</div>` : ''}${reqAct(r) && mine ? `<button class="link dng" data-a="reqSt" ${D} data-v="cancel">要請を取り消す</button>` : ''}</div>`;
  }
  function reqBox() { // 指揮隊・司令課の画面の上に出す
    if (!can.hospital()) return ''; const a = reqList(), o = a.filter(reqAct), e = a.filter(r => !reqAct(r)); if (!a.length) return '';
    return `<section class="reqs">${o.length ? `<h2>医師の要請（${o.length}件）</h2><div class="reqg">${o.sort((x, y) => ROPEN.indexOf(x.st) - ROPEN.indexOf(y.st) || x.at - y.at).map(reqCard).join('')}</div>` : ''}${e.length ? `<details><summary>終わった医師要請（${e.length}件）</summary><div class="reqg">${e.map(reqCard).join('')}</div></details>` : ''}</section>`;
  }
  const isMyReq = r => r.unit === me.unit;
  function myReqs() { const a = reqList().filter(r => isMyReq(r) && (reqAct(r) || (r.st === 'no' && Date.now() - r.ansAt < 1800000))); return a.length ? `<section class="reqs">${a.map(reqCard).join('')}</section>` : ''; }
  function reqSheet(pid) {
    const p = pid ? patient(pid) : null, v = { place: me.place || '現場', where: (p && p.rescuePlace) || '', why: new Set(), more: '' };
    if (pid && reqList().some(r => r.pid === pid && reqAct(r))) return toast('この傷病者の要請は、すでに出ています');
    openSheet({
      title: '医師を要請する',
      body: () => `${p ? `<p class="who">${T.catOf(p) === null ? '' : catChip(T.catOf(p))} <b>${esc(tagNo(p))}</b> ${whoT(p)}</p>` : '<p class="who">傷病者を指定しない要請です。特定の人のときは、その人のタッグから要請してください。</p>'}
        <p class="lab">来てほしい場所</p><div class="chips">${PLACES.map(x => `<button class="chip ${v.place === x ? 'sel' : ''}" aria-pressed="${v.place === x}" data-a="fOpt" data-k="place" data-v="${x}">${x}</button>`).join('')}</div><label class="fld">場所の補足<input data-f="where" value="${esc(v.where)}" placeholder="例 2両目の車内" autocomplete="off"></label>
        <p class="lab">理由（複数選べます）</p><div class="checks two">${WHY.map((x, i) => `<button class="chk ${v.why.has(x) ? 'on' : ''}" aria-pressed="${v.why.has(x)}" data-a="regChk" data-i="${i}">${x}</button>`).join('')}</div>
        <label class="fld">そのほかの理由・補足<input data-f="more" value="${esc(v.more)}" placeholder="例 右脚を挟まれ、救出まで約20分" autocomplete="off"></label>${micBtn('理由を音声で入力')}`,
      foot: () => btn('saveInp', '要請を送る', 'pri big'),
      onInput(e) { const k = e.target.dataset.f; if (k) v[k] = e.target.value; }, fopt(k, x) { v[k] = x; drawSheet(); }, chk(i) { const x = WHY[i]; if (v.why.has(x)) v.why.delete(x); else v.why.add(x); drawSheet(); },
      voice(t) { v.more = [v.more, t.replace(/[。、]$/, '')].filter(Boolean).join('、'); drawSheet(); vmsg(`「${t}」`); },
      save() {
        const why = WHY.filter(x => v.why.has(x)).concat(has(v.more) || []).join('、'); if (!why) return vmsg('理由を1つ以上選ぶか、入力してください。');
        S.update(patchOf(`reqs/${uid('q')}`, { pid: pid || null, no: p ? tagNo(p) : null, cat: p ? T.catOf(p) : null, place: v.place, where: has(v.where), why, by: me.name || '', org: me.org || me.unit || '', unit: me.unit || '', at: Date.now(), st: 'new' }));
        closeSheet(); toast(S.db && S.state !== 'online' ? '端末に保存しました。まだ届いていません。急ぐときは無線か電話で伝えてください' : '医師を要請しました');
      }
    });
  }
  async function reqSt(id, st) {
    if ((st === 'cancel' || st === 'no') && !await ask(st === 'no' ? '「派遣できない」と要請した隊に返します。' : 'この医師要請を取り消しますか？', st === 'no' ? '返す' : '取り消す')) return;
    S.update(patchOf(`reqs/${id}`, Object.assign({ st, ansAt: Date.now(), ansBy: me.role === 'field' ? me.unit : [ROLES[me.role], me.name].filter(Boolean).join(' ') }, st === 'arrived' ? {} : { team: '' })));
  }
  function reqTeam(id) {
    const r = (S.data.reqs || {})[id]; if (!r) return;
    const ts = () => list(S.data.vehicles).filter(v => v.state !== 'left' && T.capNum(v.doctors)), busy = n => reqList().filter(x => x.id !== id && x.st === 'sent' && x.team === n).length;
    openSheet({
      title: '派遣するチーム', body: () => `<p class="who"><b>${esc([r.place, r.where].filter(Boolean).join('　'))}</b><br>${esc(r.why)}</p>${ts().length ? `<div class="picks">${ts().map(v => `<button class="pick" data-a="asPick" data-k="t" data-v="${esc(v.id)}"><b>${esc(v.name)}</b><i>${UST[v.state || 'here']}・医師${T.capNum(v.doctors)}名</i><small>${busy(v.name) ? `ほかの要請${busy(v.name)}件に派遣中` : ''}</small></button>`).join('')}</div>` : '<p class="empty">医師のいる部隊がまだ登録されていません。</p>'}
        <label class="fld">一覧にないとき<input data-f="n" id="inp" placeholder="例 A病院 救急科 医師1名" autocomplete="off"></label><p class="vmsg" id="vmsg" role="alert"></p>`,
      foot: () => btn('saveInp', '入力したチームを派遣する', 'big'), go(n) { S.update(patchOf(`reqs/${id}`, { st: 'sent', team: n, ansAt: Date.now(), ansBy: [ROLES[me.role], me.name].filter(Boolean).join(' ') })); closeSheet(); toast(`${n} の派遣を伝えました`); },
      as(k, x) { const v = veh(x); if (v) this.go(v.name); }, save() { const n = has($('#inp').value); if (!n) return vmsg('チームの名前を入力してください。'); this.go(n); }
    });
  }
  let reqKnown = null;
  function reqAlert() {
    if (!me || me.role === 'hosp') return; const a = reqList();
    if (reqKnown) a.forEach(r => { const o = reqKnown[r.id]; if (o === r.st) return;
      const t = !o ? (can.hospital() && r.st === 'new' ? `医師要請　${r.no || ''}　${r.why}` : '') : isMyReq(r) && me.role === 'field' && r.st !== 'cancel' ? `医師要請：${RST[r.st]}${r.st === 'sent' ? `　${r.team}` : ''}` : can.hospital() && ['arrived', 'cancel'].includes(r.st) ? `医師要請：${RST[r.st]}　${r.no || ''}` : '';
      if (t) { toast(t); if (navigator.vibrate) navigator.vibrate([200, 100, 200]); } });
    if (S.state === 'local' || S.lastSync) reqKnown = Object.fromEntries(a.map(r => [r.id, r.st]));
  }
  const reqLine = r => `${hm(r.at)}　医師要請（${RST[r.st] || ''}${r.team ? `・${r.team}` : ''}）：${r.why}${r.org ? `（${r.org}）` : ''}`;

  // 救急隊へ伝える内容
  function orderText(g) {
    const t = g[0].tr, h = hosp(t.hospitalId) || {}, v = veh(t.vehicleId) || {};
    return [`【搬送指示】${v.name}`, `搬送先：${h.name}${h.eta ? `（約${h.eta}分）` : ''}${h.tel ? `　電話 ${h.tel}` : ''}`, ...g.map(p => `傷病者：${tagNo(p)}　区分${N(p.cat)}　${[p.name, ageT(p.age), sexT(p.sex)].filter(Boolean).join('・')}\n　場所：${lastR(p).place || '未記入'}\n　症状：${lastNote(p) || '記録なし'}`), '出発したら、搬送開始を報告してください。'].join('\n');
  }
  const pick = ids => String(ids).split(',').map(patient).filter(p => p && p.tr).map(p => Object.assign(p, { cat: T.catOf(p) }));
  function tellSheet(ids) {
    const g = pick(ids); if (!g.length) return; const t = g[0].tr, h = hosp(t.hospitalId) || {}, v = veh(t.vehicleId) || {}, text = orderText(g);
    openSheet({
      title: `${v.name} への伝達`,
      body: () => `<div class="order"><p><small>搬送先</small><b>${esc(h.name)}</b>${h.eta ? `約${esc(h.eta)}分` : ''}${h.tel ? `　${esc(h.tel)}` : ''}</p>${g.map(p => `<p><small>傷病者</small>${catChip(p.cat)} <b>${esc(tagNo(p))}</b>　${whoT(p)}<br>場所：${esc(lastR(p).place || '未記入')}<br><span class="mut">${esc(lastNote(p) || '記録なし')}</span></p>`).join('')}</div><button class="link" data-a="copyText">文章をコピー</button>${navigator.share ? '　<button class="link" data-a="shareText">ほかのアプリで送る</button>' : ''}<p class="hint">「伝達した」を押すと、この部隊名で参加しているスマホに搬送指示が表示され、搬送開始と病院到着を救急隊が入力できるようになります。</p>`,
      foot: () => btn('saveInp', t.toldAt ? 'もう一度伝達した' : '伝達した', 'pri big'),
      async copy() { try { await navigator.clipboard.writeText(text); vm(); } catch (e) { await ask(text, '閉じる', '戻る'); } function vm() { toast('コピーしました'); } },
      share() { navigator.share({ text }).catch(() => { }); },
      save() { const patch = {}, now = Date.now(); g.forEach(p => { patch[`patients/${p.id}/tr/toldAt`] = now; patch[`patients/${p.id}/tr/toldBy`] = me.name || ROLES[me.role]; }); S.update(patch); closeSheet(); toast('伝達を記録しました'); }
    });
  }
  const toHM = t => { const d = new Date(Number(t) || Date.now()); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const fromHM = v => { const m = String(v).match(/^(\d{1,2}):(\d{2})/); if (!m) return null; const d = new Date(); d.setHours(Number(m[1]), Number(m[2]), 0, 0); if (d.getTime() > Date.now() + 3600000) d.setDate(d.getDate() - 1); return d.getTime(); };
  // 搬送開始・病院到着の時刻を記録する
  function timeSheet(ids, st, fix) {
    const g = pick(ids); if (!g.length) return; const t = g[0].tr, v = veh(t.vehicleId) || {}, h = hosp(t.hospitalId) || {}, go = st === 'moving', now = Date.now();
    const w = go && !fix && me.role !== 'field' ? g.filter(p => bandNote(p)).map(p => `${tagNo(p)} は${bandNote(p)}です。`).concat(g.filter(review).map(p => `${tagNo(p)}：${review(p)}`), g.some(p => !p.tr.toldAt) ? ['伝達の記録がありません。'] : []) : [];
    openSheet({
      title: go ? '搬送開始' : '病院到着',
      body: () => `<p class="q s">${esc(v.name)} → ${esc(h.name)}</p>${w.map(x => `<p class="warn">${esc(x)}</p>`).join('')}<label class="fld">${go ? '搬送開始時刻' : '病院到着時刻'}<input id="inp" type="time" class="time" value="${toHM(fix ? t.departAt : now)}"></label><p class="hint">いまの時刻が入っています。違うときは直してください。</p>`,
      foot: () => btn('saveInp', 'この時刻で記録', 'pri big'),
      save() {
        const v0 = $('#inp').value, at = v0 === toHM(now) && !fix ? now : fromHM(v0); if (!at) return toast('時刻を入力してください');
        if (!go && at < Number(t.departAt) - 60000) return toast('搬送開始より前の時刻です');
        const patch = {}; g.forEach(p => { const b = `patients/${p.id}/tr`; patch[`${b}/status`] = st; patch[`${b}/${go ? 'departAt' : 'arriveAt'}`] = at; patch[`${b}/${go ? 'departBy' : 'arriveBy'}`] = me.role === 'field' ? me.unit : ROLES[me.role]; patch[`${b}/at`] = now; patch[`${b}/by`] = me.name || ROLES[me.role]; });
        // 同じ部隊が運ぶ人が全員着いたら、部隊は「病院」にいる
        if (!go && t.vehicleId && !T.living(S.data).some(p => (p.tr || {}).vehicleId === t.vehicleId && p.tr.status === 'moving' && !g.some(x => x.id === p.id))) patch[`vehicles/${t.vehicleId}/state`] = 'away';
        S.update(patch); if (!fix) ui.step = 'run'; closeSheet(); toast(`${go ? '搬送開始' : '病院到着'} ${toHM(at)} を記録しました`);
      }
    });
  }
  async function undoDepart(ids) { const g = pick(ids); if (!await ask('搬送開始の記録を取り消し、出発待ちに戻しますか？', '取り消す')) return; const patch = {}; g.forEach(p => { patch[`patients/${p.id}/tr/status`] = 'wait'; patch[`patients/${p.id}/tr/departAt`] = null; patch[`patients/${p.id}/tr/departBy`] = null; }); S.update(patch); ui.step = 'go'; render(); }
  // 自分の部隊への搬送指示（現場隊員の画面）
  function myOrders() {
    const T0 = T.living(S.data), mv = list(S.data.vehicles).find(v => v.name === me.unit && v.state !== 'left'); if (!mv) return '';
    const mine = T0.filter(p => p.tr && p.tr.vehicleId === mv.id && p.tr.toldAt && p.tr.status !== 'arrived');
    const qrB = id => S.db && hosp(id) ? btn('hqrShow', '病院にQRを見せる', '', did(id)) : '', last = T0.filter(p => p.tr && p.tr.vehicleId === mv.id && p.tr.status === 'arrived').sort((x, y) => Number(y.tr.arriveAt) - Number(x.tr.arriveAt))[0];
    const back = mv.state === 'away' ? `<section class="trip mine"><h3>病院待機中</h3><p class="when">次の搬送のために現場へ戻るときは、出発するときに押してください。出場中に戻ります。</p>${last ? qrB(last.tr.hospitalId) : ''}${btn('ret', '現場へ戻る（出場中にする）', 'pri big', did(mv.id))}</section>` : '';
    return back + groupOf(mine).map(g => {
      const t = g[0].tr, h = hosp(t.hospitalId) || {}, D = `data-ids="${esc(g.map(p => p.id).join(','))}"`, run = t.status === 'moving';
      return `<section class="trip mine"><small>${esc(me.unit)} への搬送指示　${hm(t.toldAt)}</small><h3>→ ${esc(h.name)}${h.eta ? `<small>　約${esc(h.eta)}分</small>` : ''}</h3>${g.map(p => pline(p)).join('')}${h.tel ? `<p class="when">${telLink(h.tel)}</p>` : ''}
        ${run ? `<p class="when">搬送開始 <b>${hm(t.departAt)}</b></p>${btn('time', '病院に到着した', 'pri big', `data-s="arrived" ${D}`)}${qrB(t.hospitalId)}<button class="link" data-a="time" data-s="moving" data-fix="1" ${D}>搬送開始時刻を直す</button>` : btn('time', '搬送を開始した', 'pri big', `data-s="moving" ${D}`)}</section>`;
    }).join('');
  }
  const telLink = t => { const n = String(t || '').normalize('NFKC').replace(/[^\d+#*]/g, ''); return n ? `<a class="btn tel" href="tel:${esc(n)}">電話 ${esc(t)}</a>` : ''; };

  /* ---------- 医療機関の画面 ---------- */
  function viewIncoming() {
    const h = hosp(me.hid);
    if (!h) return `<h1>受入</h1><p class="empty">${S.state === 'connecting' ? '読み込んでいます…' : S.state === 'offline' ? '通信できません。つながると表示します。' : '表示できる情報がありません。'}</p><p class="hint">しばらく待っても変わらないときは、共有が終わったか、QRが作り直されています。司令課か指揮隊に確かめてください。</p>`;
    const ps = T.living(S.data).filter(p => p.tr && p.tr.hospitalId === me.hid), st = k => sorted(ps.filter(p => (p.tr.status || 'wait') === k)), n = (a, c) => a.filter(p => p.cat === c).length;
    const eta = p => h.eta && p.tr.departAt ? hm(Number(p.tr.departAt) + Number(h.eta) * 60000) : '';
    const item = p => `<div class="trow">${pline(p, `<small class="inf">${esc(p.tr.status === 'arrived' ? `${hm(p.tr.arriveAt)} 到着` : p.tr.status === 'moving' ? `${hm(p.tr.departAt)} 搬送開始${eta(p) ? `・到着見込み ${eta(p)}` : ''}` : '出発前（変更の可能性あり）')}${vName(p) ? '　' + esc(vName(p)) : ''}</small>`)}<button class="chip pdf" data-a="pdf" ${did(p.id)}>PDF</button></div>`;
    const sec = (l, k, none) => { const a = st(k); return `<h2>${l}（${a.length}名）</h2>${a.map(item).join('') || `<p class="empty">${none}</p>`}`; };
    return `<h1>${esc(h.name)} への搬送</h1><table class="sum"><thead><tr><th></th><th scope="col">搬送予定</th><th scope="col">搬送中</th><th scope="col">到着</th><th scope="col">受入可</th></tr></thead><tbody>${['1', '2', '3'].map(c => `<tr><th scope="row">${catChip(c)}</th><td>${n(st('wait'), c)}</td><td class="big">${n(st('moving'), c)}</td><td>${n(st('arrived'), c)}</td><td>${T.capNum(h[T.CAP_KEY[c]])}</td></tr>`).join('')}</tbody></table>
      <div class="tools">${ps.length ? btn('pdfHosp', `${ps.length}名をまとめてPDF`, 'pri') : ''}</div>
      ${sec('搬送中', 'moving', '搬送中の傷病者はいません。')}${sec('搬送予定', 'wait', '搬送予定の傷病者はいません。')}${st('arrived').length ? sec('到着', 'arrived', '') : ''}`;
  }
  function viewWhole() { // 医療機関：災害全体。届くのは人数と、各病院の受入状況だけ
    const s = S.data.sum || {}, r = c => s['c' + c] || {}, K = ['1', '2', '3', '0'], F = [['総数', 'n'], ['未搬送', 'w'], ['搬送中', 'm'], ['病院到着', 'a']], tot = K.reduce((x, c) => x + T.capNum(r(c).n), 0), hs = Object.entries(S.data.hs || {}).map(([id, h]) => Object.assign({ id }, h)).sort((x, y) => (y.id === me.hid) - (x.id === me.hid) || String(x.name).localeCompare(y.name, 'ja'));
    return `<h1>災害全体</h1><section class="card"><h2 class="h2r">傷病者 <b class="tot">${tot}名</b></h2><table class="sum"><thead><tr><th></th>${F.map(f => `<th scope="col">${f[0]}</th>`).join('')}</tr></thead><tbody>${K.map(c => `<tr><th scope="row">${catChip(c)}</th>${F.map((f, i) => `<td class="${i ? '' : 'big'}">${T.capNum(r(c)[f[1]])}</td>`).join('')}</tr>`).join('')}</tbody></table></section>
      <section class="card"><h2>各医療機関の受入状況</h2><table class="sum hz"><thead><tr><th></th>${['1', '2', '3'].map(c => `<th scope="col">${catChip(c)}</th>`).join('')}</tr></thead><tbody>${hs.map(h => `<tr class="${h.id === me.hid ? 'me' : ''}"><th scope="row">${esc(h.name)}${h.id === me.hid ? '<small>自院</small>' : ''}</th>${h.status === 'open' ? hCells(h, c => { const x = h['c' + c] || {}; return `<b>${T.capNum(x.u)}</b><small>／${T.capNum(x.k)}</small>`; }) : `<td colspan="3" class="mut">${HST[h.status] || HST.check}</td>`}</tr>`).join('')}</tbody></table><p class="hint">左は搬送先に決まった人数（搬送中・到着を含む）、／の右は受入可の人数です。</p></section><p class="hint">ほかの病院へ運ばれる人の個人の情報は、この端末には届きません。</p>`;
  }

  /* ---------- 医療機関への共有 ----------
   * 病院ごとに、災害コードとは別の専用コード（hlink/病院ID）を作り、その病院へ運ぶ人の写しだけを rooms/専用コード に置く。
   * 病院には専用コードしか渡さないので、ほかの人の情報は病院の端末に届かない。写すのは指揮隊・司令課の端末と、変更した隊員の端末。 */
  const links = () => S.data.hlink || {}, mir = {}, mq = new Set(); let mt = null;
  function project(hid) {
    const h = hosp(hid); if (!h) return null; const all = T.living(S.data), o = { meta: { view: 'hosp', hid, name: (S.data.meta || {}).name || '訓練' }, hospitals: { [hid]: Object.assign({}, h, { neg: null, noMore: null, updatedBy: null }) }, patients: {}, vehicles: {}, sum: {}, hs: {} }, load = T.hospitalLoad(S.data);
    list(S.data.hospitals).forEach(x => { o.hs[x.id] = { name: x.name, status: x.status || 'check' }; if (x.status === 'open') ['1', '2', '3'].forEach(c => { o.hs[x.id]['c' + c] = { k: T.capNum(x[T.CAP_KEY[c]]), u: (load[x.id] || {})[c] || 0 }; }); }); // 病院名と人数だけ
    ['0', '1', '2', '3'].forEach(c => { const x = all.filter(p => p.cat === c); o.sum['c' + c] = { n: x.length, w: x.filter(p => !['moving', 'arrived'].includes((p.tr || {}).status)).length, m: x.filter(p => (p.tr || {}).status === 'moving').length, a: x.filter(p => (p.tr || {}).status === 'arrived').length }; });
    all.filter(p => p.tr && p.tr.hospitalId === hid).forEach(p => { o.patients[p.id] = S.data.patients[p.id]; const v = veh(p.tr.vehicleId); if (v) o.vehicles[p.tr.vehicleId] = { name: v.name, kind: v.kind || '' }; });
    return o;
  }
  const leaves = (o, p = '', out = {}) => { Object.entries(o || {}).forEach(([k, v]) => { if (v && typeof v === 'object') leaves(v, p + k + '/', out); else if (v !== null && v !== undefined) out[p + k] = v; }); return out; };
  function mirror(hid, force) { // 専用の場所を今の内容にそろえる。成功で true
    const tok = links()[hid]; if (!tok || !ROOM.test(tok) || tok === me.room) return Promise.resolve(true); if (S.state !== 'online') return Promise.resolve(false);
    const m = mir[tok] || (mir[tok] = {}), room = S.room, db = S.db, ru = `${db}/rooms/${tok}.json`, pu = id => `${db}/photos/${tok}${id ? '/' + id : ''}.json`;
    if (m.busy) { m.again = true; return m.busy; }
    const want = project(hid), key = JSON.stringify(want); if (!force && m.ok === key) return Promise.resolve(true);
    const call = async (u, method, body) => { if (S.room !== room) throw new Error('left'); const c = new AbortController(), t = setTimeout(() => c.abort(), 20000); try { const r = await fetch(u, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, cache: 'no-store', signal: c.signal }); if (!r.ok) throw new Error(String(r.status)); return r; } finally { clearTimeout(t); } };
    m.busy = (async () => {
      try {
        const have = await (await call(ru, 'GET')).json() || {}, pc = have.pc || {};
        if (!want) { // 病院が消された・記録を全消去した
          await call(pu(), 'DELETE'); if (Object.keys(have).length) await call(ru + '?print=silent', 'PATCH', Object.fromEntries(Object.keys(have).map(k => [k, null])));
          if (links()[hid] === tok) S.update({ [`hlink/${hid}`]: null, [`hseen/${hid}`]: null }); return true;
        }
        const seen = have.seen; delete have.seen; if (seen && links()[hid] === tok && ((S.data.hseen || {})[hid] || {}).o !== seen) { S.update({ [`hseen/${hid}/o`]: seen }); if (can.hospital()) toast(`${want.hospitals[hid].name} が専用リンクを開きました`); if (sh && sh.hq) drawSheet(); }
        delete have.pc; const w = leaves(want), o = leaves(have), patch = {};
        Object.keys(w).forEach(k => { if (w[k] !== o[k]) patch[k] = w[k]; });
        const add = Object.keys(patch); Object.keys(o).forEach(k => { if (!(k in w) && !add.some(x => x.startsWith(k + '/') || k.startsWith(x + '/'))) patch[k] = null; });
        if (Object.keys(patch).length) await call(ru + '?print=silent', 'PATCH', patch);
        const ids = new Set(Object.values(want.patients).flatMap(p => photosOf(p).map(x => x.id))); let miss = 0;
        for (const id of Object.keys(pc)) if (!ids.has(id)) { await call(pu(id), 'DELETE'); await call(ru + '?print=silent', 'PATCH', { [`pc/${id}`]: null }); }
        for (const id of ids) if (!pc[id]) { const d = await PH.get(id); if (!d) { miss++; continue; } await call(pu(id) + '?print=silent', 'PUT', d); await call(ru + '?print=silent', 'PATCH', { [`pc/${id}`]: 1 }); }
        m.ok = miss ? null : key; return !miss;
      } catch (e) { m.ok = null; return false; } finally { m.busy = null; if (m.again) { m.again = false; mirrorSoon([hid]); } }
    })();
    return m.busy;
  }
  function mirrorSoon(hids, ms = 600) {
    hids.forEach(x => { if (links()[x]) mq.add(x); }); if (!mq.size || mt) return;
    mt = setTimeout(async () => { mt = null; if (!me || me.role === 'hosp') return mq.clear(); const a = [...mq]; mq.clear(); const ng = []; for (const x of a) if (!await mirror(x)) ng.push(x); if (ng.length) mirrorSoon(ng, 6000); }, ms);
  }
  const up0 = S.update; S.update = patch => { // 隊員の端末は、自分が変えた人の搬送先だけを写す
    const f = () => me && me.role === 'field' ? Object.keys(patch).map(k => (/^patients\/([^/]+)/.exec(k) || [])[1]).filter(Boolean).map(id => ((reg(id) || {}).tr || {}).hospitalId).filter(Boolean) : [], b = f(); up0(patch); mirrorSoon([...new Set(b.concat(f()))]);
  };
  setInterval(() => { if (me && can.hospital() && S.state === 'online') Object.keys(links()).forEach(x => mirror(x, true)); }, 30000); // 取りこぼしを直す
  const hstat = hid => { const s = (S.data.hseen || {})[hid] || {}; return s.o ? `✓ 病院が開いた ${hm(s.o)}` : s.m ? `メール作成 ${hm(s.m)}・まだ開いていない` : links()[hid] ? '作成済み・まだ開いていない' : 'まだ作っていません'; };
  function hqrList() {
    const hs = () => list(S.data.hospitals).sort((x, y) => String(x.name).localeCompare(y.name, 'ja'));
    openSheet({ title: '医療機関用のQR・リンク', hq: true, body: () => `<p>QRとリンクは<b>病院ごとに違います</b>。渡す病院を選んでください。</p>${hs().length ? `<div class="picks">${hs().map(h => `<button class="pick" data-a="hqr" ${did(h.id)}><b>${esc(h.name)}</b><i>${esc(hstat(h.id))}</i></button>`).join('')}</div>` : '<p class="empty">先に「病院」の画面で病院を登録してください。</p>'}` });
  }
  function hLink(hid) { if (!links()[hid]) { S.update({ [`hlink/${hid}`]: makeCode() }); mirrorSoon([hid], 50); } return link(links()[hid]); }
  function mailTo(h, u) { // 傷病者の情報は書かない。件名と本文を入れてメールの画面を開くだけで、送るのは人
    const n = (S.data.meta || {}).name || '訓練', body = [`${h.name} ご担当者様`, '', `「${n}」で貴院へ搬送する傷病者の情報を、次のリンクからご覧いただけます。`, '（訓練・試験用です。架空の情報だけを扱います）', '', u, '', '1. リンクを開き、「参加する」を押してください。スマートフォンでもパソコンでも開けます。', '2. 搬送先が貴院に決まると、「受入」に自動で表示されます。画面は開いたままにしてください。', '', 'このリンクは貴院専用です。リンクを知っている人は誰でも見られるため、院外へ転送しないでください。', '開けないとき、心当たりがないときは、司令課または指揮隊へお電話ください。', '', [CFG.orgName === '訓練用' ? '' : CFG.orgName, ROLES[me.role], me.name].filter(Boolean).join('　')].join('\r\n');
    return `mailto:${badMail(h.mail) || !has(h.mail) ? '' : encodeURIComponent(has(h.mail)).replace(/%40/g, '@')}?subject=${encodeURIComponent(`【訓練】${n}　${h.name} 専用リンク`)}&body=${encodeURIComponent(body)}`;
  }
  function hqr(hid) {
    const h = hosp(hid); if (!h) return; const u = hLink(hid);
    openSheet({ title: `${h.name} 専用のQR・リンク`, hq: true, body: () => `<p><b>${esc(h.name)} だけに渡してください。</b>この病院へ運ぶ人の情報と、災害全体の人数、各病院の受入状況（人数）が届きます。</p><p class="who">${esc(hstat(hid))}</p>
      <a class="btn pri big mail" href="${esc(mailTo(h, u))}" data-a="hmail" ${did(hid)}>メールで送る</a><p class="hint">${has(h.mail) ? `宛先：<b>${esc(h.mail)}</b>` : '宛先が未登録です。メールの画面で入力するか、「病院」の画面で登録してください。'}　文面の入ったメールが開きます。宛先を確かめて送ってください。</p>
      <div class="qr">${qrSvg(u, 12)}</div>${btn('copyH', 'リンクをコピー', '', did(hid))} ${btn('hqrNew', 'QRを作り直す', '', did(hid))}<p class="hint">間違った相手に渡したときは、作り直すと前のQRとリンクは使えなくなります。</p><p class="warn">ログインがないため、QRやリンクを知った人は誰でも見られます。架空の情報だけで使ってください。</p>` });
  }
  function hqrShow(hid) { // 救急隊が病院で見せる
    const h = hosp(hid); if (!h) return; if (!links()[hid] && S.state !== 'online') return toast('圏外のため、QRを作れません。つながる場所で開いてください'); const u = hLink(hid);
    openSheet({ title: `${h.name} の方へ`, body: () => `<div class="qr big">${qrSvg(u, 14)}</div><p><b>スマホのカメラで読み、「参加する」を押してください。</b>この病院へ運ばれる人の情報が見られます。</p><p class="warn">見せる前に、<b>${esc(h.name)}</b> の職員か確かめてください。写真に撮られたQRも、そのまま使えます。</p>` });
  }
  async function hqrNew(hid) {
    if (!await ask('前のQRで見ている人は、見られなくなります。新しいQRを病院に渡し直してください。', '作り直す')) return; const old = links()[hid];
    if (S.state !== 'online') return toast('圏外では作り直せません');
    S.update({ [`hlink/${hid}`]: makeCode(), [`hold/${old}`]: Date.now(), [`hseen/${hid}`]: null }); await wipeOld(); mirrorSoon([hid], 50); hqr(hid);
    toast((S.data.hold || {})[old] ? '前のQRの停止に失敗しました。つながると自動でやり直します' : '前のQRを使えなくしました');
  }
  async function wipeOld() { // 使わなくなった専用の場所を消す
    for (const tok of Object.keys(S.data.hold || {})) {
      if (!ROOM.test(tok) || tok === me.room) continue; if (mir[tok] && mir[tok].busy) await mir[tok].busy;
      try {
        const ru = `${S.db}/rooms/${tok}.json`, g = await fetch(ru, { cache: 'no-store' }); if (!g.ok) throw new Error('x'); const d = await g.json() || {}, p = await fetch(`${S.db}/photos/${tok}.json`, { method: 'DELETE' }); if (!p.ok) throw new Error('x');
        if (Object.keys(d).length) { const r = await fetch(ru + '?print=silent', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(Object.keys(d).map(k => [k, null]))) }); if (!r.ok) throw new Error('x'); }
        if (Date.now() - S.data.hold[tok] > 90000) S.update({ [`hold/${tok}`]: null }); else delete S.data.hold[tok];
      } catch (e) { /* 次の機会に消す */ }
    }
  }
  setInterval(() => { if (me && can.hospital() && S.state === 'online' && S.data.hold) wipeOld(); }, 45000);


  /* ---------- PDF出力 ---------- */
  function recordOf(p) {
    const tags = T.splitTags(p), cur = tags[tags.length - 1], rs = T.byEntry(p).filter(x => x.cat), L = rs[rs.length - 1] || {}, t = p.tr || {}, uniq = (k, n = 4) => [...new Set(cur.map(x => x[k]).filter(Boolean))].slice(-n), dt = x => { const d = new Date(Number(x)); return `${d.getMonth() + 1}月${d.getDate()}日 ${d.getHours()}時${pad(d.getMinutes())}分`; }, fj = f => [].concat(f || []).join('、'), o = x => x ? `（${x}）` : '';
    const notes = list(p.notes).sort((a, b) => a.at - b.at), inj = Object.fromEntries(B.entries(p).map(([k, v]) => [k, B.text(k, v)]));
    return {
      no: tagNo(p), num: p.band ? String(Number(numOf(T.bandState(p).code))) : `仮${p.no}`, old: oldBands(p), unit: curUnit(p) || '', org: CFG.orgName || '', incident: (S.data.meta || {}).name || '訓練', printed: localDT(Date.now()).replace('T', ' '), cat: p.cat || T.catOf(p), flag: [bandNote(p), review(p)].filter(Boolean).join('／'),
      name: p.name || '', age: p.age || '', ageT: ageT(p.age), sexT: sexT(p.sex), addr: p.addr || '', tel: p.tel || '', times: cur.filter(x => x.at).slice(-3).map(x => dt(x.at)), bys: uniq('by', 3), places: uniq('place', 2), orgs: uniq('org', 3), qual: L.qual, passed: cur.map(x => x.cat).filter(Boolean),
      rescue: p.rescue, rescuePlace: p.rescuePlace || '', rescueTeam: p.rescueTeam || '', rescueKind: p.rescueKind, carrier: vName(p), hospital: hName(p), status: ST[t.status] || ST.wait, decided: t.hospitalId ? hm(t.hospAt) : '', told: hm(t.toldAt), depart: hm(t.departAt), arrive: hm(t.arriveAt),
      lines: cur.filter(x => x.findings).map(x => `${x.method === '直接' ? '' : x.method + '：'}${fj(x.findings)}${o(x.org)}`).concat(notes.map(x => x.text + o(x.org)), Object.values(inj)),
      rounds: rs.map(x => ({ cat: x.cat, time: `${dt(x.at)}`, method: x.method === '直接' ? '直接選択' : x.method + '法', findings: fj(x.findings), who: [x.org, x.by, x.qual, x.place].filter(Boolean).join('・') })),
      attach: list(p.attach).sort((a, b) => a.seq - b.seq).map(x => `${x.from}→${x.to}（${hm(x.at)}）`), notes: reqList().filter(r => r.pid === p.id && r.st !== 'cancel').map(reqLine).concat(notes.map(x => `${hm(x.at)}　${x.text}${o(x.org)}`)), inj, photos: photosOf(p).map(x => ({ id: x.id, cap: photoCap(x) }))
    };
  }
  let making = false;
  async function makePdf(ps, name) {
    if (making) return toast('PDFを作成中です'); if (!ps.length) return toast('出力する傷病者がいません');
    if (ps.length > 30 && !await ask(`${ps.length}名分を出力します。時間がかかることがあります。`, '出力する')) return;
    making = true;
    try {
      toast('PDFを作成しています…'); const { blob, miss } = await window.Report.make(ps.map(recordOf), name, `${(S.data.meta || {}).name || '訓練'}　訓練・試験用`, i => { if (ps.length > 1) toast(`PDFを作成しています… ${i}／${ps.length}名`); });
      const file = `${name}_${localDT(Date.now()).replace(/[-T:]/g, '')}.pdf`, f = new File([blob], file, { type: 'application/pdf' }), url = URL.createObjectURL(blob), can2 = navigator.canShare && navigator.canShare({ files: [f] });
      openSheet({
        title: 'PDFができました', body: () => `<p><b>${esc(file)}</b><br><span class="mut">${ps.length}名・${Math.max(0.1, blob.size / 1048576).toFixed(1)}MB</span></p>${miss ? `<p class="warn">写真${miss}枚は、まだ届いていないため入っていません。</p>` : ''}<p>1人につき2ページです。<b>両面印刷（長辺とじ）</b>で、1人1枚になります。</p><p class="hint">傷病者の情報が入っています。保存先と送り先に注意してください。</p>`,
        foot: () => `<a class="btn pri big center" href="${url}" download="${esc(file)}">保存する</a>${can2 ? btn('shareText', '共有・ほかのアプリで開く', 'big') : ''}`, share() { navigator.share({ files: [f] }).catch(() => { }); }, onClose() { setTimeout(() => URL.revokeObjectURL(url), 60000); }
      });
    } catch (e) { toast('PDFを作成できませんでした。もう一度お試しください'); } finally { making = false; }
  }

  /* ---------- 連絡先一覧 ---------- */
  const CK = ['病院', '消防', '医療チーム', '行政・警察', 'その他'];
  const telNum = t => String(t || '').normalize('NFKC').replace(/[^\d+#*]/g, '');
  function allContacts() {
    return list(S.data.contacts).concat(list(S.data.hospitals).filter(h => h.tel).map(h => ({ name: h.name, kana: h.kana, kind: '病院', tel: h.tel, src: '病院一覧より' })), list(S.data.vehicles).filter(v => v.tel && v.state !== 'left').map(v => ({ name: v.name, kind: ['DMAT', 'YMAT', 'ドクターカー'].includes(v.kind) ? '医療チーム' : '消防', tel: v.tel, src: '部隊より' })), list(S.data.roster).filter(r => r.tel && !list(S.data.vehicles).some(v => v.name === r.name && v.tel && v.state !== 'left')).map(r => ({ name: r.name, kana: r.kana, kind: '消防', tel: r.tel, src: '救急隊の名簿より' })));
  }
  function clist() {
    const all = allContacts(), a = all.filter(c => T.hit(ui.cq, [c.name, c.kana, c.person, c.note, c.tel, c.kind]));
    if (!all.length) return '<p class="empty">連絡先はまだありません。病院や部隊に電話を入れると、ここにも自動で出ます。</p>';
    return CK.map(k => { const g = a.filter(c => (CK.includes(c.kind) ? c.kind : 'その他') === k); return g.length ? `<h2>${k}</h2><ul class="cts">${g.map(c => `<li><a class="call" href="tel:${esc(telNum(c.tel))}"><span><b>${esc(c.name)}</b><small>${esc([c.person, c.note, c.src].filter(Boolean).join('・'))}</small></span><i>電話する<br><b>${esc(c.tel)}</b></i></a>${c.id && me.role !== 'hosp' ? `<button class="chip dt" data-a="contact" ${did(c.id)}>変更</button>` : ''}</li>`).join('')}</ul>` : ''; }).join('') || '<p class="empty">見つかりません。言葉を短くするか、よみがなで探してください。</p>';
  }
  function viewContacts() {
    const n = me.role === 'hosp' ? 0 : missing('c').length;
    return `<h1>連絡先一覧</h1><div class="tools"><input id="cq" type="search" placeholder="名前・よみがな・番号で探す" value="${esc(ui.cq || '')}" aria-label="連絡先を探す">${me.role === 'hosp' ? '' : btn('contact', '＋ 連絡先を追加', 'pri')}${n ? `<button class="chip" data-a="fromMaster" data-t="c">事前登録から追加（${n}件）</button>` : ''}</div>${can.hospital() ? `<details><summary>ファイルでまとめて登録</summary>${dropBox()}</details>` : ''}<p class="mut">名前を押すと、電話の画面が開きます。</p><div id="clist">${clist()}</div>
      <p class="hint">参加している全員が見られます。追加・変更は、医療機関以外の全員ができます。個人の携帯番号は入れず、機関の番号か訓練用の番号を使ってください。</p>`;
  }
  const cFields = [{ k: 'kind', l: '種類', t: 'opts', o: CK.map(k => [k, k]) }, { k: 'name', l: '名前（機関・部署）', ph: '例 A病院 救急外来' }, { k: 'kana', l: 'よみがな（検索用・省略可）', ph: '例 えーびょういん' }, { k: 'tel', l: '電話', m: 'tel' }, { k: 'person', l: '担当', ph: '例 当直医師' }, { k: 'note', l: '備考' }];
  const cCheck = v => !has(v.name) ? '名前を入力してください。' : !telNum(v.tel) ? '電話番号を入力してください。' : '';
  function contactSheet(id) {
    const c = id ? (S.data.contacts || {})[id] || {} : { kind: '病院' };
    formSheet(id ? '連絡先の変更' : '連絡先を追加', cFields, c, v => {
      const e = cCheck(v); if (e) return e; S.update(patchOf(`contacts/${id || uid('c')}`, { kind: v.kind, name: has(v.name), kana: has(v.kana), tel: has(v.tel), person: v.person, note: v.note }));
    }, id && (() => delRes('contacts', null, id, c.name)));
  }

  /* ---------- 病院・救急隊・連絡先の事前登録（この端末に保存） ---------- t: h=搬送先の病院 / c=連絡先 / a=救急隊（名前は「横浜A」の形） */
  const COL = { h: 'hospitals', c: 'contacts', a: 'roster' }, KIND = { h: '搬送先の病院', a: '救急隊', c: '連絡先' };
  const master = () => { let m = ls.get('tri:master', null); if (!m) { m = ls.get('tri:contacts', []).map(c => Object.assign({ t: 'c', id: uid('m') }, c)); if (m.length) ls.set('tri:master', m); } return m; };
  const setMaster = m => { const x = ls.set('tri:master', m); if (!x) toast('保存できません。端末の空き容量を確認してください'); return x; };
  const sameM = (x, y) => T.norm(x.name) === T.norm(y.name);
  const missing = t => { const now = list(S.data[COL[t]]); return master().filter(x => x.t === t && !now.some(y => sameM(x, y))); };
  function masterPatch(a) { // 事前登録 → 災害の記録。受入人数は当日に聞くので「確認中」で入れる
    const patch = {}, now = Date.now(); a.forEach(x => Object.assign(patch, x.t === 'h' ? patchOf(`hospitals/${uid('h')}`, { name: x.name, kana: x.kana, tel: x.tel, mail: x.mail, heli: x.heli, note: x.note, status: 'check', r: 0, y: 0, g: 0, updatedAt: now, updatedBy: '事前登録' }) : x.t === 'a' ? patchOf(`roster/a${clean(x.name)}`, { name: x.name, kana: x.kana, tel: x.tel, note: x.note }) : patchOf(`contacts/${uid('c')}`, { kind: x.kind, name: x.name, kana: x.kana, tel: x.tel, person: x.person, note: x.note }))); return patch;
  }
  function viewMaster() {
    const m = master().sort((x, y) => String(x.kana || x.name).localeCompare(y.kana || y.name, 'ja')), row = x => `<li><button class="mrow" data-a="mEdit" ${did(x.id)}><b>${esc(x.name)}</b><small>${esc([x.tel, x.mail, x.person, x.t === 'h' && x.heli ? 'ヘリ可' : '', x.note].filter(Boolean).join('・'))}</small></button></li>`, sec = (t, l, add) => { const a = m.filter(x => x.t === t); return `<h2>${l}（${a.length}件）</h2>${btn('mEdit', add, 'pri', `data-t="${t}"`)}${a.length ? `<ul class="cts">${a.map(row).join('')}</ul>` : ''}`; };
    return `<div class="detail"><button class="link" data-a="masterClose">← 戻る</button><h1>病院・救急隊・連絡先の事前登録</h1><p>この端末に保存し、<b>この端末で災害を「新しく作る」と、参加した全員に共有されます。</b>災害が始まった後は、指揮隊・司令課が「連絡先」か「病院交渉（司令課は病院）」の画面にファイルを置くと、全員に共有できます。</p>
      ${sec('h', '搬送先の病院', '＋ 病院を登録')}<p class="hint">受入れ人数と所要時間は当日変わるため、災害を作った後に「病院」の画面で入れます。それまでは「未回答」と表示されます。</p>${sec('a', '救急隊', '＋ 救急隊を登録')}<p class="hint">隊員が参加するとき、ここに入れた名前から選べます。登録しただけでは出場中に数えません。</p>${sec('c', '連絡先', '＋ 連絡先を登録')}
      <section class="card"><h3>ファイルでまとめて登録</h3>${dropBox()}<p>${btn('mExport', m.length ? 'CSVに書き出す' : 'ひな型（CSV）を書き出す')}</p><p class="hint">同じ名前のものは、読み込んだ内容で上書きします。</p></section></div>`;
  }
  function mEdit(id, t0) {
    const x = master().find(y => y.id === id) || { t: t0, kind: '病院', heli: '' }, H = x.t === 'h';
    if (x.t === 'a') return ambEdit(id, x);
    formSheet(id ? '事前登録の変更' : H ? '病院を登録' : '連絡先を登録', H ? [{ k: 'name', l: '病院名' }, { k: 'kana', l: 'よみがな（検索用・省略可）' }, { k: 'tel', l: '電話', m: 'tel' }, { k: 'mail', l: 'メール（専用リンクの送り先）', m: 'email' }, { k: 'heli', l: 'ヘリの離着陸', t: 'opts', o: [['1', '可'], ['', '不可・未確認']] }, { k: 'note', l: '備考', ph: '例 熱傷対応可' }] : cFields, x, v => {
      const e = H ? (!has(v.name) ? '病院名を入力してください。' : badMail(v.mail) ? 'メールアドレスを確かめてください。' : '') : cCheck(v); if (e) return e; const m = master(), n = { id: id || uid('m'), t: x.t, name: has(v.name), kana: has(v.kana), tel: has(v.tel), note: has(v.note) };
      if (m.some(y => y.id !== id && y.t === n.t && sameM(y, n))) return '同じ名前が登録されています。'; Object.assign(n, H ? { heli: v.heli || '', mail: has(v.mail) } : { kind: v.kind, person: has(v.person) }); if (!setMaster(m.filter(y => y.id !== id).concat(n))) return '保存できませんでした。';
    }, id && (async () => { if (!await ask(`${x.name} を事前登録から削除しますか？\n使用中の災害の記録からは消えません。`, '削除する')) return false; return setMaster(master().filter(y => y.id !== id)); }));
  }
  const ambNames = s => [...new Set(String(s || '').split(/[、,，\n\t 　]+/).map(n => makeUnit(n, 'A').unit).filter(Boolean))];
  function ambEdit(id, x) { // 新しく登録するときは、いくつもまとめて入れられる
    formSheet(id ? '救急隊の変更' : '救急隊を登録', [{ k: 'name', l: id ? '隊の名前' : '隊の名前（「、」で区切ると、まとめて登録できます）', ph: id ? '例 横浜' : '例 横浜、中、南、保土ケ谷' }, ...(id ? [{ k: 'kana', l: 'よみがな（並び順・検索用・省略可）' }, { k: 'tel', l: '電話（省略可）', m: 'tel' }, { k: 'note', l: '備考' }] : [])], x, v => {
      const ns = ambNames(v.name), m = master(), has1 = n => m.some(y => y.t === 'a' && y.id !== id && sameM(y, { name: n })); if (!ns.length) return '隊の名前を入力してください。';
      if (id) { if (ns.length > 1) return '隊の名前は1つだけ入れてください。'; if (has1(ns[0])) return '同じ名前が登録されています。'; if (!setMaster(m.filter(y => y.id !== id).concat({ id, t: 'a', name: ns[0], kana: has(v.kana), tel: has(v.tel), note: has(v.note) }))) return '保存できませんでした。'; return; }
      const add = ns.filter(n => !has1(n)); if (!add.length) return 'すべて登録済みです。'; if (!setMaster(m.concat(add.map(name => ({ id: uid('m'), t: 'a', name, kana: '', tel: '', note: '' }))))) return '保存できませんでした。'; toast(`${add.length}隊を登録しました`);
    }, id && (async () => { if (!await ask(`${x.name} を事前登録から削除しますか？`, '削除する')) return false; return setMaster(master().filter(y => y.id !== id)); }), id ? null : 'plain');
  }
  const MH = ['種類', '名前', 'よみがな', '電話', '担当', 'ヘリ', '備考', 'メール'];
  function mExport() {
    const m = master(), rows = m.map(x => [x.t === 'h' ? '搬送先病院' : x.t === 'a' ? '救急隊' : x.kind, x.name, x.kana, x.tel, x.person, x.heli ? '可' : '', x.note, x.mail]);
    saveCsv([MH, ...(rows.length ? rows : [['搬送先病院', '例）A病院', 'えーびょういん', '045-000-0000', '', '可', '熱傷対応可', 'kyukyu@example.jp'], ['救急隊', '例）横浜', 'よこはま', '', '', '', ''], ['行政・警察', '例）危機管理室', 'ききかんりしつ', '045-000-0001', '当直', '', '「例）」で始まる行は読み込みません']])], '病院・連絡先_事前登録.csv');
  }
  /* 登録用ファイル（Excel・CSV）の読み込み。Excelは中身（zip＋XML）を直接読む */
  async function unzip(buf, want) {
    const d = new DataView(buf), u = new Uint8Array(buf), out = {}; let e = buf.byteLength - 22; while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('zip');
    let p = d.getUint32(e + 16, true);
    for (let n = d.getUint16(e + 10, true); n > 0; n--) {
      if (d.getUint32(p, true) !== 0x02014b50) throw new Error('zip'); const m = d.getUint16(p + 10, true), size = d.getUint32(p + 20, true), full = d.getUint32(p + 24, true), nl = d.getUint16(p + 28, true), o = d.getUint32(p + 42, true), name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl));
      if (want.test(name)) {
        if (full > 2e7) throw new Error('size'); const st = o + 30 + d.getUint16(o + 26, true) + d.getUint16(o + 28, true), raw = u.slice(st, st + size);
        out[name] = m === 0 ? new TextDecoder().decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
      }
      p += 46 + nl + d.getUint16(p + 30, true) + d.getUint16(p + 32, true);
    }
    return out;
  }
  async function readXlsx(buf) {
    const f = await unzip(buf, /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/), X = t => new DOMParser().parseFromString(t || '<x/>', 'application/xml'), all = (n, t) => [...n.getElementsByTagNameNS('*', t)];
    const text = n => all(n, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join(''), ss = all(X(f['xl/sharedStrings.xml']), 'si').map(text), rel = Object.fromEntries(all(X(f['xl/_rels/workbook.xml.rels']), 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target').replace(/^\/?(xl\/)?/, 'xl/')])); // rPh はExcelが付けるふりがな
    return all(X(f['xl/workbook.xml']), 'sheet').map(s => all(X(f[rel[s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id')]]), 'row').map(r => {
      const out = []; all(r, 'c').forEach(c => { const l = (c.getAttribute('r') || '').replace(/\d/g, ''), k = l ? [...l].reduce((x, y) => x * 26 + y.charCodeAt(0) - 64, 0) - 1 : out.length, t = c.getAttribute('t'), v = (all(c, 'v')[0] || {}).textContent || ''; if (k < 60) out[k] = (t === 's' ? ss[Number(v)] || '' : t === 'inlineStr' ? text(c) : v && !t && isFinite(v) ? String(Number(v)) : v).trim(); });
      return Array.from(out, x => x || '');
    }));
  }
  async function readEntries(file) { // → { items, bad }。見出し（種類・名前）のある行から下を読む
    if (file.size > 5e6) throw new Error('size');
    const buf = await file.arrayBuffer(), b = new Uint8Array(buf); let sheets;
    if (b[0] === 0x50 && b[1] === 0x4b) sheets = await readXlsx(buf);
    else { let s; try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { s = new TextDecoder('shift_jis').decode(buf); } sheets = [T.parseCsv(s)]; } // Excelの既定のCSVにも対応
    const isH = r => r.includes('種類') && r.includes('名前'), rows = sheets.find(x => x.some(isH)); if (!rows) return null;
    const h = rows.findIndex(isH), ix = MH.map(k => rows[h].indexOf(k)), items = []; let bad = 0;
    rows.slice(h + 1).forEach(r => {
      const g = i => ix[i] < 0 ? '' : has(r[ix[i]]).slice(0, 200), t = /^(搬送先病院|搬送先)$/.test(g(0)) ? 'h' : g(0) === '救急隊' ? 'a' : 'c', x = { t, name: g(1), kana: g(2), tel: T.fixTel(g(3)), note: g(6) }; if (/^例[）)]/.test(x.name) || !r.some((v, i) => i !== ix[0] && has(v))) return;
      if (t === 'a') x.name = makeUnit(x.name, 'A').unit;
      if (!x.name || (t === 'c' && !telNum(x.tel))) { bad++; return; }
      Object.assign(x, t === 'h' ? { heli: /^(可|1|○|〇)$/.test(g(5)) ? '1' : '', mail: badMail(g(7)) ? '' : g(7) } : t === 'a' ? {} : { kind: CK.includes(g(0)) ? g(0) : 'その他', person: g(4) }); const i = items.findIndex(y => y.t === t && sameM(y, x)); if (i < 0) items.push(x); else items[i] = x;
    });
    return { items, bad };
  }
  const skipT = n => n ? `名前か電話のない${n}行は除きます。` : '';
  async function takeFile(file) {
    if (me && !ui.master && !can.hospital()) return toast('ファイルでの登録は、指揮隊・司令課が行います');
    let r; try { r = await readEntries(file); } catch (e) { r = null; }
    if (!r || !r.items.length) return ask(r ? `登録できる行がありませんでした。${skipT(r.bad)}` : '読み込めませんでした。「種類」「名前」の見出しがあるExcel（.xlsx）かCSVを使ってください。パスワード付きのExcelは読めません。', '閉じる', '戻る');
    if (me && !ui.master) return shareSheet(r);
    const m = master(); r.items.forEach(x => { const i = m.findIndex(y => y.t === x.t && sameM(y, x)); x.id = i < 0 ? uid('m') : m[i].id; if (i < 0) m.push(x); else m[i] = x; });
    if (!setMaster(m)) return; if (sh) closeSheet(); render(); toast(`${r.items.length}件をこの端末に登録しました。${skipT(r.bad)}`);
  }
  function shareSheet({ items, bad }) { // 使用中の災害へ入れ、全員に共有する。受入人数・受入状況は変えない
    const keys = x => x.t === 'h' ? ['tel', 'mail', 'kana', 'heli', 'note'] : x.t === 'a' ? ['tel', 'kana', 'note'] : ['tel', 'kana', 'kind', 'person', 'note'], old = x => list(S.data[COL[x.t]]).find(y => sameM(y, x));
    const st = x => { const o = old(x); return !o ? '追加' : keys(x).some(k => x[k] && x[k] !== (o[k] || '')) ? '変更' : ''; }, plan = () => items.map(x => ({ x, s: st(x) })), n = plan().filter(p => p.s).length;
    openSheet({
      title: 'ファイルから登録', body: () => `<p>${n ? `<b>${n}件</b>を登録し、<b>参加している全員のスマホに共有</b>します。` : 'すべて登録済みです。'}${skipT(bad)}</p>${Object.entries(KIND).map(([t, l]) => { const a = plan().filter(p => p.x.t === t); return a.length ? `<h3>${l}（${a.length}件）</h3><ul class="imp">${a.map(p => `<li><b>${esc(p.x.name)}</b><small>${esc(p.x.tel)}</small><i class="${p.s === '変更' ? 'c' : p.s ? 'a' : ''}">${p.s || '登録済み'}</i></li>`).join('')}</ul>` : ''; }).join('')}<p class="hint">「変更」は、同じ名前の電話や備考をファイルの内容に直します。病院の受入人数は変わりません。</p>`,
      foot: () => n ? btn('saveInp', `${n}件を登録して共有する`, 'pri big') : '',
      save() {
        const patch = {}; plan().filter(p => p.s).forEach(({ x, s }) => { if (s === '追加') Object.assign(patch, masterPatch([x])); else { const o = old(x); keys(x).forEach(k => { if (x[k] && x[k] !== (o[k] || '')) patch[`${COL[x.t]}/${o.id}/${k}`] = x[k]; }); } });
        S.update(patch); closeSheet(); toast(`${n}件を登録しました。${S.db && S.state !== 'online' ? 'つながると全員に共有されます' : '全員に共有されます'}`);
      }
    });
  }
  const dropBox = () => `<label class="drop"><b>登録用ファイル（Excel・CSV）をここに置く</b><span>または、ここを押して選ぶ</span><input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-mcsv hidden></label>`;
  function fromMaster(t) {
    const a = missing(t), on = new Set(a.map(x => x.id));
    openSheet({ title: '事前登録から追加', body: () => `<div class="checks two">${a.map((x, i) => `<button class="chk ${on.has(x.id) ? 'on' : ''}" aria-pressed="${on.has(x.id)}" data-a="regChk" data-i="${i}">${esc(x.name)}</button>`).join('')}</div>`, foot: () => btn('saveInp', `${on.size}件を追加する`, 'pri big', on.size ? '' : 'disabled'),
      chk(i) { const k = a[i].id; if (on.has(k)) on.delete(k); else on.add(k); drawSheet(); }, save() { S.update(masterPatch(a.filter(x => on.has(x.id)))); closeSheet(); toast(`${on.size}件を追加しました`); } });
  }
  function toMaster() {
    const m = master(); let n = 0; const put = (t, x) => { const i = m.findIndex(y => y.t === t && sameM(y, x)); Object.assign(x, { t, id: i < 0 ? uid('m') : m[i].id }); if (i < 0) m.push(x); else m[i] = Object.assign({}, m[i], Object.fromEntries(Object.entries(x).filter(([, v]) => v))); n++; };
    list(S.data.hospitals).forEach(h => put('h', { name: h.name, kana: h.kana || '', tel: h.tel || '', mail: h.mail || '', heli: h.heli || '', note: h.note || '' })); list(S.data.contacts).forEach(c => put('c', { name: c.name, kana: c.kana || '', tel: c.tel, kind: c.kind, person: c.person || '', note: c.note || '' })); list(S.data.roster).forEach(r => put('a', { name: r.name, kana: r.kana || '', tel: r.tel || '', note: r.note || '' }));
    if (!n) return toast('まだ何も登録されていません'); if (setMaster(m)) { render(); toast(`${n}件をこの端末の事前登録に保存しました`); }
  }
  const link = tok => { const q = new URLSearchParams(tok ? { h: tok } : { r: me.room }); if (me.db && me.db !== (CFG.dbUrl || '')) q.set('db', me.db); return location.protocol === 'file:' ? '' : `${location.origin}${location.pathname}#${q}`; };
  function viewSettings() {
    const card = (h, b) => `<section class="card"><h3>${h}</h3>${b}</section>`;
    if (me.role === 'hosp') return `<h1>設定</h1><div class="split"><div>${card('同じ病院のほかの端末で見る', `<div class="qr">${qrSvg(link(me.room), 12)}</div>${btn('copyH', 'リンクをコピー')}<p class="hint">この病院専用です。病院の外の人には渡さないでください。</p>`)}</div><div>${card('同期', `<p>${syncText()}</p>${btn('sync', 'いま同期する')}`)}${card('終了', `<p>${btn('leave', 'この災害から抜ける')}</p><p class="hint">抜けると、この端末に残った記録も消えます。</p>`)}</div></div>`;
    return `<h1>設定</h1><div class="split"><div>
      ${card('ほかのスマホを参加させる', me.db ? `${link() ? `<div class="qr">${qrSvg(link(), 12)}</div>` : ''}<p class="mut">災害コード</p><p class="code">${esc(me.room)}</p>${btn('copy', '参加用リンクをコピー')} ${can.hospital() ? btn('hjoin', '医療機関用のQR') : ''}<p class="hint">このリンクを知っている人は全員、記録を見て書き換えられます。<b>医療機関には渡さず、「医療機関用のQR」を使ってください。</b></p>` : '<p>いまは<b>この端末の中だけ</b>で動いています。同じブラウザの別タブとは共有されます。</p><p>複数のスマホで共有するには、同期先（Firebase など）を設定してください。手順は README にあります。設定してから災害を新しく作ると、<b>災害コードと参加用QRがここに表示されます</b>。</p>')}
      ${can.hospital() && me.db ? card('所属の共通QR', gate() ? `<p>${(S.data.meta || {}).listed ? '<b>この災害は「進行中の災害」に出ています。</b>終わったら外してください。' : 'この災害は「進行中の災害」に出ていません。'}</p>${(S.data.meta || {}).listed ? btn('gateOff', '進行中の災害から外す') : btn('gateOn', '進行中の災害に載せる', 'pri')} ${btn('gatePage', '共通QRを表示する')}` : `<p>毎回同じQRで参加できるようにします。指令書の用紙や車内に、前もって用意できます。</p>${btn('gatePage', '共通QRを作る')}`) : ''}
      ${card('QRカード', `<p>傷病者に付けるカードを印刷します（A4に6枚）。前回の続きの番号が入ります。同じ番号を2枚作らないようにしてください。</p>${btn('bands', 'カードを印刷する')}`)}
      </div><div>${card('自分の情報', `<dl class="kv"><dt>役割</dt><dd>${ROLES[me.role]}</dd><dt>部隊名</dt><dd>${esc(me.unit)}</dd><dt>実施隊名</dt><dd>${esc(me.org)}</dd><dt>氏名</dt><dd>${esc(me.name)}</dd><dt>資格</dt><dd>${esc(me.qual)}</dd></dl>${btn('profile', '変更する')}`)}
      ${card('同期', `<p>${syncText()}</p><p class="mut brk">${esc(me.db || '同期先なし')}</p>${me.db ? btn('sync', 'いま同期する') : ''}${S.bad ? btn('retry', `送れなかった${S.bad}件を再送`) : ''}`)}
      ${card('連絡先', '<button class="btn" data-a="tab" data-v="con">連絡先を開く</button>')}
      ${me.role === 'field' ? '' : card('病院・救急隊・連絡先の事前登録', `<p>この端末に ${master().length}件 登録されています。新しい災害を作ると自動で入ります。</p>${btn('master', '事前登録を開く')}${btn('toMaster', 'この災害の病院・救急隊・連絡先を保存する')}`)}
      ${card('訓練データ', can.hospital() ? `<p>${btn('sample', '見本データを入れる')}</p><p>${btn('reset', 'この災害の記録をすべて消す', 'dngb')}</p>` : '<p class="mut">見本データの投入と全消去は、指揮隊・司令課で行えます。</p>')}
      ${card('終了', `<p>${btn('leave', 'この災害から抜ける')}</p><p class="hint">抜けると、この端末に残った記録と写真も消えます。</p>`)}</div></div>`;
  }
  function syncText() {
    const p = S.pending ? `・未送信${S.pending}件` : '';
    return ({ local: '端末内のみ', connecting: '接続中' + p, online: S.pending ? `送信中${S.pending}件` : '同期済み', offline: '圏外' + p, denied: '同期先に拒否されました' + p }[S.state] || '') + (S.bad ? `・送信不可${S.bad}件` : '') + (S.storageError ? '・端末の空き容量不足' : '');
  }

  /* ---------- 参加画面 ---------- */
  const setup = { role: 'field', mode: 'new', room: '', db: CFG.dbUrl || '', base: '', kind: 'A', name: '', qual: 'その他', rname: '' };
  const dash = s => s.replace(/(.{4})(?=.)/g, '$1-');
  const makeCode = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; return dash([...crypto.getRandomValues(new Uint8Array(64))].filter(x => x < 248).slice(0, 12).map(x => A[x % 31]).join('')); };
  /* ---------- 所属の共通QR ----------
   * rooms/共通コード に、進行中の災害の名前とコードの一覧だけを置く。QRは毎回同じなので、指令書の用紙や車内に前もって出しておける */
  const gate = () => ls.get('tri:gate', null), gateLink = g => { const q = new URLSearchParams({ g: g.code }); if (g.db !== (CFG.dbUrl || '')) q.set('db', g.db); return location.origin + location.pathname + '#' + q; };
  async function gcall(g, body) { const c = new AbortController(), t = setTimeout(() => c.abort(), 12000); try { const r = await fetch(`${g.db}/rooms/${g.code}.json${body ? '?print=silent' : ''}`, { method: body ? 'PATCH' : 'GET', body: body ? JSON.stringify(body) : undefined, headers: body ? { 'Content-Type': 'application/json' } : {}, cache: 'no-store', signal: c.signal }); if (!r.ok) throw new Error(String(r.status)); return body ? null : await r.json(); } finally { clearTimeout(t); } }
  const gv = { list: null, err: false, busy: false };
  async function gateLoad() {
    const g = gate(); if (!g || gv.busy) return; gv.busy = true; const was = JSON.stringify([gv.list, gv.err]);
    try { const d = await gcall(g); gv.err = false; if (d && (d.meta || {}).view === 'gate') { if (d.meta.name && d.meta.name !== g.name) { g.name = d.meta.name; ls.set('tri:gate', g); } gv.list = Object.entries(d.act || {}).filter(([k, v]) => ROOM.test(k) && v && Date.now() - v.at < 3 * 86400000).map(([k, v]) => ({ room: k, name: v.name, at: v.at, by: v.by })).sort((x, y) => y.at - x.at); } else gv.list = []; } catch (e) { gv.err = true; }
    gv.busy = false; const b = $('#glist'); if (b && was !== JSON.stringify([gv.list, gv.err])) b.innerHTML = glist();
  }
  function glist() {
    const g = gate(); if (gv.list && gv.list.length) return gv.list.map(x => `<button class="bigopt ${setup.mode === 'join' && setup.room === x.room ? 'sel' : ''}" data-a="gjoin" data-v="${esc(x.room)}" data-n="${esc(x.name)}"><b>${esc(x.name)}</b><span>${hm(x.at)} 開始${x.by ? `　${esc(x.by)}` : ''}</span></button>`).join('');
    return `<p class="mut">${gv.err ? '通信できないため、一覧を出せません。' : gv.list ? '進行中の災害はありません。' : g ? '調べています…' : ''}</p>`;
  }
  const gateBox = () => { const g = gate(); return g ? `<section class="card gate"><h2>進行中の災害</h2><p class="mut">${esc(g.name)}</p><div id="glist">${glist()}</div><button class="chip" data-a="gload">更新</button></section>` : ''; };
  async function gatePut(on) { // この災害を共通QRの一覧に載せる・外す
    const g = gate(); if (!g || !me || me.db !== g.db || me.role === 'hosp') return false;
    try { await gcall(g, { [`act/${me.room}`]: on ? { name: (S.data.meta || {}).name || '訓練', at: (S.data.meta || {}).createdAt || Date.now(), by: me.role === 'field' ? me.unit : ROLES[me.role] } : null }); S.update({ 'meta/listed': on ? 1 : null }); me.gq = 0; saveMe(); return true; } catch (e) { if (on) { me.gq = 1; saveMe(); } return false; }
  }
  setInterval(() => { if (document.hidden) return; if (!me) gateLoad(); else if (me.gq && S.state === 'online') gatePut(true); }, 10000);
  function viewGate() {
    const g = gate(), db = (me && me.db) || setup.db;
    return `<div class="detail"><button class="link" data-a="gateClose">← 戻る</button><h1>所属の共通QR</h1><p>一度作れば、<b>災害が変わっても同じQR</b>を使えます。読むと進行中の災害の一覧が出て、押すだけで参加できます。</p>${g ? `<section class="card"><h3>${esc(g.name)}</h3><div class="qr">${qrSvg(gateLink(g), 12)}</div><p>${btn('gatePrint', '印刷する', 'pri')} ${btn('gatePng', '画像で保存する')} ${btn('gateCopy', 'リンクをコピー')}</p><p class="hint">指令書の用紙、車内、署の掲示などに使えます。一度読んだスマホは覚えるので、次からはアプリを開くだけで一覧が出ます。</p></section>
      <p class="warn">このQRを知っている人は誰でも、進行中の災害に参加し、全員の記録を見て書き換えられます。部外者の目に触れる所に貼らず、架空の情報だけで使ってください。</p><p><button class="link" data-a="gateForget">この端末から外す</button>　<button class="link dng" data-a="gateNew">QRを作り直す（前のQRは使えなくなります）</button></p>`
      : !db ? '<p class="warn">同期先（Firebase）が設定されていないため、作れません。</p>' : `<label class="fld">名前（所属など）<input id="gname" placeholder="例 横浜 訓練用" autocomplete="off"></label>${btn('gateMake', '共通QRを作る', 'pri big')}<p class="hint">所属で1つだけ作ります。すでにある場合は作らず、そのQRを読んでください。</p>`}</div>`;
  }
  async function gateMake(name, old) {
    const db = old ? old.db : (me && me.db) || setup.db, g = { code: makeCode(), db, name }; if (!validDb(db)) return toast('同期先が設定されていません');
    try { const act = old ? (await gcall(old) || {}).act || null : null; await gcall(g, Object.assign({ meta: { view: 'gate', name } }, act ? { act } : {})); if (old) await gcall(old, { meta: null, act: null }); } catch (e) { return toast('通信できないため、作れませんでした'); }
    ls.set('tri:gate', g); gv.list = null; if (me && !old && can.hospital()) await gatePut(true); render(); toast(old ? '作り直しました。新しいQRを配ってください' : '共通QRを作りました');
  }
  function gatePng() {
    const g = gate(); window.qrcode.stringToBytes = window.qrcode.stringToBytesFuncs['UTF-8']; const q = window.qrcode(0, 'M'); q.addData(gateLink(g)); q.make(); const n = q.getModuleCount(), s = 16, m = 4, c = document.createElement('canvas'); c.width = c.height = (n + m * 2) * s; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000';
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (q.isDark(i, j)) x.fillRect((j + m) * s, (i + m) * s, s, s);
    c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = '共通QR.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
  }
  function gatePrint() { const g = gate(); $('#print').innerHTML = `<div class="gp"><h1>多数傷病者 トリアージアプリ</h1><p class="gn">${esc(g.name)}　【訓練・試験用】</p>${qrSvg(gateLink(g), 12)}<ol><li>スマホの標準カメラで読み、リンクを開く</li><li>「進行中の災害」から、この災害を選ぶ</li><li>部隊名・氏名を確かめて「参加する」を押す</li><li>担当を選び、着いたら「現場に到着した」を押す</li></ol><p>一覧にないときは、最初に着いた隊か指揮隊が「新しく作る」で災害を作ります。</p><p class="gw">実在する人の情報は入力しないでください。部外者に見せないでください。</p></div>`; window.print(); }

  function viewSetup() {
    const s = setup, f = (k, l, ph, extra = '') => `<label class="fld">${l}<input data-s="${k}" value="${esc(s[k])}" placeholder="${esc(ph)}" autocomplete="off" ${extra}></label>`;
    const seg = (a, k, arr, cls) => `<div class="opts ${cls}">${arr.map(([v, l]) => `<button class="opt ${s[k] === v ? 'sel' : ''}" aria-pressed="${s[k] === v}" data-a="${a}" data-v="${v}">${l}</button>`).join('')}</div>`;
    return `<div class="setup"><h1>トリアージ</h1>${ui.note ? `<p class="warn" role="alert">${esc(ui.note)}</p>` : ''}${s.edit || s.role === 'hosp' ? '' : gateBox()}<fieldset><legend>役割</legend>${s.role === 'hosp' ? '<p><b>医療機関</b>（自院へ運ばれる人の閲覧とPDF出力）</p>' : seg('srole', 'role', Object.entries(ROLES).filter(([k]) => k !== 'hosp'), 'three') + `<p class="rdesc">${{ field: 'トリアージ・仮救護所・搬送・統括救急隊', hq: '傷病者と救急隊の把握、搬送順位と搬送先の決定、病院との交渉', dispatch: '病院の受入情報（どの程度を何名）の入力' }[s.role] || ''}</p>` + '<p class="hint">医療機関の方は、司令課か指揮隊から受け取った、その病院専用のQRを読んでください。</p>'}</fieldset>
      ${s.edit || s.role === 'hosp' ? '' : s.gname && s.mode === 'join' ? `<fieldset><legend>参加する災害</legend><p class="who"><b>${esc(s.gname)}</b> <button class="chip" data-a="gcancel">選び直す</button></p></fieldset>` : `<fieldset><legend>災害</legend>${seg('smode', 'mode', [['new', '新しく作る'], ['join', 'コードで参加']], 'two')}${s.mode === 'new' ? f('rname', '災害名', '例 列車事故訓練') : f('room', '災害コード', 'XXXX-XXXX-XXXX', 'autocapitalize="characters"') + `<p class="hint">災害を作った人の「設定」画面にあります。そこのQRをスマホの標準カメラで読むと、入力せずに参加できます。${s.db ? '' : '<b>いまは同期先が未設定なので、コードを入れてもほかのスマホとは共有されません。</b>'}</p>`}</fieldset>`}
      <fieldset id="mine"><legend>自分の情報</legend>${!s.edit && s.saved ? '<p class="ymsg">前回の内容が入っています。今日の隊名か確かめてください。</p>' : ''}${s.role === 'field' ? seg('skind', 'kind', typeOpts, 'three') + f('base', '隊の名前', '例 横浜') + `<div id="rlist">${rlist()}</div><p class="hint" id="uprev">${unitPrev()}</p>` : ''}${f('name', '氏名', '例 訓練 一郎')}${s.role === 'field' ? seg('squal', 'qual', ['医師', '救急救命士', 'その他'].map(q => [q, q]), 'three') : ''}</fieldset>
      ${s.edit || s.role === 'hosp' ? '' : `<details ${s.db !== (CFG.dbUrl || '') ? 'open' : ''}><summary>同期先：${s.db ? esc(s.db) : 'この端末の中だけ（試し用）'}</summary>${f('db', '同期先のURL', 'https://…firebasedatabase.app', 'inputmode="url"')}<p class="hint">空のままなら1台だけで試せます。</p></details>`}
      <p class="err" id="serr" role="alert"></p>${btn('enter', s.edit ? '保存' : s.mode === 'new' ? '作って始める' : '参加する', 'pri big')}${s.edit ? '<button class="link" data-a="cancelProfile">やめる</button>' : s.lock ? '' : `<section class="card"><h3>病院・救急隊・連絡先の事前登録</h3><p>${master().length ? `${master().length}件を登録済みです。「新しく作る」と自動で入ります。` : '災害の前に登録しておくと、「新しく作る」ときに自動で入ります。'}</p>${btn('master', '事前登録を開く')}</section><section class="card"><h3>所属の共通QR</h3><p>${gate() ? `「${esc(gate().name)}」を使っています。` : 'いつも同じQRで、進行中の災害に参加できるようにします。'}</p>${btn('gatePage', gate() ? '共通QRを表示する' : '共通QRを作る')}</section>`}</div>`;
  }
  /* 事前登録した救急隊。参加する前なので、災害コードを使って名簿だけを読む */
  const rs = { key: '', list: null };
  const rkey = () => { const c = String(setup.room || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''), db = String(setup.db || '').trim().replace(/\/+$/, ''); return setup.mode === 'join' && !setup.edit && c.length === 12 && db && validDb(db) ? `${db}/rooms/${dash(c)}/roster.json` : ''; };
  async function rosterLoad() {
    const k = rkey(); if (k === rs.key) return; rs.key = k; rs.list = null; if (!k) return rdraw();
    try { const r = await fetch(k, { cache: 'no-store' }), d = r.ok ? await r.json() : null; if (rs.key === k) rs.list = list(d); } catch (e) { if (rs.key === k) rs.key = ''; } rdraw(); // 読めなければ、手入力で参加できる
  }
  const rdraw = () => { const b = $('#rlist'); if (b) b.innerHTML = rlist(); };
  const byKana = (x, y) => String(x.kana || x.name).localeCompare(y.kana || y.name, 'ja');
  const roster = () => (setup.edit ? list(S.data.roster) : setup.mode === 'new' ? master().filter(x => x.t === 'a') : rs.list || []).filter(x => x && x.name).sort(byKana);
  function rlist() {
    if (setup.kind !== 'A') return '<p class="hint">救急隊以外は、トリアージだけを行います。担当や現着の入力はありません。</p>';
    const a = roster(), u = makeUnit(setup.base, 'A').unit; if (!a.length) return ''; const on = a.find(x => x.name === u), h = on ? [on] : setup.base.trim() ? a.filter(x => T.hit(setup.base, [x.name, x.kana])) : a;
    return `${on ? '' : `<p class="mut">${h.length ? '登録済みの救急隊から選んでください' : '<b>登録にない隊です。</b>名前が正しければ、このまま参加できます。'}</p>`}<div class="rl">${h.map(x => `<button class="chip ${on ? 'sel' : ''}" aria-pressed="${!!on}" data-a="rpick" data-v="${esc(x.name)}">${esc(x.name)}</button>`).join('')}${on ? '<button class="link" data-a="rpick" data-v="">選び直す</button>' : ''}</div>`;
  }
  function unitPrev() { const u = makeUnit(setup.base, setup.kind); return u.unit ? `部隊名 <b>${esc(u.unit)}</b>　実施隊名 <b>${esc(u.org)}</b>` : '例：横浜＋救急隊 → 横浜A'; }
  const validDb = u => { try { const x = new URL(u); return !x.username && !x.search && (x.protocol === 'https:' || (x.protocol === 'http:' && /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.hostname))); } catch (e) { return false; } };
  async function enter() {
    const s = setup, err = t => { $('#serr').textContent = t; };
    ['base', 'name', 'rname'].forEach(k => { s[k] = s[k].trim(); });
    const mu = makeUnit(s.base, s.kind); if (s.role === 'field' && !mu.unit) return err('隊の名前を入力してください。');
    const prof = { role: s.role, unit: mu.unit, org: mu.org, name: s.name, qual: s.qual };
    if (s.edit) { Object.assign(me, prof); s.edit = false; saveMe(); ui.tab = 'set'; return render(); }
    const room = s.mode === 'new' ? makeCode() : dash(s.room.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '')), db = s.db.trim().replace(/\/+$/, '');
    if (!ROOM.test(room)) return err('災害コードは12文字です。');
    if (db && !validDb(db)) return err('同期先のURLは https:// で始まるものを入力してください。');
    if (s.mode === 'new' && gv.list && gv.list.length && s.role !== 'hosp' && !await ask(`進行中の災害が${gv.list.length}件あります。\n${gv.list.slice(0, 3).map(x => `・${x.name}（${hm(x.at)}開始）`).join('\n')}\n同じ災害なら、やめて一覧から参加してください。別に作ると、記録がつながりません。`, '別の災害として作る')) return;
    if (s.role !== 'hosp') ls.set('tri:prof', { role: s.role, base: s.base, kind: s.kind, name: s.name, qual: s.qual }); s.gname = '';
    ui.note = ''; me = Object.assign({ room, db, place: '現場' }, prof, s.role === 'hosp' ? { iso: 1 } : {}); saveMe(); begin();
    if (s.mode === 'new') S.update(Object.assign({ 'meta/name': s.rname || '訓練', 'meta/createdAt': Date.now() }, masterPatch(master())));
    if (s.mode === 'new' && gate()) gatePut(true).then(ok => { if (!ok && me && me.db === gate().db) toast('共通QRの一覧に載せられませんでした。つながると自動でやり直します'); });
  }
  const ROOM = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/;
  const tabs0 = r => ({ field: 'tag', hq: 'sit', dispatch: 'hos', hosp: 'inc' })[r];
  function begin() {
    drafts = ls.get('tri:drafts:' + me.room, {}); known = reqKnown = crewKnown = lateSeen = null; ui.pid = null; ui.late = ui.pend = false; ui.sel.clear();
    ui.tab = tabs0(me.role); S.open(me.room, me.db); render(); scrollTo(0, 0); PH.flush();
  }

  /* ---------- 病院・部隊・医師・搬送の入力 ---------- */
  function formSheet(title, fields, val, onSave, onDel, noMic) {
    const v = Object.assign({}, val);
    openSheet({
      title, focusK: null,
      body: () => fields.map(f => {
        if (f.t === 'opts') return `<p class="lab">${f.l}</p><div class="chips">${f.o.map(([k, l]) => `<button class="chip ${v[f.k] === k ? 'sel' : ''}" aria-pressed="${v[f.k] === k}" data-a="fOpt" data-k="${f.k}" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>`;
        if (f.t === 'step') return `<div class="stepper ${f.c || ''}"><span>${f.l}</span><button data-a="fStep" data-k="${f.k}" data-d="-1" aria-label="${f.l}を減らす">−</button><input data-f="${f.k}" inputmode="numeric" value="${T.capNum(v[f.k])}" aria-label="${f.l}"><button data-a="fStep" data-k="${f.k}" data-d="1" aria-label="${f.l}を増やす">＋</button></div>`;
        if (f.t === 'html') return `<p>${f.l}</p>`;
        if (f.t === 'info') return `<p class="mut">${esc(f.l)}</p>`;
        if (f.t === 'time') return `<label class="fld">${f.l}<input type="time" data-f="${f.k}" value="${esc(v[f.k])}"></label>`;
        return `<label class="fld">${f.l}<input data-f="${f.k}" value="${esc(v[f.k])}" placeholder="${esc(f.ph)}" ${f.m ? `inputmode="${f.m}"` : ''} autocomplete="off"></label>`;
      }).join('') + (noMic ? '<p class="vmsg" id="vmsg" role="alert"></p>' : micBtn('選んだ欄に音声で入力')) + (onDel ? '<button class="link dng" data-a="fDel">削除する</button>' : ''),
      foot: () => btn('saveInp', noMic === true ? '印刷へ進む' : '保存', 'pri big'),
      onInput(e) { const k = e.target.dataset.f; if (k) v[k] = e.target.value; },
      fopt(k, x) { v[k] = x; drawSheet(); }, step(k, d) { v[k] = Math.max(0, T.capNum(v[k]) + d); drawSheet(); },
      voice(t, alts = [t]) { const k = this.focusK, f = fields.find(x => x.k === k); if (!f) return vmsg('先に入力する欄を選んでください。'); const n = T.firstOf(alts, T.parseNumber); if (f.t === 'step' || f.m === 'numeric') { if (n === null) return vmsg(`「${t}」から数を読み取れません。`); v[k] = n; } else v[k] = t.replace(/[。、]$/, ''); drawSheet(); vmsg(`「${t}」`); },
      save() { const m = onSave(v); if (m) return vmsg(m); closeSheet(); },
      async del() { if (await onDel()) closeSheet(); }
    });
  }
  const patchOf = (b, o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${b}/${k}`, v === '' || v === undefined ? null : v]));
  async function delRes(coll, key, id, name) {
    const u = key ? list(S.data.patients).filter(p => (p.tr || {})[key] === id) : [];
    if (!await ask(`${name} を削除しますか？${u.length ? `\n割り当て済みの${u.length}名は未定に戻ります。` : ''}`, '削除する')) return false;
    const patch = { [`${coll}/${id}`]: null }; u.forEach(p => { patch[`patients/${p.id}/tr/${key}`] = null; }); S.update(patch); return true;
  }
  const has = v => String(v || '').trim();
  function hospInfo(id) { const h = hosp(id); if (!h) return; const l = T.hospitalLoad(S.data)[id]; openSheet({ title: h.name, body: () => `<dl class="kv"><dt>受入</dt><dd>${HST[h.status] || HST.check}</dd>${['1', '2', '3'].map(c => `<dt>${catChip(c)}</dt><dd>空き ${T.remaining(h, l, c)}名（受入可${T.capNum(h[T.CAP_KEY[c]])}・割当${(l || {})[c] || 0}）</dd>`).join('')}<dt>所要時間</dt><dd>${h.eta ? esc(h.eta) + '分' : '未記入'}</dd><dt>ヘリ</dt><dd>${h.heli ? '離着陸可' : '不可・未確認'}</dd><dt>派遣可能医師</dt><dd>${h.doctors ? esc(h.doctors) + '名' : '未記入'}</dd><dt>電話</dt><dd>${telLink(h.tel) || '未記入'}</dd><dt>備考</dt><dd>${esc(h.note || 'なし')}</dd><dt>更新</dt><dd>${hm(h.updatedAt)}　${esc(h.updatedBy || '')}</dd></dl>` }); }
  const badMail = m => !!has(m) && !/^[^\s@,;:?&<>"'()%]+@[^\s@,;:?&<>"'()%]+\.[A-Za-z0-9-]+$/.test(has(m));
  function hospSheet(id) {
    const h = id ? hosp(id) || {} : { status: 'open', heli: '' };
    formSheet(id ? '病院情報の変更' : '病院を追加', [...(id && h.updatedAt ? [{ t: 'info', l: `最終更新 ${hm(h.updatedAt)}　${h.updatedBy || ''}` }] : []), ...(id && h.tel ? [{ t: 'html', l: telLink(h.tel) }] : []), { k: 'name', l: '病院名' }, { k: 'status', l: '受入', t: 'opts', o: Object.entries(HST) },
      { k: 'r', l: '赤 Ⅰ', t: 'step', c: 'k1' }, { k: 'y', l: '黄 Ⅱ', t: 'step', c: 'k2' }, { k: 'g', l: '緑 Ⅲ', t: 'step', c: 'k3' },
      { k: 'eta', l: '現場からの所要時間（分）', m: 'numeric' }, { k: 'heli', l: 'ヘリの離着陸', t: 'opts', o: [['1', '可'], ['', '不可・未確認']] },
      { k: 'doctors', l: '現場へ派遣できる医師（名）', m: 'numeric' }, { k: 'tel', l: '電話', m: 'tel' }, { k: 'mail', l: 'メール（専用リンクの送り先）', m: 'email', ph: '例 kyukyu@example.jp' }, { k: 'note', l: '備考', ph: '例 熱傷対応可' }], Object.assign({ heli: '' }, h), v => {
      if (!has(v.name)) return '病院名を入力してください。'; if (badMail(v.mail)) return 'メールアドレスを確かめてください。';
      S.update(patchOf(`hospitals/${id || uid('h')}`, { name: has(v.name), status: v.status, r: T.capNum(v.r), y: T.capNum(v.y), g: T.capNum(v.g), eta: T.parseNumber(v.eta), heli: v.heli, doctors: T.parseNumber(v.doctors), tel: v.tel, mail: has(v.mail), note: v.note, updatedAt: Date.now(), updatedBy: [ROLES[me.role], me.name].filter(Boolean).join(' ') }));
    }, id && (() => delRes('hospitals', 'hospitalId', id, h.name)));
  }
  const rule = () => T.ambRule((S.data.meta || {}).amb);
  const ruleText = x => `赤${x.r}名まで${x.mix ? '' : '（ほかの人と同乗しない）'}、黄${x.y}名まで、合わせて${x.g}名まで`;
  function ruleSheet() {
    const x = rule();
    formSheet('救急隊の乗車基準', [{ t: 'info', l: '1隊に乗せる人数の基準です。地域の基準に合わせて変えてください。超えたときは注意を出しますが、決定はできます。' }, { k: 'r', l: '赤の上限', t: 'step', c: 'k1' }, { k: 'y', l: '黄の上限', t: 'step', c: 'k2' }, { k: 'g', l: '合計の上限（緑だけのとき）', t: 'step', c: 'k3' }, { k: 'mix', l: '赤とほかの傷病者の同乗', t: 'opts', o: [['', 'しない'], ['1', 'できる']] }], Object.assign({}, x, { mix: x.mix ? '1' : '' }),
      v => { const g = T.capNum(v.g); if (g < 1 || T.capNum(v.r) < 1 || T.capNum(v.y) < 1) return '1名以上にしてください。'; if (T.capNum(v.r) > g || T.capNum(v.y) > g) return '合計の上限は、赤・黄の上限以上にしてください。'; const o = { r: T.capNum(v.r), y: T.capNum(v.y), g, mix: v.mix === '1' }; S.update({ 'meta/amb': o }); toast(ruleText(o)); }, null, 'plain');
  }
  // この部隊に n 人（区分別）を足せるか。だめなら理由
  function fit(v, id, n, mix) {
    const m = mix[id], sum = {}; T.CAT_KEYS.forEach(c => { sum[c] = ((m && m.n[c]) || 0) + (n[c] || 0); });
    if (m && m.moving) return '搬送中です';
    if (v.kind === '救急隊') return T.ambCheck(sum, rule());
    return Object.values(sum).reduce((a, b) => a + b, 0) > T.capNum(v.cap) ? `定員${T.capNum(v.cap)}名を超えます` : null;
  }
  const mixText = m => m ? T.CAT_KEYS.filter(c => m.n[c]).map(c => `${T.CATS[c].color}${m.n[c]}`).join('・') : '';
  function vehSheet(id, kind) {
    const v0 = id ? veh(id) || {} : { kind, state: 'here' }, U = UNITS[v0.kind] || UNITS.その他, amb = v0.kind === '救急隊';
    const f = [{ k: 'state', l: '状況', t: 'opts', o: Object.entries(UST).filter(([k]) => id || k === 'here' || k === 'req') }, { k: 'name', l: amb ? '隊の名前' : '名前', ph: amb ? '例 横浜（横浜Aになります）' : { ヘリ: '例 消防ヘリ1', 大型バス: '例 大型バス1' }[v0.kind] || `例 A病院 ${v0.kind === 'その他' ? '' : v0.kind}` }, { k: 'time', l: '現着時刻', t: 'time' }];
    if (U.doc) f.push({ k: 'doctors', l: '医師（名）', t: 'step' });
    if (!amb) f.push({ k: 'cap', l: '搬送できる人数', t: 'step' });
    f.push({ k: 'tel', l: '電話', m: 'tel' }, { k: 'note', l: '備考', ph: U.doc ? '例 現場救護所で活動' : '' });
    formSheet(id ? `${v0.name} の詳細` : `${kind}を登録`, f, Object.assign({ cap: U.cap, doctors: U.doc, state: 'here' }, v0, { time: toHM(v0.arrivedAt) }), v => {
      let name = has(v.name); if (!name) return '名前を入力してください。'; if (amb) name = makeUnit(name, 'A').unit;
      if (list(S.data.vehicles).some(x => x.id !== id && x.name === name && x.state !== 'left')) return `${name} はすでに登録されています。`;
      S.update(patchOf(`vehicles/${id || uid('v')}`, { kind: v0.kind, name, state: v.state, tel: v.tel, cap: amb ? UNITS.救急隊.cap : T.capNum(v.cap), doctors: U.doc ? T.capNum(v.doctors) : null, note: v.note, arrivedAt: v.state === 'req' || v.state === 'go' ? null : fromHM(v.time) })); toast(`${name} を${id ? '更新' : '登録'}しました`);
    }, id && (() => delRes('vehicles', 'vehicleId', id, v0.name)));
  }
  /* だれを → どの部隊で → どの病院へ */
  function assignSheet(ids) {
    const ps = ids.map(patient).filter(Boolean).map(p => Object.assign(p, { cat: T.catOf(p) })); if (!ps.length) return;
    const one = ps.length === 1 ? ps[0] : null, KS = ['1', '2', '3'], cnt = c => ps.filter(p => p.cat === c).length, same = k => ps.every(p => (p.tr || {})[k] === (ps[0].tr || {})[k]) ? (ps[0].tr || {})[k] || '' : '';
    const s = { hospitalId: same('hospitalId'), vehicleId: same('vehicleId') };
    const info = () => { const d = S.clone(S.data); ids.forEach(i => { if (d.patients && d.patients[i]) delete d.patients[i].tr; }); return { load: T.hospitalLoad(d), mix: T.vehicleMix(d) }; }; // 自分たちの分を除いた残数
    const st0 = u => u.state || 'here', cats = Object.fromEntries(T.CAT_KEYS.map(c => [c, cnt(c)]));
    const over = () => {
      const { load, mix } = info(), h = hosp(s.hospitalId), v = veh(s.vehicleId), w = [];
      if (h && h.status !== 'open') w.push(`${h.name} は「${HST[h.status] || HST.check}」です。`);
      if (h) KS.forEach(c => { const x = T.remaining(h, load[s.hospitalId], c); if (cnt(c) > x) w.push(`${h.name} の${T.CATS[c].color}の空きは${Math.max(0, x)}名です（${cnt(c)}名を割当）。`); });
      const why = v && fit(v, s.vehicleId, cats, mix); if (why) w.push(`${v.name}：${why}。`);
      const other = v && h && mix[s.vehicleId] && mix[s.vehicleId].hosp.find(x => x !== s.hospitalId); if (other) w.push(`${v.name} は、ほかの傷病者を ${(hosp(other) || {}).name || '別の病院'} へ運ぶ予定です。`);
      if (v && st0(v) !== 'here') w.push(`${v.name} は「${UST[st0(v)]}」です。`);
      return w;
    };
    const opt = (k, v, inner, cls = '') => `<button class="pick ${s[k] === v ? 'sel' : ''} ${cls}" aria-pressed="${s[k] === v}" data-a="asPick" data-k="${k}" data-v="${esc(v)}">${inner}</button>`;
    openSheet({
      title: one ? '搬送を決める' : `${ps.length}名の搬送を決める`,
      body() {
        const { load, mix } = info(), us = list(S.data.vehicles).filter(v => T.capNum(v.cap) && st0(v) !== 'left'), free = v => st0(v) === 'here' && !fit(v, v.id, cats, mix), ord = Object.keys(UNITS);
        const hs = list(S.data.hospitals).map(h => Object.assign(h, { ok: h.status === 'open' && KS.every(c => cnt(c) <= T.remaining(h, load[h.id], c)) })).sort((a, b) => b.ok - a.ok || (Number(a.eta) || 999) - (Number(b.eta) || 999));
        const uo = v => opt('vehicleId', v.id, `<b>${esc(v.name)}</b><span>${esc(v.kind)}${v.kind !== '救急隊' && T.capNum(v.cap) > 1 ? `　${(mix[v.id] || {}).total || 0}／${T.capNum(v.cap)}名` : mix[v.id] ? `　乗車 ${mixText(mix[v.id])}` : ''}${free(v) ? '' : `　<em>${st0(v) !== 'here' ? UST[st0(v)] : fit(v, v.id, cats, mix)}</em>`}</span>`, free(v) ? '' : 'off');
        const ho = h => opt('hospitalId', h.id, `<b>${esc(h.name)}</b><span>${h.status === 'open' ? '' : `<em>${HST[h.status] || HST.check}</em>　`}${KS.filter(cnt).map(c => `${T.CATS[c].color}の空き <b>${T.remaining(h, load[h.id], c)}</b>`).join('　')}${h.eta ? `　${esc(h.eta)}分` : ''}</span>${ui.hd ? `<small>${esc([KS.map(c => `${T.CATS[c].color}${T.remaining(h, load[h.id], c)}`).join(' '), h.heli ? 'ヘリ可' : '', h.tel, h.note].filter(Boolean).join('　'))}</small>` : ''}`, h.ok ? '' : 'off');
        const srt = us.sort((a, b) => ord.indexOf(a.kind) - ord.indexOf(b.kind));
        return `<div class="who">${ps.map(p => `<div>${catChip(p.cat)} <b>${esc(tagNo(p))}</b>　${whoT(p)}</div>`).join('')}${one ? `<small>${esc(lastNote(one))}</small>` : ''}</div>
          <h3>どの部隊で</h3>${srt.some(v => v.kind === '救急隊') ? `<p class="hint">救急隊：${ruleText(rule())}</p>` : ''}${srt.length ? `<div class="picks">${srt.filter(free).concat(srt.filter(v => !free(v))).map(uo).join('')}</div>` : `<p class="empty">搬送できる部隊が未登録です。「1 部隊」で登録してください。</p>`}
          <div class="h2r"><h3>どの病院へ</h3><button class="chip dt" data-a="hdet">${ui.hd ? '詳細を閉じる' : '病院の詳細'}</button></div>${hs.length ? `<div class="picks">${hs.map(ho).join('')}</div>` : '<p class="empty">病院が未登録です。「病院」で登録してください。</p>'}`;
      },
      foot() {
        const w = over(), h = hosp(s.hospitalId), v = veh(s.vehicleId), both = h && v;
        return `<p class="say">${v ? `<b>${esc(v.name)}</b>` : '<i>部隊</i>'} で ${h ? `<b>${esc(h.name)}</b>` : '<i>病院</i>'} へ</p>${w.map(x => `<p class="warn">${esc(x)}</p>`).join('')}${btn('saveInp', both ? (w.length ? 'それでも決定する' : '決定する') : h || v ? '片方だけ決めて保存' : one && one.tr && (one.tr.hospitalId || one.tr.vehicleId) ? '未定に戻す' : '部隊と病院を選んでください', 'pri big', h || v || (one && one.tr && (one.tr.hospitalId || one.tr.vehicleId)) ? '' : 'disabled')}`;
      },
      as(k, v) { s[k] = s[k] === v ? '' : v; drawSheet(); },
      save() {
        const now = Date.now(), patch = {};
        ps.forEach(p => {
          const t = p.tr || {}, b = `patients/${p.id}/tr`, chg = (t.hospitalId || '') !== s.hospitalId || (t.vehicleId || '') !== s.vehicleId || (t.cat && t.cat !== p.cat);
          if (s.hospitalId && S.db && !links()[s.hospitalId]) patch[`hlink/${s.hospitalId}`] = patch[`hlink/${s.hospitalId}`] || makeCode();
          Object.assign(patch, patchOf(b, Object.assign({ hospitalId: s.hospitalId, vehicleId: s.vehicleId, status: t.status || 'wait', cat: p.cat, by: me.name || ROLES[me.role], at: now, hospAt: !s.hospitalId ? null : t.hospitalId ? t.hospAt || null : now }, chg ? { toldAt: null, toldBy: null } : {})));
        });
        const both = s.hospitalId && s.vehicleId; S.update(patch); ui.sel.clear(); closeSheet(); toast(both ? '決定しました。「3 伝達・出発」で救急隊に伝達してください' : '保存しました');
      }
    });
  }
  const waiting = () => sorted(T.living(S.data).filter(p => p.cat !== '0' && isWait(p)));
  const undecided = () => waiting().filter(p => !decided(p));
  function putOrder(a, re) { const patch = {}; a.forEach((p, i) => { if (ordOf(p) !== i + 1) patch[`patients/${p.id}/tr/order`] = i + 1; if (!(p.tr || {}).cat || (re && !(p.tr || {}).hospitalId)) patch[`patients/${p.id}/tr/cat`] = p.cat; }); S.update(patch); }
  function move(id, d) { const a = undecided(), i = a.findIndex(p => p.id === id), j = i + d; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; putOrder(a); }

  function csv() {
    const H = ['区分', '色', '番号', '旧番号', '部隊名', '氏名', '年齢', '性別', '住所', '電話', '最終判定時刻', '実施者', '実施機関', '資格', '実施場所', '救助活動', '救出場所', '救出隊名', '隊種別', '症状等・特記事項', '初回区分', '推移', '判定回数', 'カードの状態', '写真枚数', '搬送順位', '搬送先', '搬送部隊', '状況', '搬送先決定', '伝達', '搬送開始', '病院到着', `判定から${goalWhat(goal())}までの分`, '医師要請'];
    const rows = T.living(S.data).sort(byPrio).map(p => { const L = T.byEntry(p).filter(r => r.cat).pop(), t = p.tr || {}; return [T.CATS[p.cat].sym, T.CATS[p.cat].color, tagNo(p), oldBands(p).join(' '), curUnit(p), p.name, p.age, sexT(p.sex), p.addr, p.tel, localDT(L.at).replace('T', ' '), L.by, L.org, L.qual, L.place, p.rescue, p.rescuePlace, p.rescueTeam, p.rescueKind, lastNote(p), T.CATS[T.trend(p)[0]].sym, trendT(p, 99), T.byEntry(p).filter(r => r.cat).length, bandNote(p), photosOf(p).length, t.order, hName(p), vName(p), ST[t.status] || ST.wait, t.hospitalId ? hm(t.hospAt) : '', hm(t.toldAt), hm(t.departAt), hm(t.arriveAt), (x => x && x.done && x.min !== null ? x.min : '')(goalOf(p)), reqList().filter(r => r.pid === p.id && r.st !== 'cancel').map(reqLine).join('／')]; });
    saveCsv([H, ...rows], `傷病者一覧_${localDT(Date.now()).replace(/[T:]/g, '-')}.csv`);
  }
  function saveCsv(rows, name) {
    const q = v => { let s = String(v === null || v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function sample() {
    const now = Date.now(), patch = {};
    [['A救命センター', 3, 4, 5, 12, '1', 2, '熱傷・多発外傷対応可', 'open'], ['B総合病院', 1, 5, 10, 18, null, 1, null, 'open'], ['C市民病院', 1, 3, 15, 9, null, null, '整形外科当直あり', 'open'], ['D大学病院', 2, 3, 0, 35, '1', 3, 'ヘリ搬送向き', 'check'], ['E中央病院', 0, 0, 20, 15, null, null, '軽症のみ', 'open']]
      .forEach(h => { patch[`hospitals/${uid('h')}`] = { name: h[0], r: h[1], y: h[2], g: h[3], eta: h[4], heli: h[5], doctors: h[6], note: h[7], status: h[8], updatedAt: now, updatedBy: '見本' }; });
    [['救急隊', '見本第1A'], ['救急隊', '見本第2A'], ['救急隊', '見本第3A', 0, 'go'], ['ヘリ', '消防ヘリ1'], ['大型バス', '大型バス1'], ['DMAT', 'A救命センター DMAT', 1], ['YMAT', 'B総合病院 YMAT', 1, 'req'], ['ドクターカー', 'D大学病院 ドクターカー', 1]].forEach(v => { patch[`vehicles/${uid('v')}`] = { kind: v[0], name: v[1], cap: UNITS[v[0]].cap, doctors: v[2] || null, state: v[3] || 'here', arrivedAt: v[3] ? null : now - 600000 }; });
    [['44', 'M', '21', '歩行不能', '呼吸30、脈拍120、血圧90/50、ショック症状', { f_belly: ['圧痛', '打撲痕'], f_thigh_r: ['変形', '腫脹'] }], ['30', 'F', '13', '呼吸32回/分', 'バイタルサイン安定、歩行可能'], ['67', 'M', '1', '歩行不能、橈骨動脈触知不可', '', { f_leg_l: ['出血', '切創・裂創'] }], ['25', 'F', '3', '歩行可能', ''], ['8', 'M', '32', '歩行可能', '小児'], ['52', 'M', '2', '歩行不能、簡単な指示に応じる', '', { b_belly: ['打撲痕'] }], ['71', 'F', '2', '歩行不能、大腿部痛', ''], ['38', 'M', '3', '歩行可能', '', { f_hand_r: ['擦過傷'] }], ['19', 'F', '3', '歩行可能', ''], ['不明', 'M', '0', '気道確保しても自発呼吸なし', '']].forEach((p, i, all) => {
      const at = now - (all.length - i) * 150000, rounds = {}, inj = {}, unit = i < 5 ? '見本第1P' : '見本第2P', band = `${unit}-${String(i < 5 ? i + 1 : i - 4).padStart(3, '0')}`;
      [...p[2]].forEach((c, j) => { const t = j ? now - 60000 + i * 1000 : at; rounds['r' + j] = { method: j ? 'PAT' : 'START', phase: j + 1, cat: c, at: t, seq: t, findings: p[3 + j].split('、'), by: j ? '訓練 次郎' : '訓練 一郎', org: j ? '見本救急隊' : unit.replace('P', '消防隊'), qual: j ? '救急救命士' : 'その他', place: j ? '現場救護所' : '現場' }; });
      Object.entries(p[5] || {}).forEach(([k, v]) => { inj[k] = { k: v, org: '見本救急隊', by: '訓練 次郎', at: at + 30000 }; });
      patch[`patients/${bandPid(band)}`] = { band, attach: p[2] === '13' && i === 1 ? { a1: { from: band, to: '見本第1P-011', at: now - 30000, seq: now - 30000, org: '見本救急隊', by: '訓練 次郎' } } : null, unit, age: p[0], sex: p[1], rescue: i % 3 ? '無' : '有', rescuePlace: i % 3 ? null : '先頭車両', createdAt: at, rounds, inj };
    });
    Object.assign(patch, patchOf(`reqs/${uid('q')}`, { pid: bandPid('見本第1P-001'), no: '見本第1P-001', cat: '1', place: '現場', where: '先頭車両', why: '救出に時間がかかる、痛みが強く動かせない', by: '訓練 一郎', org: '見本第1消防隊', unit: '見本第1P', at: now - 240000, st: 'new' }));
    [['見本第1A', 'tr', 'here'], ['見本第2A', 'tr', 'here'], ['見本第3A', 'tr', 'go'], ['見本第4A', 'aid', 'here'], ['見本第5A', 'lead', 'here'], ['見本第6A', 'post', 'here'], ['見本第7A', '', 'go']].forEach(([u, d, st], i) => { patch[`crews/c${u}`] = { unit: u, org: u, kind: splitUnit(u).kind, duty: d, dutyBy: u, st, goAt: now - 1800000, hereAt: st === 'here' ? now - 1500000 + i * 60000 : null }; });
    S.update(patch); toast('見本データを入れました');
  }

  /* ---------- 描画 ---------- */
  /* 役割ごとに、必要なタブだけを出す。連絡先は病院か設定から開く */
  const tabs = () => ({ field: [['tag', 'タッグ'], ...(isLead() ? [['sit', '状況']] : []), ['pat', '傷病者'], ...(isLead() ? [['tr', '搬送'], ['hos', '病院']] : []), ['set', '設定']], hq: [['sit', '状況'], ['pat', '傷病者'], ['tr', '搬送'], ['hos', '病院交渉'], ['set', '設定']], dispatch: [['hos', '病院'], ['sit', '状況'], ['con', '連絡先'], ['set', '設定']], hosp: [['inc', '受入'], ['all', '災害全体'], ['set', '設定']] })[me.role];
  const hasTab = k => tabs().some(t => t[0] === k);
  function viewMain() {
    if (!hasTab(ui.tab) && !(ui.tab === 'con' && me.role !== 'hosp')) ui.tab = tabs()[0][0];
    return { tag: viewTag, sit: viewSituation, pat: viewPatients, hos: viewHospitals, tr: viewTransport, con: viewContacts, inc: viewIncoming, all: viewWhole, set: viewSettings }[ui.tab](); }
  let rq = null;
  const schedule = () => { if (!rq) rq = setTimeout(() => { rq = null; render(true); }, 60); };
  function render(remote) {
    const M = $('#main'), bar = $('#bar'), nav = $('#nav');
    if (ui.gp) { bar.hidden = nav.hidden = true; M.classList.remove('wide'); if (!remote) M.innerHTML = viewGate(); return; }
    if (ui.master) { bar.hidden = nav.hidden = true; M.classList.remove('wide'); if (!remote) M.innerHTML = viewMaster(); return; }
    if (!me || setup.edit) { bar.hidden = nav.hidden = true; if (!remote) { M.innerHTML = viewSetup(); if (!me) gateLoad(); rosterLoad(); } return; }
    bar.hidden = nav.hidden = false;
    bar.innerHTML = `<div><b>${esc((S.data.meta || {}).name || '訓練')}</b><small>${ROLES[me.role]}${me.role === 'field' ? '　' + esc(me.unit) : me.role === 'hosp' ? '　' + esc((hosp(me.hid) || {}).name || '') : ''}</small></div><button class="sync s-${S.state} ${S.bad || S.storageError ? 'bad' : ''}" data-a="tab" data-v="set">${syncText()}</button>`;
    const nReq = reqList().filter(r => r.st === 'new').length;
    nav.innerHTML = tabs().map(([k, l]) => `<button data-a="tab" data-v="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${l}${k === 'sit' && can.hospital() && nReq ? `<em class="badge" aria-label="医師要請${nReq}件">${nReq}</em>` : ''}</button>`).join('');
    const keep = {}; M.querySelectorAll('[data-keep]').forEach(e => { keep[e.dataset.keep] = e.scrollLeft; });
    if (remote && document.activeElement.id === 'q') { $('#tiles').innerHTML = tiles(); $('#plist').innerHTML = plist(); }
    else if (remote && document.activeElement.id === 'cq') $('#clist').innerHTML = clist(); // 検索の入力中は欄を作り直さない
    else {
      const op = [...M.querySelectorAll('details')].map(d => d.open), imgs = {}; M.querySelectorAll('img[data-ph][src]').forEach(i => { imgs[i.dataset.ph] = i.src; });
      M.innerHTML = ui.pid ? viewPatient() : viewMain();
      if (remote) M.querySelectorAll('details').forEach((d, i) => { if (op[i]) d.open = true; });
      M.querySelectorAll('img[data-ph]').forEach(i => { if (imgs[i.dataset.ph]) i.src = imgs[i.dataset.ph]; }); loadPhotos();
    }
    M.querySelectorAll('[data-keep]').forEach(e => { e.scrollLeft = keep[e.dataset.keep] || 0; });
    M.classList.toggle('wide', !ui.pid && ui.tab !== 'tag');
    if (ui.torn && ui.pid === ui.torn.id && !sh) { const x = ui.torn; setTimeout(() => { if (ui.torn === x) { ui.torn = null; if (!sh) render(true); } }, 900); }
  }
  const OLDQR = '医療機関用のQRは、病院ごとの専用QRに変わりました。司令課か指揮隊から、新しいQRを受け取ってください。';
  S.on(() => {
    const mv = (S.data.meta || {}).view;
    if (me && mv === 'hosp') { // 病院専用の場所：ほかの役割では開かない
      if (me.hid !== S.data.meta.hid || me.role !== 'hosp') { me.role = 'hosp'; me.iso = 1; me.hid = S.data.meta.hid; ui.tab = 'inc'; known = null; saveMe(); }
      if (me.seen !== me.room && S.state === 'online') { me.seen = me.room; saveMe(); setTimeout(() => S.update({ seen: Date.now() }), 0); }
    } else if (me && mv === 'gate') { const g = { code: me.room, db: me.db, name: S.data.meta.name || '' }; return void setTimeout(() => { if (!me || me.room !== g.code) return; ls.set('tri:gate', g); gv.list = null; dropOut('共通QRを覚えました。「進行中の災害」から選んでください。'); }, 0); } // 共通コードを災害コードの欄に入れたとき
    else if (me && me.role === 'hosp' && S.data.meta) return void setTimeout(() => dropOut(OLDQR), 0); // 災害全体のコードで入った医療機関は閉じる
    if (me && can.hospital()) mirrorSoon(Object.keys(links()));
    if (me && me.role === 'hosp' && ui.pid && !patient(ui.pid)) { ui.pid = null; if (sh) closeSheet(); }
    if (me && me.role !== 'field') { // 新着・区分変更を知らせる
      const now = T.living(S.data).filter(p => me.role !== 'hosp' || (p.tr && p.tr.hospitalId === me.hid));
      if (known && me.role === 'hosp') Object.keys(known).filter(id => !now.some(p => p.id === id)).forEach(id => toast(`搬送先が変わりました　${known[id].n}`));
      if (known) now.forEach(p => { const k = known[p.id], n = tagNo(p); if (!k) toast(`${me.role === 'hosp' ? '搬送予定' : '新規'} ${n}　${N(p.cat)}`); else if (k.c !== p.cat) toast(`区分変更 ${k.n === n ? n : k.n + ' → ' + n}　${N(k.c)}→ ${N(p.cat)}`); else if (k.n !== n) toast(`番号更新 ${k.n} → ${n}`); else if (k.s !== (p.tr || {}).status && ['moving', 'arrived'].includes((p.tr || {}).status)) toast(`${p.tr.status === 'moving' ? '搬送開始' : '病院到着'}　${vName(p)}　${n}`); });
      if (S.state === 'local' || S.lastSync) known = Object.fromEntries(now.map(p => [p.id, { c: p.cat, n: tagNo(p), s: (p.tr || {}).status }]));
    }
    reqAlert(); crewAlert(); goalAlert(); crewJoin(); schedule();
  });

  function dropOut(note) { if (!me) return; const r = me.room; PH.forget(r); S.close(); S.forget(r); me = null; drafts = {}; Object.assign(setup, { role: 'field', mode: 'new', room: '', edit: false }); ui.note = note; ui.pid = null; try { sessionStorage.removeItem('tri:me'); localStorage.removeItem('tri:me'); } catch (e) { /* noop */ } if (sh) closeSheet(); render(); }

  /* ---------- 操作 ---------- */
  const A = {
    closeSheet, back() { ui.pid = null; render(); scrollTo(0, 0); },
    tab(d) { ui.tab = d.v; ui.pid = null; render(); scrollTo(0, 0); },
    new: () => newDraft(), scan: () => scanSheet(), open(d) { ui.pid = d.id; ui.face = 'front'; if (sh) closeSheet(); else render(); scrollTo(0, 0); },
    edit: d => editField(d.id, d.k), start: d => startSheet(d.id), pat: d => patSheet(d.id), bulk: d => bulkSheet(d.id),
    manual: d => sh.pick(d.c), rec: d => sh.rec(d.v), attach: d => attachLater(d.id), pickBand: d => pickBandSheet(d.id), keepBand: d => keepBand(d.id, d.v),
    bandNew(d) { closeSheet(); newDraft(d.v); }, bandSwap: d => swapSheet(d.v), fpend() { ui.pend = !ui.pend; render(); },
    complete: d => complete(d.id),
    face(d) { ui.face = d.v; render(); }, side(d) { ui.side = d.v; render(); },
    region: d => regionSheet(d.id, d.k), regChk: d => sh.chk(Number(d.i)), regPhoto: () => sh.photo(),
    addPhoto: d => photoSheet(d.id), photo: d => viewPhoto(d.id, d.ph),
    async delPhoto(d) { if (await ask('この写真を削除しますか？ 元に戻せません。', '削除する')) { setField(d.id, `photos/${d.ph}`, null); PH.remove(d.ph); closeSheet(); } },
    async dropDraft(d) { if (await ask('この下書きを捨てますか？ 元に戻せません。', '捨てる')) { photosOf(drafts[d.id]).forEach(x => PH.remove(x.id)); delete drafts[d.id]; saveDrafts(); ui.pid = null; render(); } },
    async void(d) { const p = patient(d.id); if (p.voided || await ask(`${tagNo(p)} を誤登録として取り消しますか？\n一覧と集計から外れます。同じ番号を開けば戻せます。`, '取り消す')) S.update({ [`patients/${d.id}/voided`]: p.voided ? null : true }); },
    mic: micTap,
    optPick: d => sh.optPick(Number(d.i)), optClear: () => sh.pick(''), saveInp: () => sh.save(),
    key: d => sh.key(d.v), quick(d) { $('#inp').value = d.v; sh.save(); }, sym: d => sh.add(d.v),
    stBand: d => sh.band(d.v), stBack: () => sh.back1(), stDone: () => sh.finish(true), stTag: () => sh.finish(false), async stPrio() { const id = ui.pid; await sh.finish(false); if (!sh && patient(id)) prioSheet(id); }, prio: d => prioSheet(d.id),
    duty(d) { if (sh) closeSheet(); setDuty(d.v); }, arrive, dutySheet, crew: d => crewSheet(d.id), async crewLeave() { if (crewBusy(me.unit)) return toast('搬送の指示が残っています'); if (!await ask(`${me.unit} の、この現場での活動を終えますか？`, '終える')) return; closeSheet(); S.update(crewPatch(me.unit, { st: 'left' })); render(); },
    gload() { gv.list = null; $('#glist').innerHTML = glist(); gateLoad(); }, gjoin(d) { Object.assign(setup, { mode: 'join', room: d.v, gname: d.n, db: gate().db }); render(); $('#mine').scrollIntoView({ block: 'center' }); }, gcancel() { Object.assign(setup, { room: '', gname: '', mode: 'new' }); render(); },
    gatePage() { ui.gp = true; render(); scrollTo(0, 0); }, gateClose() { ui.gp = false; render(); scrollTo(0, 0); }, gateMake() { const n = has($('#gname').value); if (!n) return toast('名前を入れてください'); gateMake(n); }, async gateNew() { if (await ask('前に印刷・配布した共通QRは、すべて使えなくなります。', '作り直す')) gateMake(gate().name, gate()); }, async gateForget() { if (!await ask('この端末で、進行中の災害の一覧が出なくなります。もう一度QRを読むと戻ります。', '外す')) return; localStorage.removeItem('tri:gate'); gv.list = null; render(); },
    gatePng, gatePrint, async gateCopy() { const u = gateLink(gate()); try { await navigator.clipboard.writeText(u); toast('コピーしました'); } catch (e) { await ask(u, '閉じる', '戻る'); } },
    async gateOn() { toast(await gatePut(true) ? '進行中の災害に載せました' : '載せられませんでした。つながると自動でやり直します'); render(); }, async gateOff() { toast(await gatePut(false) ? '進行中の災害から外しました' : '外せませんでした。通信を確かめてください'); render(); },
    patChk: d => sh.chk(d.k, Number(d.i)), patTog: d => sh.tog(d.k, d.v === 'true'), patJcs: d => sh.jcs(d.v), patPick: d => sh.pick(d.c),
    fOpt: d => sh.fopt(d.k, d.v), fStep: d => sh.step(d.k, Number(d.d)), fDel: () => sh.del(),
    fcat(d) { ui.cat = ui.cat === d.c ? '' : d.c; render(); }, fwait() { ui.wait = !ui.wait; render(); }, ttoggle() { ui.table = !isTable(); render(); }, csv, bands: bandsSheet,
    hosp: d => hospSheet(d.id), hinfo: d => hospInfo(d.id), veh: d => vehSheet(d.id, d.kind),
    assign: d => assignSheet([d.id]), assignSel: () => assignSheet([...ui.sel]), asPick: d => sh.as(d.k, d.v),
    sel(d, e) { e.target.checked ? ui.sel.add(d.id) : ui.sel.delete(d.id); render(); },
    up: d => move(d.id, -1), down: d => move(d.id, 1),
    async auto() { const a = undecided(); if (a.some(p => ordOf(p) < 1e9) && !await ask('いまの搬送順位を、赤→黄→緑・判定の早い順に付け直しますか？', '付け直す')) return; putOrder(a.sort(byPrio), true); },
    pdf: d => makePdf([patient(d.id)], '傷病者記録_' + tagNo(patient(d.id))), pdfList: () => makePdf(shown(), '傷病者記録'), pdfHosp: () => makePdf(sorted(T.living(S.data).filter(p => p.tr && p.tr.hospitalId === me.hid)), '傷病者記録_' + ((hosp(me.hid) || {}).name || '').replace(/[\\/:*?"<>|]/g, '')),
    contact: d => contactSheet(d.id), req: d => reqSheet(d.id), reqSt: d => reqSt(d.id, d.v), reqTeam: d => reqTeam(d.id), goal: goalSheet, flate() { ui.late = !ui.late; render(); },
    master() { ui.master = true; render(); scrollTo(0, 0); }, masterClose() { ui.master = false; render(); scrollTo(0, 0); }, mEdit: d => mEdit(d.id, d.t), mExport, toMaster, fromMaster: d => fromMaster(d.t), rule: ruleSheet,
    step(d) { ui.step = d.v; render(); }, tell: d => tellSheet(d.ids), time: d => timeSheet(d.ids, d.s, d.fix), undo: d => undoDepart(d.ids), assignIds: d => assignSheet(d.ids.split(',')),
    here(d) { const v = veh(d.id) || {}, c = crewOf(v.name || ''), now = Date.now(); S.update(Object.assign({ [`vehicles/${d.id}/state`]: 'here', [`vehicles/${d.id}/arrivedAt`]: now }, c && c.st !== 'here' ? { [`crews/${c.id || crewId(v.name)}/st`]: 'here', [`crews/${c.id || crewId(v.name)}/hereAt`]: now } : {})); toast('現着を記録しました'); },
    ret(d) { const v = veh(d.id) || {}, c = crewOf(v.name || ''), now = Date.now(); S.update(c && c.duty === 'tr' ? crewPatch(v.name, { st: 'go', goAt: now, hereAt: null }) : { [`vehicles/${d.id}/state`]: 'go', [`vehicles/${d.id}/arrivedAt`]: null }); render(); toast(`${v.name} を出場中に戻しました`); },
    goSheet, goPick(d) { if (sh && sh.pick) sh.pick(d.v); },
    crewHere(d) { const c = (S.data.crews || {})[d.id], now = Date.now(); if (!c) return; S.update(crewPatch(c.unit, { st: 'here', hereAt: now })); render(); toast(`${c.unit} の現着 ${hm(now)} を記録しました`); },
    neg(d) { negSet(d.id); }, negOn(d) { negSet(d.id); render(); }, negCall: d => negCall(d.id), negOff(d) { S.update({ [`hospitals/${d.id}/neg`]: null }); render(); }, ans: d => ansSheet(d.id), reqGo() { const e = $('.reqs'); if (e) e.scrollIntoView({ block: 'start' }); },
    unitGo() { ui.tab = 'tr'; ui.step = 'unit'; render(); scrollTo(0, 0); }, planGo() { ui.tab = 'tr'; ui.step = 'plan'; render(); scrollTo(0, 0); }, lateGo() { ui.tab = 'pat'; ui.late = true; render(); scrollTo(0, 0); },
    copyText: () => sh.copy(), shareText: () => sh.share(), hdet() { ui.hd = !ui.hd; drawSheet(); }, full() { ui.full = !ui.full; render(); },
    hmail(d) { S.update({ [`hseen/${d.id}/m`]: Date.now() }); setTimeout(() => { if (sh && sh.hq) drawSheet(); }, 300); }, hqrShow: d => hqrShow(d.id),
    hjoin: hqrList, hqr: d => hqr(d.id), hqrNew: d => hqrNew(d.id),
    async copyH(d) { const u = link(d.id ? links()[d.id] : me.room); try { await navigator.clipboard.writeText(u); toast('コピーしました'); } catch (e) { await ask(u, '閉じる', '戻る'); } },
    async copy() { try { await navigator.clipboard.writeText(link()); toast('コピーしました'); } catch (e) { await ask(link(), '閉じる', '戻る'); } },
    sync() { S.sync(); PH.flush(); toast('同期しています'); }, retry: () => S.retryBad(), sample,
    async reset() { if (await ask('傷病者・写真・病院・部隊・連絡先・医師要請の記録を、参加者全員の画面から消します。元に戻せません。', 'すべて消す')) { S.update({ patients: null, hospitals: null, vehicles: null, doctors: null, contacts: null, reqs: null, crews: null, roster: null, 'meta/resetAt': Date.now() }); PH.forget(me.room, true); me.crewIn = ''; const hs = Object.keys(links()); let ok = true; for (const x of hs) { if (mir[links()[x]] && mir[links()[x]].busy) await mir[links()[x]].busy; ok = await mirror(x, true) && ok; } await wipeOld(); toast(ok ? '消しました' : '消しました。病院へ共有した分は、つながると自動で消します。画面を開いたままにしてください'); if (!ok) mirrorSoon(hs, 5000); } },
    async leave() {
      if (me.role !== 'hosp' && Object.keys(links()).some(x => !hosp(x)) && !await ask('病院へ共有した記録が、まだ消えていません。「同期済み」のまま少し待ってから抜けてください。', 'それでも抜ける')) return;
      const n = S.pending + S.bad + Object.keys(drafts).length + await PH.unsent();
      if (!await ask(`この災害から抜けますか？${n ? `\n未送信・記入中の記録が${n}件あり、失われます。` : ''}${me.db ? '' : '\n端末内だけの記録なので、すべて消えます。'}`, '抜ける')) return;
      const r = me.room; PH.forget(r); S.close(); S.forget(r); Object.assign(setup, prof(), { room: '', mode: 'new' });
      me = null; drafts = {}; try { sessionStorage.removeItem('tri:me'); localStorage.removeItem('tri:me'); } catch (e) { /* noop */ } render();
    },
    profile() { Object.assign(setup, prof(), { edit: true }); render(); scrollTo(0, 0); },
    cancelProfile() { setup.edit = false; render(); },
    rpick(d) { setup.base = d.v ? splitUnit(d.v).base : ''; const i = $('[data-s=base]'); if (i) i.value = setup.base; $('#uprev').innerHTML = unitPrev(); rdraw(); },
    srole(d) { setup.role = d.v; render(); }, smode(d) { setup.mode = d.v; render(); }, skind(d) { setup.kind = d.v; render(); }, squal(d) { setup.qual = d.v; render(); }, enter
  };
  const prof = () => ({ role: me.role, ...splitUnit(me.unit), name: me.name || '', qual: me.qual || 'その他' });
  document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled && A[b.dataset.a]) A[b.dataset.a](b.dataset, e); });
  document.addEventListener('change', e => { if ('mcsv' in e.target.dataset && e.target.files[0]) { const f = e.target.files[0]; e.target.value = ''; return void takeFile(f); } if (e.target.dataset.file && e.target.files[0] && sh && sh.file) sh.file(e.target.files[0]); });
  // ファイルを画面に置いて登録。置き場所を外しても、ブラウザがファイルを開いて画面が消えないようにする
  let dragT; const isFile = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  document.addEventListener('dragover', e => { if (!isFile(e)) return; e.preventDefault(); document.body.classList.add('dragging'); clearTimeout(dragT); dragT = setTimeout(() => document.body.classList.remove('dragging'), 300); });
  document.addEventListener('drop', e => { if (!isFile(e)) return; e.preventDefault(); document.body.classList.remove('dragging'); const f = e.dataTransfer.files; if (!f.length || $('#ask').open) return; if (sh) return toast('開いている入力画面を閉じてから、もう一度置いてください'); if (f.length > 1) return toast('ファイルは1つずつ置いてください'); takeFile(f[0]); });
  let vft;
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.s) { setup[t.dataset.s] = t.value; if (t.dataset.s === 'base') { $('#uprev').innerHTML = unitPrev(); rdraw(); } else if (t.dataset.s === 'room' || t.dataset.s === 'db') rosterLoad(); }
    else if (t.id === 'q') { ui.q = t.value; $('#plist').innerHTML = plist(); }
    else if (t.id === 'cq') { ui.cq = t.value; $('#clist').innerHTML = clist(); }
    else if (t.id === 'vfall') { clearTimeout(vft); vft = setTimeout(() => { const x = t.value.trim(); if (x && sh && sh.voice) { t.value = ''; sh.voice(x, [x]); } }, 900); }
    else if (sh && sh.onInput) sh.onInput(e);
  });
  document.addEventListener('focusin', e => { if (sh && e.target.dataset && e.target.dataset.f) sh.focusK = e.target.dataset.f; });
  document.addEventListener('keydown', e => {
    if (e.isComposing) return; const el = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && el.dataset && el.dataset.a === 'region' && el.tagName === 'path') { e.preventDefault(); return A.region(el.dataset); }
    if (!sh || $('#ask').open) return;
    if (e.key === 'Escape') closeSheet();
    else if (e.key === 'Enter' && el.id === 'inp' && el.tagName === 'INPUT') sh.save();
    else if (e.key === 'Tab') { // シートの外へ出さない
      const f = [...$('#sheet').querySelectorAll('button:not(:disabled),input,textarea')], a = document.activeElement; if (!f.length) return;
      if (e.shiftKey && (a === f[0] || a === $('#sheet'))) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && a === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  addEventListener('popstate', () => { // 端末の「戻る」
    if (/^#(.*&)?[rhg]=/.test(location.hash)) return location.reload(); // 開いているタブで参加用リンクを開いたとき
    if (sh) closeSheet(); else if (ui.gp) A.gateClose(); else if (ui.master) A.masterClose(); else if (ui.pid) A.back(); else return history.back();
    history.pushState({ tri: 1 }, '');
  });
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (me && !sh && ui.table === null && !['q', 'cq'].includes(document.activeElement.id)) render(true); }, 200); });

  setInterval(goalAlert, 15000);
  setInterval(() => { if (me && !sh && !setup.edit && !document.hidden) render(true); }, 60000); // 経過時間の更新

  /* ---------- 起動 ---------- */
  const h = new URLSearchParams(location.hash.slice(1)), ht = (h.get('h') || '').toUpperCase(), gt = (h.get('g') || '').toUpperCase(), r = ht || (h.get('r') || '').toUpperCase(), old = !ht && h.get('as') === 'hosp';
  try { me = JSON.parse(sessionStorage.getItem('tri:me')); } catch (e) { me = null; }
  me = me || ls.get('tri:me', null);
  if (me && me.role === 'hosp' && !me.iso) { const x = me.room; PH.forget(x); S.forget(x); me = null; ui.note = OLDQR; try { sessionStorage.removeItem('tri:me'); localStorage.removeItem('tri:me'); } catch (e) { /* noop */ } } // 前の版で全員分を見ていた端末
  { const p0 = ls.get('tri:prof', null); if (p0) { ['role', 'base', 'kind', 'name', 'qual'].forEach(k => { if (typeof p0[k] === 'string') setup[k] = p0[k]; }); if (!ROLES[setup.role] || setup.role === 'hosp') setup.role = 'field'; setup.saved = true; } }
  if (ROOM.test(gt)) { const db = h.get('db') || CFG.dbUrl || ''; if (validDb(db)) { ls.set('tri:gate', { code: gt, db, name: (gate() || {}).code === gt ? gate().name : '' }); if (me) setTimeout(() => toast('共通QRを覚えました。今の災害から抜けると、進行中の一覧が出ます'), 500); } }
  if (old) { if (!me) ui.note = OLDQR; } // 前の版の医療機関用QR：災害コードが入っているので使わない
  else if (ROOM.test(r) && (!me || me.room !== r)) {
    const db = h.get('db') || CFG.dbUrl || ''; if (me) Object.assign(setup, prof());
    Object.assign(setup, { mode: 'join', room: r, db: validDb(db) ? db : '' }, ht ? { role: 'hosp', lock: true } : setup.role === 'hosp' ? { role: 'field' } : {}); me = null;
  }
  history.replaceState(null, '', location.pathname + location.search); history.pushState({ tri: 1 }, '');
  if (me && me.room) begin(); else { me = null; render(); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
})();
