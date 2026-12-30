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
  const ROLES = { field: '現場隊員', hq: '指揮本部', dispatch: '司令課' };
  const ST = { wait: '待機', moving: '搬送中', arrived: '病院到着' };
  const HST = { open: '受入可', check: '確認中', closed: '受入不可' };
  const KINDS = ['救急車', 'ヘリ', '大型バス', 'その他'];
  const DST = ['検討中', '要請済', '出動', '現場到着', '活動終了'];
  const PLACES = ['現場', '傷病者集積場所', '現場救護所', '救護所'];

  /* ---------- 状態 ---------- */
  let me = null, drafts = {}, known = null, sh = null; // sh: 開いているシート
  const ui = { tab: 'tag', pid: null, face: 'front', side: 'f', cat: '', wait: false, q: '', table: null, sel: new Set(), torn: null };
  const can = { triage: () => me.role === 'field', hospital: () => me.role === 'dispatch', transport: () => me.role !== 'field' };
  const saveMe = () => { try { sessionStorage.setItem('tri:me', JSON.stringify(me)); } catch (e) { /* noop */ } ls.set('tri:me', me); };
  const saveDrafts = () => { if (!ls.set('tri:drafts:' + me.room, drafts)) toast('端末に下書きを保存できません。空き容量を確認してください'); };
  const reg = id => (S.data.patients || {})[id];
  const patient = id => drafts[id] || (reg(id) ? Object.assign({}, reg(id), { id }) : null);
  const list = o => Object.entries(o || {}).filter(([, v]) => v && typeof v === 'object').map(([id, v]) => Object.assign({}, v, { id }));
  const hosp = id => (S.data.hospitals || {})[id], veh = id => (S.data.vehicles || {})[id];
  const tagNo = p => T.bandState(p).code || `${p.unit || '?'}-${p.no || '?'}`;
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
  const flags = p => { const b = bandNote(p), v = review(p), k = T.bandState(p); return (b ? ` <em class="flag ${k.urgent || k.conflict.length ? 'urg' : ''}">${esc(b)}</em>` : '') + (v ? ` <em class="flag rev">${esc(v)}</em>` : ''); };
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
  let rec = null;
  const micBtn = (label = '音声で入力') => `<button class="mic" data-a="mic" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 0-7 0v6A3.5 3.5 0 0 0 12 15zm6-3.5a6 6 0 0 1-12 0H4a8 8 0 0 0 7 7.94V22h2v-2.56a8 8 0 0 0 7-7.94z"/></svg><span>${label}</span></button><p class="vmsg" id="vmsg" aria-live="polite"></p>`;
  const vmsg = t => { const e = $('#vmsg'); if (e) e.textContent = t; };
  function stopVoice() { if (rec) { const r = rec; rec = null; r.onresult = r.onend = r.onerror = null; try { r.abort(); } catch (e) { /* noop */ } } const m = $('.mic.on'); if (m) m.classList.remove('on'); }
  function startVoice(cb) {
    if (rec) { try { rec.stop(); } catch (e) { stopVoice(); } return; }
    if (!SR) { vmsg('このブラウザは音声入力に未対応です。文字入力欄を選び、キーボードのマイクを使ってください。'); return; }
    const r = rec = new SR(); let fin = '', bad = '';
    r.lang = 'ja-JP'; r.interimResults = true; r.maxAlternatives = 1;
    r.onresult = e => { fin = Array.from(e.results, x => x[0].transcript).join(''); vmsg('「' + fin + '」'); };
    r.onerror = e => { bad = e.error; };
    r.onend = () => {
      stopVoice();
      if (fin) cb(fin);
      else vmsg(bad === 'not-allowed' || bad === 'service-not-allowed' ? 'マイクが許可されていません。ブラウザの設定で許可してください。'
        : bad === 'network' ? '音声認識に接続できません（通信が必要です）。' : '聞き取れませんでした。もう一度押して話してください。');
    };
    try { r.start(); const m = $('.mic'); if (m) m.classList.add('on'); vmsg('お話しください…'); } catch (e) { stopVoice(); vmsg('音声入力を開始できませんでした。'); }
  }

  /* ---------- QRカード ---------- */
  // QRの中身は番号だけ（個人情報は入れない）
  const bandOf = t => { const m = String(t || '').normalize('NFKC').toUpperCase().trim().match(/^(?:TRIAGE:)?([A-Z0-9]{4})[-\s]?(\d{3})$/); return m ? `${m[1]}-${m[2]}` : null; };
  const oldBands = p => { const s = T.bandState(p); return s.bands.map(b => b.code).filter(b => b !== s.code); };
  // 番号から負傷者を探す。付け替え前の古いカードでも同じ人が開く
  const findBand = b => { const d = list(drafts).find(p => p.band === b), ps = list(S.data.patients); return d || ps.find(p => T.bandState(p).code === b) || ps.find(p => oldBands(p).includes(b)) || null; };
  const tearT = c => c === '3' ? 'カードはもぎらず、そのまま装着してください' : `カードを ${N(c)}が一番下になるようにもぎってください`;
  const bandPid = b => 'b' + b.replace('-', '');
  function qrSvg(text, margin = 0) { const q = window.qrcode(0, 'Q'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin, scalable: true }); }
  function scanSheet(o = {}) {
    const onBand = o.onBand || openBand;
    let stream = null, on = true, raf = 0; const cv = document.createElement('canvas');
    openSheet({
      title: o.title || 'QRカードを読み取る', prev: o.prev, onCancel: o.onCancel,
      body: () => `${o.lead || ''}<div class="cam"><video id="vid" playsinline muted></video><i></i></div><p class="vmsg" id="vmsg" aria-live="polite">カメラを準備しています…</p>
        <div class="inline"><label for="inp">番号で入力</label><input id="inp" placeholder="AB12-001" autocapitalize="characters" autocomplete="off">${btn('saveInp', '開く')}</div>`,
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
          if (r && r.data) { const b = bandOf(r.data); if (b) { if (navigator.vibrate) navigator.vibrate(80); onBand(b); } else vmsg('負傷者用カードのQRではありません。'); }
        };
        raf = requestAnimationFrame(loop);
      },
      onClose() { on = false; cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach(t => t.stop()); },
      save() { const b = bandOf($('#inp').value); if (!b) return vmsg('「AB12-001」の形で入力してください。'); onBand(b); }
    });
  }
  function openBand(b) {
    const p = findBand(b);
    if (p) { ui.pid = p.id; ui.face = 'front'; closeSheet(); toast(oldBands(p).includes(b) && !T.bandState(p).conflict.length ? `${b} は×を付けた古いカードです。いまの番号は ${tagNo(p)} です` : `${b} を開きました`); scrollTo(0, 0); return; }
    if (!can.triage()) { vmsg(`${b} はまだ登録されていません。`); return; }
    const n = T.living(S.data).filter(x => T.bandState(x).pending).length;
    if (!n) { closeSheet(); newDraft(b); return; }
    // 付け替えたのに読み取りを忘れたカードを、別人として二重登録しないための確認
    openSheet({ title: `${b} は未登録です`, body: () => `<button class="bigopt" data-a="bandNew" data-v="${b}"><b>新しい負傷者</b><span>この人のタッグを作ります</span></button><button class="bigopt" data-a="bandSwap" data-v="${b}"><b>付け替えたカード</b><span>カード未装着の人が${n}名います。続けて古いカードを読み取ります</span></button>` });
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
  const attachPatch = (p, to, seq, from) => ({ [`patients/${p.id}/attach/${uid('a')}`]: { from: from || T.bandState(p).code, to, at: Date.now(), seq, by: me.name || '', org: me.org || me.unit || '' } });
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
    const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', batch = [...crypto.getRandomValues(new Uint8Array(4))].map(x => A[x % 31]).join('');
    const one = i => {
      const c = `${batch}-${String(start + i).padStart(3, '0')}`;
      return `<div class="card1"><span class="ho"></span><span class="tr1">訓練用</span><div class="un"><small>部隊名</small><b>${esc(unit)}</b></div><div class="mid"><span class="qq">${qrSvg('TRIAGE:' + c)}</span><div class="nn"><small>No.</small><b>${start + i}</b><em>${c}</em></div></div><div class="st1">${T.CAT_KEYS.map(k => `<i class="c${k}">${T.CATS[k].sym}</i>`).join('')}</div></div>`;
    };
    let html = ''; for (let i = 0; i < n; i += 10) html += `<div class="page">${Array.from({ length: Math.min(10, n - i) }, (_, k) => one(i + k)).join('')}</div>`;
    $('#print').innerHTML = html; window.print();
  }
  function bandsSheet() {
    formSheet('QRカードを印刷', [{ k: 'unit', l: '部隊名（空欄なら手書き用の余白）', ph: '例 南第2P' }, { k: 'start', l: '始めの番号', t: 'step' }, { k: 'n', l: '枚数', t: 'step' }], { unit: me.unit || '', start: 1, n: 10 }, v => {
      const n = T.capNum(v.n), a = T.capNum(v.start); if (n < 1 || n > 200) return '1〜200枚で指定してください。'; if (a < 1 || a + n - 1 > 999) return '番号は1〜999にしてください。';
      closeSheet(); printCards(String(v.unit || '').trim(), a, n);
    }, null, true);
  }

  /* ---------- 1項目の入力シート ---------- */
  function editSheet(o) {
    openSheet({
      title: o.title,
      body() {
        if (o.options) return `<div class="opts">${o.options.map((x, i) => `<button class="opt ${String(x.v) === String(o.value) ? 'sel' : ''}" data-a="optPick" data-i="${i}">${esc(x.label)}</button>`).join('')}</div>${micBtn()}${o.value ? '<button class="link" data-a="optClear">選択を消す</button>' : ''}`;
        const dt = o.type === 'datetime';
        return `${o.quick ? `<div class="chips">${o.quick.map(q => `<button class="chip" data-a="quick" data-v="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : ''}<input id="inp" type="${dt ? 'datetime-local' : 'text'}" ${o.mode ? `inputmode="${o.mode}"` : ''} value="${esc(o.value)}" placeholder="${esc(o.ph)}" aria-label="${esc(o.title)}" autocomplete="off" ${o.quick ? '' : 'autofocus'}>${dt ? '' : micBtn()}`;
      },
      foot: o.options ? null : () => btn('saveInp', '保存', 'pri big'),
      pick(v) { closeSheet(); o.onSave(v); },
      optPick(i) { this.pick(o.options[i].v); },
      save() { this.pick($('#inp').value.trim()); },
      voice(t) {
        if (o.options) { const m = T.matchOption(t, o.options); if (m) { this.pick(m.v); toast(`音声：${m.label}`); } else vmsg(`「${t}」は選択肢に当てはまりません。`); return; }
        const i = $('#inp'), n = T.normNum(t), num = T.parseNumber(t);
        if (o.mode === 'tel') i.value = n.replace(/[^\d-]/g, '');
        else if (o.mode === 'numeric') { if (num !== null) i.value = /代/.test(n) ? num + '代' : num; }
        else i.value = t.replace(/[。、]$/, '');
        vmsg(`「${t}」 内容を確かめて保存してください。`);
      }
    });
  }

  /* ---------- 負傷者（タッグ）の編集 ---------- */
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
    drafts[id] = Object.assign({ id, draft: true, unit: me.unit, createdAt: Date.now(), rounds: { [uid('r')]: who() } }, band ? { band } : { no: nextNo(me.unit) });
    saveDrafts(); ui.pid = id; ui.face = 'front'; ui.tab = 'tag'; render(); scrollTo(0, 0);
  }
  const F2 = a => a.map(v => ({ v, label: v }));
  const FIELD = {
    unit: () => ({ title: '部隊名' }), no: () => ({ title: 'No.', mode: 'numeric' }),
    name: () => ({ title: '氏名', quick: ['不詳'] }),
    age: () => ({ title: '年齢', mode: 'numeric', quick: ['乳児', '10代', '20代', '30代', '40代', '50代', '60代', '70代', '80代', '90代', '不明'], ph: '例 44' }),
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
    if (k === 'no' && p.band) return toast('番号はQRカードの番号です');
    const t = p.tr || {};
    if ((k === 'carrier' && t.vehicleId) || (k === 'hospitalText' && t.hospitalId)) return toast('搬送調整で決められています。変更は指揮本部・司令課が行います');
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
      const n = nextNo(d.unit); if (await ask(`No.${d.no} は同じ部隊の別の負傷者に使われています。No.${n} に変更しますか？`, `No.${n} にする`, 'このまま登録')) d.no = n;
    }
    const o = S.clone(d), hit = d.band && list(S.data.patients).find(p => T.bandState(p).bands.some(x => x.code === d.band)), pid = hit ? hit.id : id, base = reg(pid), patch = {}; delete o.draft; delete o.id;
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
    toast(d.band ? `一覧へ反映しました。${tearT(c)}` : `${tagNo(o)} を負傷者一覧へ反映しました`);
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
    walk: { q: '歩けますか', o: [{ v: true, label: '歩ける', say: ['はい', '歩行可能'] }, { v: false, label: '歩けない', say: ['いいえ', '歩行不能'] }] },
    breath: { q: '自発呼吸はありますか', o: [{ v: true, label: '呼吸あり', say: ['あり', 'ある', 'はい'] }, { v: false, label: '呼吸なし', say: ['なし', 'ない', 'いいえ'] }] },
    airway: { q: '気道確保で自発呼吸が出ましたか', o: [{ v: true, label: '呼吸が出た', say: ['出た', 'あり', 'はい'] }, { v: false, label: '呼吸なし', say: ['なし', '出ない', 'いいえ'] }] },
    circ: { q: '橈骨動脈は触れますか', hint: '循環不全の徴候：皮膚の蒼白・冷汗、微弱な脈、頻脈、毛細血管再充満時間2秒超。乳幼児では上腕動脈なども参考にします。', o: [{ v: 'ok', label: '触れる', say: ['はい', '触知可能'] }, { v: 'none', label: '触れない', say: ['いいえ', '触知不可', '触知不能'] }, { v: 'poor', label: '触れるが循環不全の徴候あり', say: ['循環不全'] }] },
    obey: { q: '簡単な指示に応じますか', hint: '例：「手を握ってください」', o: [{ v: true, label: '応じる', say: ['はい'] }, { v: false, label: '応じない', say: ['いいえ'] }] }
  };
  function startSheet(id) {
    const a = {}, trail = [], C = T.CRITERIA.start;
    const go = (k, v) => { a[k] = v; trail.push(k); drawSheet(); $('#sheet').focus(); };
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
        return patient(id).draft ? btn('stDone', '1次トリアージ完了（一覧へ反映）', 'pri big') + btn('stTag', '先に他の項目を記入する', 'big') : recFoot(patient(id), T.evalStart(a).cat, 'rec');
      },
      optPick(i) { const k = T.evalStart(a).next; go(k, Q[k].o[i].v); },
      band(v) { delete a.rr; go('rrBand', v); },
      save() { const n = T.parseNumber($('#inp').value); if (n === null || n > 150) return vmsg('呼吸数を数字で入力してください。'); go('rr', n); },
      back1() { delete a[trail.pop()]; drawSheet(); },
      voice(t) {
        const k = T.evalStart(a).next; if (!k) return;
        if (k === 'rr') { const n = T.parseNumber(t); if (n !== null) { $('#inp').value = n; vmsg(`${n}回/分　よければ「次へ」を押してください。`); } else vmsg(`「${t}」から数を読み取れません。`); return; }
        const m = T.matchOption(t, Q[k].o); if (m) { toast(`音声：${m.label}`); go(k, m.v); } else vmsg(`「${t}」は選択肢に当てはまりません。`);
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
      voice(t) { const g = T.parseVitals(t); if (!Object.keys(g).length) return vmsg(`「${t}」からバイタルを読み取れません。`); Object.assign(s.v, g); drawSheet(); vmsg(`読み取り：${T.vitalsText(g).join('、')}　値を確かめてください。`); },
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
    const times = rs.filter(r => Number(r.at)).slice(-3).map(r => { const d = new Date(Number(r.at)), H = d.getHours(); return `<span class="tm">${d.getMonth() + 1}月${d.getDate()}日 ${circ(H < 12, 'AM')}${circ(H >= 12, 'PM')} <b>${H > 12 ? H - 12 : H}</b>時<b>${d.getMinutes()}</b>分</span>`; }).join('');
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
    const bs = T.bandState(p), bd = bs.code && (isLast ? bs.code : bs.at[(rs.filter(r => r.cat).pop() || {}).id] || bs.code), no = bd ? `<b class="no">${esc(bd.slice(5))}</b><small class="bid">${esc(bd)}</small>` : `<b class="no">${esc(p.no)}</b>`;
    return `<article class="tag ${p.draft ? 'init' : 'site'} ${isLast ? '' : 'crossed'}"><div class="paper"><div class="hole"></div>
      <div class="thead"><span>（部隊名：${ed && p.draft ? `<button class="inl" data-a="edit" ${did(p.id)} data-k="unit">${esc(p.unit) || empty}</button>` : `<b>${esc(p.unit)}</b>`}）</span><span class="org"><small>（${p.draft ? '初期情報用' : '災害現場用'}）</small><b>${esc(CFG.orgName)}</b></span></div>
      <div class="box">
        <div class="r r1">${cell('no', p.band ? 'カードNo.' : 'No.', no)}${cell('name', '氏名(Name)', esc(p.name), '', true)}${cell('age', '年齢(Age)', p.age ? `<b class="ag">${esc(p.age)}</b>` : '', 'y')}${cell('sex', '性別(Sex)', `${circ(p.sex === 'M', '男(M)')}${circ(p.sex === 'F', '女(F)')}`, 'y stack')}</div>
        <div class="r r2">${cell('addr', '住所(Address)', esc(p.addr), '', true)}${cell('tel', '電話(Phone)', esc(p.tel), '', true)}</div>
        <div class="r r3">${cell('at', 'トリアージ実施月日・時刻', times || (ed ? '<i class="nil">判定時に自動記入</i>' : ''), 'y')}${cell('by', 'トリアージ実施者氏名', uniq('by', 3), 'y')}</div>
        <div class="r r2b">${cell('carrier', '搬送機関名', esc(vName(p)), '', true)}${cell('hospitalText', '収容医療機関名', esc(hName(p)), '', true)}</div>
      </div><div class="box">
        <div class="r r5">${cell('place', 'トリアージ実施場所', uniq('place', 2), 'y')}${cell('cat', 'トリアージ区分', `<span class="cats">${cats}</span>`, 'y')}</div>
        <div class="r r6">${cell('org', 'トリアージ実施機関(実施隊名)', uniq('org', 3), 'y')}${cell('qual', '', ['医師', '救急救命士', 'その他'].map(q => circ(L.qual === q, q)).join(''), 'y stack sm')}</div>
        <div class="r r7">${cell('rescue', '救助活動', `<span>${circ(p.rescue === '有', '有')}・${circ(p.rescue === '無', '無')}</span>`, 'y')}${cell('rescuePlace', '救出場所', esc(p.rescuePlace), 'y', true)}${cell('rescueTeam', '救出隊名', esc(p.rescueTeam), 'y nb', true)}${cell('rescueKind', '', ['消防隊', '救助隊', '救急隊'].map(q => circ(p.rescueKind === q, q)).join(''), 'y stack sm')}</div>
        <div class="r r8">${cell('note', '症状等・特記事項', notes)}</div>
      </div></div><div class="strips">${left.map(c => strip(c)).join('')}${torn.map(c => strip(c, 1)).join('')}</div></article>`;
  }
  function viewPatient() {
    const p = patient(ui.pid); if (!p) { ui.pid = null; return viewMain(); }
    const tags = T.splitTags(p), ed = can.triage() && !p.voided, c = T.catOf(p), D = did(p.id), t = p.tr || {}, nb = B.entries(p).length + photosOf(p).length;
    const miss = [['age', '年齢'], ['sex', '性別'], ['rescue', '救助活動']].filter(([k]) => !p[k]);
    const acts = !ed ? '' : `<div class="acts">${p.draft ? btn('start', 'START法で判定', c === null ? 'pri' : '', D) + btn('pat', 'PAT法', '', D) : btn('pat', 'PAT法で再判定', 'pri', D) + btn('start', 'START法', '', D)}${btn('bulk', 'まとめて音声', '', D)}</div>`;
    const dock = p.draft ? `<div class="dock">${miss.length ? `<p>未記入の優先項目 ${miss.map(([k, l]) => `<button class="chip" data-a="edit" ${D} data-k="${k}">${l}</button>`).join('')}</p>` : ''}<button class="btn pri big" data-a="complete" ${D} ${c === null ? 'disabled' : ''}>${c === null ? '区分を判定すると完了できます' : 'トリアージ完了（一覧へ反映）'}</button></div>`
      : ed ? `<div class="dock">${btn('scan', '次の負傷者のQRを読む', 'pri big')}</div>` : '';
    const hist = T.byEntry(p).filter(r => r.cat).reverse();
    return `<div class="detail"><button class="link" data-a="back">← 戻る</button>${p.voided ? '<p class="warn">誤登録として取り消されたタッグです。集計には入りません。</p>' : ''}${review(p) ? `<p class="warn">${esc(review(p))}</p>` : ''}${acts}
      <div class="cols"><div>${p.draft ? '' : `<p class="since">${hm(lastR(p).at)} 判定（${ago(p) || '―'}）　${trendT(p, 6)}　${hist.length}回</p>`}${bandGuide(p)}<div class="seg">${[['front', '表面（タッグ）'], ['back', `裏面（人体図・写真）${nb ? ' ' + nb : ''}`]].map(([k, l]) => `<button class="${ui.face === k ? 'sel' : ''}" aria-pressed="${ui.face === k}" data-a="face" data-v="${k}">${l}</button>`).join('')}</div>
      ${ui.face === 'back' ? backHTML(p, ed) : tagHTML(p, tags.length - 1, ed) + (tags.length > 1 ? `<details class="old"><summary>先に装着したタッグ（${tags.length - 1}枚）</summary>${tags.slice(0, -1).map((_, i) => tagHTML(p, i, false)).reverse().join('')}</details>` : '')}</div>
      ${p.draft ? '' : `<aside><section class="card"><h3>搬送</h3><dl class="kv"><dt>順位</dt><dd>${esc(t.order || '未定')}</dd><dt>搬送先</dt><dd>${esc(hName(p) || '未定')}</dd><dt>搬送部隊</dt><dd>${esc(vName(p) || '未定')}</dd><dt>状況</dt><dd>${ST[t.status] || ST.wait}</dd></dl>${can.transport() && !p.voided ? btn('assign', '搬送を決める', 'pri', D) : ''}</section>
      <section class="card"><h3>判定の経過（${hist.length}回）</h3><p class="tl2"><b>${trendT(p, 9)}</b>　最終判定から${ago(p) || '―'}</p><ol class="hist">${hist.map(r => `<li>${catChip(r.cat)}<div><b>${hm(r.at)}　${esc(r.method)}${r.method === '直接' ? '選択' : '法'}</b><br>${esc([].concat(r.findings || []).join('、'))}<br><span class="mut">${esc([r.org, r.by, r.qual, r.place].filter(Boolean).join('・'))}</span></div></li>`).join('')}</ol>${list(p.attach).length ? `<h3>カードの付け替え</h3><ul class="inj">${list(p.attach).sort((x, y) => y.seq - x.seq).map(x => `<li>${esc(x.from)} → ${esc(x.to)}<small>${esc([x.org, hm(x.at)].filter(Boolean).join('　'))}</small></li>`).join('')}</ul>` : ''}</section>
      <button class="link dng" data-a="void" ${D}>${p.voided ? '取り消しを戻す' : '誤登録として取り消す'}</button></aside>`}
      </div>${p.draft ? `<button class="link dng" data-a="dropDraft" ${D}>この下書きを捨てる</button>` : ''}${dock}</div>`;
  }

  /* ---------- 各画面 ---------- */
  function lastNote(p) {
    return T.byEntry(p).filter(r => r.findings).map(r => ({ at: r.seq, t: [].concat(r.findings).join('、') })).concat(list(p.notes).map(n => ({ at: n.at, t: n.text })), B.entries(p).map(([k, v]) => ({ at: v.at, t: B.text(k, v) })))
      .sort((x, y) => y.at - x.at).map(x => x.t).join('／');
  }
  const pcard = (p, extra = '', mark = '') => `<button class="pcard" data-a="open" ${did(p.id)}>${catChip(T.catOf(p))}<span><b>${esc(tagNo(p))}</b>${mark}　<span class="mut">${esc(p.unit)}</span>　${whoT(p)}<small>${esc(lastNote(p))}</small>${extra}</span></button>`;
  function viewTag() {
    const ds = list(drafts), mine = T.living(S.data).filter(p => p.unit === me.unit).sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
    return `<button class="btn pri huge" data-a="scan">QRカードを読み取る</button>${btn('new', 'カードなしでタッグを作る', 'big')}
      ${ds.length ? `<h2>記入中（まだ一覧に出ていません）</h2>${ds.map(p => pcard(p)).join('')}` : ''}
      <h2>${esc(me.unit)} のタッグ</h2>${mine.length ? mine.map(p => pcard(p)).join('') : '<p class="mut">まだありません。負傷者に付けたカードのQRを読み取って始めてください。</p>'}`;
  }
  const prio = c => c === '0' ? 9 : Number(c);
  const firstAt = p => (T.byEntry(p)[0] || {}).at || 0;
  const byPrio = (a, b) => prio(a.cat) - prio(b.cat) || firstAt(a) - firstAt(b);
  const ordOf = p => Number((p.tr || {}).order) || 1e9;
  const sorted = ps => ps.sort((a, b) => ordOf(a) - ordOf(b) || byPrio(a, b));
  const isWait = p => !p.tr || !p.tr.status || p.tr.status === 'wait';
  const isTable = () => ui.table === null ? innerWidth >= 860 : ui.table;
  function tiles() {
    const ps = T.living(S.data), n = f => ps.filter(f).length;
    return `<div class="tiles"><button class="tile all ${ui.cat === '' ? 'sel' : ''}" data-a="fcat" data-c=""><small>負傷者</small><b>${ps.length}</b><small>未搬送 ${n(isWait)}</small></button>${['1', '2', '3', '0'].map(c => `<button class="tile c${c} ${ui.cat === c ? 'sel' : ''}" aria-pressed="${ui.cat === c}" data-a="fcat" data-c="${c}"><small>${T.CATS[c].sym} ${T.CATS[c].color}</small><b>${n(p => p.cat === c)}</b><small>未搬送 ${n(p => p.cat === c && isWait(p))}</small></button>`).join('')}</div>`;
  }
  function plist() {
    const all = T.living(S.data), dup = {}, q = ui.q.trim().toLowerCase(); all.forEach(p => { const k = tagNo(p); dup[k] = (dup[k] || 0) + 1; });
    const ps = all.filter(p => (!ui.cat || p.cat === ui.cat) && (!ui.wait || isWait(p)) && (!ui.pend || bandNote(p)) && (!q || [tagNo(p), ...oldBands(p), p.unit, p.name, p.addr, lastNote(p), p.rescuePlace, hName(p)].join(' ').toLowerCase().includes(q))).sort(byPrio);
    if (!ps.length) return `<p class="empty">${all.length ? '条件に合う負傷者はいません。' : 'まだ負傷者は登録されていません。1次トリアージが完了すると、ここに表示されます。'}</p>`;
    const mark = p => (oldBands(p).length ? ` <small class="was-no">旧 ${esc(oldBands(p).join('、'))}</small>` : '') + (dup[tagNo(p)] > 1 ? ' <em class="dup">番号重複</em>' : '') + flags(p);
    if (!isTable()) return ps.map(p => pcard(p, `<small class="tr">${T.trend(p).length > 1 ? trendT(p) + '　' : ''}${ago(p) ? '判定から' + ago(p) + '　' : ''}${ST[(p.tr || {}).status] || ST.wait}　${esc(hName(p) || '搬送先未定')}　${esc(vName(p))}${photosOf(p).length ? '　写真' + photosOf(p).length : ''}</small>`, mark(p))).join('');
    const COL = ['区分', '番号', '部隊名', '氏名', '年齢', '性別', '症状等・特記事項', '初回', '前回', '推移', '回数', '経過', '搬送順位', '搬送先', '搬送部隊', '状況', '実施者', '実施機関', '実施場所', '救助', '救出場所', '救出隊名', '住所', '電話', '写真'];
    const rr = r => r ? `${T.CATS[r.cat].sym} <span class="mut">${hm(r.at)}</span>` : '―';
    return `<div class="twrap" data-keep="pt"><table class="grid"><thead><tr>${COL.map(c => `<th scope="col">${c}</th>`).join('')}</tr></thead><tbody>${ps.map(p => {
      const rs = T.byEntry(p).filter(r => r.cat), L = rs[rs.length - 1], t = p.tr || {};
      return `<tr data-a="open" ${did(p.id)}><td>${catChip(p.cat)}</td><td><button class="tl">${esc(tagNo(p))}</button>${mark(p)}</td>${[p.unit, p.name, p.age, sexT(p.sex)].map(v => `<td>${esc(v)}</td>`).join('')}<td class="wd">${esc(lastNote(p))}</td><td>${rr(rs[0])}</td><td>${rr(rs[rs.length - 2])}</td><td>${trendT(p)}</td><td class="n">${rs.length}</td><td>${ago(p)}</td>${[t.order, hName(p), vName(p), ST[t.status] || ST.wait, L.by, L.org, L.place, p.rescue, p.rescuePlace, [p.rescueTeam, p.rescueKind].filter(Boolean).join(' '), p.addr, p.tel, photosOf(p).length || ''].map(v => `<td>${esc(v)}</td>`).join('')}</tr>`;
    }).join('')}</tbody></table></div>`;
  }
  const viewPatients = () => `<h1>負傷者一覧表</h1><div id="tiles">${tiles()}</div>
      <div class="tools"><input id="q" type="search" placeholder="番号・氏名・症状で探す" value="${esc(ui.q)}" aria-label="負傷者を探す"><button class="chip" data-a="scan">QRで探す</button><button class="chip ${ui.wait ? 'sel' : ''}" aria-pressed="${ui.wait}" data-a="fwait">未搬送のみ</button>${T.living(S.data).some(bandNote) || ui.pend ? `<button class="chip ${ui.pend ? 'sel' : ''}" aria-pressed="${!!ui.pend}" data-a="fpend">カード未装着・要確認</button>` : ''}<button class="chip" data-a="ttoggle">${isTable() ? '簡易表示' : '表で表示'}</button><button class="chip" data-a="csv">CSV</button></div><div id="plist">${plist()}</div>`;
  function viewHospitals() {
    const hs = list(S.data.hospitals).sort((a, b) => (Number(a.eta) || 999) - (Number(b.eta) || 999)), load = T.hospitalLoad(S.data), ed = can.hospital(), KS = ['1', '2', '3'];
    const cap = (h, c) => T.capNum(h[T.CAP_KEY[c]]), use = (h, c) => (load[h.id] || {})[c] || 0, rem = (h, c) => T.remaining(h, load[h.id], c);
    const tot = (c, f) => hs.reduce((s, h) => s + (h.status === 'closed' ? 0 : f(h, c)), 0);
    const th = l => `<th scope="col" rowspan="2">${l}</th>`;
    return `<h1>医療機関情報一覧表</h1>${ed ? btn('hosp', '＋ 病院を追加', 'pri') : '<p class="mut">病院情報は司令課が入力します。</p>'}
      ${hs.length ? `<div class="twrap" data-keep="ht"><table class="grid hos"><thead><tr>${th('病院名')}${th('受入')}${KS.map(c => `<th scope="colgroup" colspan="3" class="hc c${c}">${T.CATS[c].sym} ${T.CATS[c].color}</th>`).join('')}${['所要', 'ヘリ', '派遣可能医師', '電話', '備考', '更新'].map(th).join('')}</tr>
      <tr>${KS.map(() => '<th scope="col">受入可</th><th scope="col">割当</th><th scope="col">残り</th>').join('')}</tr></thead><tbody>
      ${hs.map(h => `<tr class="${h.status === 'closed' ? 'off' : ''}" ${ed ? `data-a="hosp" ${did(h.id)}` : ''}><th scope="row">${ed ? `<button class="tl">${esc(h.name)}</button>` : esc(h.name)}</th><td><span class="st ${esc(h.status)}">${HST[h.status] || HST.check}</span></td>${KS.map(c => `<td class="n">${cap(h, c)}</td><td class="n">${use(h, c)}</td><td class="n rem ${rem(h, c) < 0 ? 'over' : ''}">${rem(h, c)}</td>`).join('')}<td class="n">${h.eta ? esc(h.eta) + '分' : ''}</td><td>${h.heli ? '可' : ''}</td><td class="n">${h.doctors ? esc(h.doctors) + '名' : ''}</td><td>${esc(h.tel)}</td><td class="wd">${esc(h.note)}</td><td class="mut">${hm(h.updatedAt)}</td></tr>`).join('')}
      </tbody><tfoot><tr><th scope="row" colspan="2">合計（受入不可を除く）</th>${KS.map(c => `<td class="n">${tot(c, cap)}</td><td class="n">${tot(c, use)}</td><td class="n rem">${tot(c, (h, k) => Math.max(0, rem(h, k)))}</td>`).join('')}<td colspan="6"></td></tr></tfoot></table></div><p class="hint">「割当」は搬送先に決めた人数です。区分が変わると自動で数え直します。</p>` : '<p class="empty">病院はまだ登録されていません。</p>'}`;
  }
  function viewTransport() {
    const ed = can.transport(), ps = T.living(S.data), load = T.hospitalLoad(S.data), hs = list(S.data.hospitals), vl = T.vehicleLoad(S.data), st = p => (p.tr || {}).status;
    const act = waiting(), mov = sorted(ps.filter(p => st(p) === 'moving')), arr = ps.filter(p => st(p) === 'arrived'), blk = ps.filter(p => p.cat === '0' && isWait(p));
    ui.sel.forEach(id => { if (!act.some(p => p.id === id)) ui.sel.delete(id); });
    const bal = ['1', '2', '3'].map(c => { const need = act.filter(p => p.cat === c && !hosp((p.tr || {}).hospitalId)).length, cap = hs.filter(h => h.status === 'open').reduce((s, h) => s + Math.max(0, T.remaining(h, load[h.id], c)), 0); return `<div class="bal">${catChip(c)}<div>搬送先未定 <b>${need}</b>名<br>受入可の残り <b>${cap}</b>名</div>${need > cap ? `<em>${need - cap}名分不足</em>` : ''}</div>`; }).join('');
    const row = (p, i, grp) => {
      const t = p.tr || {}, h = hosp(t.hospitalId), v = veh(t.vehicleId), D = did(p.id), E = ed && grp === 'act';
      return `<li class="trow">${E ? `<input type="checkbox" data-a="sel" ${D} ${ui.sel.has(p.id) ? 'checked' : ''} aria-label="${esc(tagNo(p))}を選ぶ">` : ''}<span class="ord">${grp === 'act' ? esc(t.order || '―') : ''}</span>${catChip(p.cat)}
        <button class="tmain" data-a="${ed ? 'assign' : 'open'}" ${D}><b>${esc(tagNo(p))}</b>　${whoT(p)}${flags(p)}<small>${esc([trendT(p), ago(p) && '判定から' + ago(p), lastNote(p)].filter(Boolean).join('　'))}</small><span class="to ${h ? '' : 'none'}">${h ? '→ ' + esc(h.name) : '搬送先未定'}${v ? '　' + esc(v.name) : h ? '　部隊未定' : ''}${grp === 'mov' && t.departAt ? `　${hm(t.departAt)}出発` : ''}${grp === 'arr' && t.arriveAt ? `　${hm(t.arriveAt)}到着` : ''}</span></button>
        ${E ? `<span class="mv"><button data-a="up" ${D} aria-label="順位を上げる" ${i === 0 ? 'disabled' : ''}>▲</button><button data-a="down" ${D} aria-label="順位を下げる" ${i === act.length - 1 ? 'disabled' : ''}>▼</button></span>` : ''}${E && h ? btn('stat', '搬送開始', 'sm', `data-s="moving" ${D}`) : ''}${ed && grp === 'mov' ? btn('stat', '病院到着', 'sm', `data-s="arrived" ${D}`) : ''}</li>`;
    };
    const ol = (a, g) => `<ol class="tlist">${a.map((p, i) => row(p, i, g)).join('')}</ol>`;
    const res = (a, act, f, none) => a.length ? `<ul class="res">${a.map(x => { const [k, n, r, s, o] = f(x); return `<li ${ed ? `data-a="${act}" ${did(x.id)}` : ''}><span class="kd">${esc(k)}</span>${ed ? `<button class="tl">${esc(n)}</button>` : `<b>${esc(n)}</b>`}<span class="${o ? 'over' : ''}">${esc(r)}</span><small>${esc(s)}</small></li>`; }).join('')}</ul>` : `<p class="empty">${none}</p>`;
    const head = (l, a) => `<div class="h2r"><h2>${l}</h2>${ed ? `<button class="chip" data-a="${a}">＋ 追加</button>` : ''}</div>`;
    return `<h1>搬送調整</h1>${ed ? '' : '<p class="mut">決定は指揮本部・司令課が行います。</p>'}<div class="bals">${bal}</div><div class="split"><div>
      <div class="h2r"><h2>搬送待ち（${act.length}名）</h2>${ed && act.length ? '<button class="chip" data-a="auto">区分順に仮の順位を付ける</button>' : ''}</div>
      ${act.length ? ol(act, 'act') : '<p class="empty">搬送を待っている負傷者はいません。</p>'}${mov.length ? `<h2>搬送中（${mov.length}名）</h2>${ol(mov, 'mov')}` : ''}${blk.length ? `<h2>区分0（${blk.length}名）</h2>${ol(blk, 'blk')}` : ''}${arr.length ? `<details><summary>病院到着（${arr.length}名）</summary>${ol(arr, 'arr')}</details>` : ''}
      </div><div>${head('搬送部隊', 'veh')}${res(list(S.data.vehicles), 'veh', v => { const n = vl[v.id] || 0, c = T.capNum(v.cap); return [v.kind, v.name, `${n}／${c}名`, v.note, n > c]; }, '救急車・ヘリ・大型バスなどを登録します。')}
      ${head('医師の現場投入', 'doc')}${res(list(S.data.doctors), 'doc', d => [d.status, d.team, d.count ? d.count + '名' : '', [d.place, d.note, hm(d.updatedAt) + '更新'].filter(Boolean).join('・')], 'DMAT・ドクターカーなどの投入を記録します。')}
      </div></div>${ed && ui.sel.size ? `<div class="dock">${btn('assignSel', `選んだ${ui.sel.size}名の搬送をまとめて決める`, 'pri big')}</div>` : ''}`;
  }
  const link = () => { const q = new URLSearchParams({ r: me.room }); if (me.db && me.db !== (CFG.dbUrl || '')) q.set('db', me.db); return location.protocol === 'file:' ? '' : `${location.origin}${location.pathname}#${q}`; };
  function viewSettings() {
    const card = (h, b) => `<section class="card"><h3>${h}</h3>${b}</section>`;
    return `<h1>設定</h1><div class="split"><div>
      ${card('ほかのスマホを参加させる', me.db ? `${link() ? `<div class="qr">${qrSvg(link(), 12)}</div>` : ''}<p class="code">${esc(me.room)}</p>${btn('copy', '参加用リンクをコピー')}<p class="hint">このリンクを知っている人は全員、記録を見て書き換えられます。</p>` : '<p>いまは<b>この端末の中だけ</b>で動いています。同じブラウザの別タブとは共有されます。</p><p>複数のスマホで共有するには、同期先（Firebase など）を設定してください。手順は README にあります。</p>')}
      ${card('QRカード', `<p>負傷者に付ける小さなカードを印刷します（A4に10枚）。QRの中身は番号だけです。</p>${btn('bands', 'カードを印刷する')}`)}
      </div><div>${card('自分の情報', `<dl class="kv"><dt>役割</dt><dd>${ROLES[me.role]}</dd><dt>部隊名</dt><dd>${esc(me.unit)}</dd><dt>実施隊名</dt><dd>${esc(me.org)}</dd><dt>氏名</dt><dd>${esc(me.name)}</dd><dt>資格</dt><dd>${esc(me.qual)}</dd></dl>${btn('profile', '変更する')}`)}
      ${card('同期', `<p>${syncText()}</p><p class="mut brk">${esc(me.db || '同期先なし')}</p>${me.db ? btn('sync', 'いま同期する') : ''}${S.bad ? btn('retry', `送れなかった${S.bad}件を再送`) : ''}`)}
      ${card('訓練データ', can.transport() ? `<p>${btn('sample', '見本データを入れる')}</p><p>${btn('reset', 'この災害の記録をすべて消す', 'dngb')}</p>` : '<p class="mut">見本データの投入と全消去は、指揮本部・司令課で行えます。</p>')}
      ${card('終了', `<p>${btn('leave', 'この災害から抜ける')}</p><p class="hint">抜けると、この端末に残った記録と写真も消えます。</p>`)}</div></div>`;
  }
  function syncText() {
    const p = S.pending ? `・未送信${S.pending}件` : '';
    return ({ local: '端末内のみ', connecting: '接続中' + p, online: S.pending ? `送信中${S.pending}件` : '同期済み', offline: '圏外' + p, denied: '同期先に拒否されました' + p }[S.state] || '') + (S.bad ? `・送信不可${S.bad}件` : '') + (S.storageError ? '・端末の空き容量不足' : '');
  }

  /* ---------- 参加画面 ---------- */
  const setup = { role: 'field', mode: 'new', room: '', db: CFG.dbUrl || '', unit: '', org: '', name: '', qual: 'その他', rname: '' };
  const dash = s => s.replace(/(.{4})(?=.)/g, '$1-');
  const makeCode = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; return dash([...crypto.getRandomValues(new Uint8Array(64))].filter(x => x < 248).slice(0, 12).map(x => A[x % 31]).join('')); };
  function viewSetup() {
    const s = setup, f = (k, l, ph, extra = '') => `<label class="fld">${l}<input data-s="${k}" value="${esc(s[k])}" placeholder="${esc(ph)}" autocomplete="off" ${extra}></label>`;
    const seg = (a, k, arr, cls) => `<div class="opts ${cls}">${arr.map(([v, l]) => `<button class="opt ${s[k] === v ? 'sel' : ''}" aria-pressed="${s[k] === v}" data-a="${a}" data-v="${v}">${l}</button>`).join('')}</div>`;
    return `<div class="setup"><h1>トリアージ</h1><fieldset><legend>役割</legend>${seg('srole', 'role', Object.entries(ROLES), 'three')}</fieldset>
      ${s.edit ? '' : `<fieldset><legend>災害</legend>${seg('smode', 'mode', [['new', '新しく作る'], ['join', 'コードで参加']], 'two')}${s.mode === 'new' ? f('rname', '災害名', '例 列車事故訓練') : f('room', '災害コード', 'XXXX-XXXX-XXXX', 'autocapitalize="characters"')}</fieldset>`}
      <fieldset><legend>自分の情報</legend>${s.role === 'field' ? f('unit', '部隊名', '例 南第2P') + f('org', '実施隊名', '例 南第2消防隊') : ''}${f('name', '氏名', '例 訓練 一郎')}${s.role === 'field' ? seg('squal', 'qual', ['医師', '救急救命士', 'その他'].map(q => [q, q]), 'three') : ''}</fieldset>
      ${s.edit ? '' : `<details ${s.db !== (CFG.dbUrl || '') ? 'open' : ''}><summary>同期先：${s.db ? esc(s.db) : 'この端末の中だけ（試し用）'}</summary>${f('db', '同期先のURL', 'https://…firebasedatabase.app', 'inputmode="url"')}<p class="hint">空のままなら1台だけで試せます。</p></details>`}
      <p class="err" id="serr" role="alert"></p>${btn('enter', s.edit ? '保存' : s.mode === 'new' ? '作って始める' : '参加する', 'pri big')}${s.edit ? '<button class="link" data-a="cancelProfile">やめる</button>' : ''}</div>`;
  }
  const validDb = u => { try { const x = new URL(u); return !x.username && !x.search && (x.protocol === 'https:' || (x.protocol === 'http:' && /^(localhost$|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x.hostname))); } catch (e) { return false; } };
  function enter() {
    const s = setup, err = t => { $('#serr').textContent = t; };
    ['unit', 'org', 'name', 'rname'].forEach(k => { s[k] = s[k].trim(); });
    if (s.role === 'field' && !s.unit) return err('部隊名を入力してください。');
    const prof = { role: s.role, unit: s.unit, org: s.org || s.unit, name: s.name, qual: s.qual };
    if (s.edit) { Object.assign(me, prof); s.edit = false; saveMe(); ui.tab = 'set'; return render(); }
    const room = s.mode === 'new' ? makeCode() : dash(s.room.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '')), db = s.db.trim().replace(/\/+$/, '');
    if (!ROOM.test(room)) return err('災害コードは12文字です。');
    if (db && !validDb(db)) return err('同期先のURLは https:// で始まるものを入力してください。');
    me = Object.assign({ room, db, place: '現場' }, prof); saveMe(); begin();
    if (s.mode === 'new') S.update({ 'meta/name': s.rname || '訓練', 'meta/createdAt': Date.now() });
  }
  const ROOM = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){2}$/;
  function begin() {
    drafts = ls.get('tri:drafts:' + me.room, {}); known = null; ui.pid = null; ui.sel.clear();
    ui.tab = me.role === 'field' ? 'tag' : 'pat'; S.open(me.room, me.db); render(); scrollTo(0, 0); PH.flush();
  }

  /* ---------- 病院・部隊・医師・搬送の入力 ---------- */
  function formSheet(title, fields, val, onSave, onDel, noMic) {
    const v = Object.assign({}, val);
    openSheet({
      title, focusK: null,
      body: () => fields.map(f => {
        if (f.t === 'opts') return `<p class="lab">${f.l}</p><div class="chips">${f.o.map(([k, l]) => `<button class="chip ${v[f.k] === k ? 'sel' : ''}" aria-pressed="${v[f.k] === k}" data-a="fOpt" data-k="${f.k}" data-v="${esc(k)}">${esc(l)}</button>`).join('')}</div>`;
        if (f.t === 'step') return `<div class="stepper ${f.c || ''}"><span>${f.l}</span><button data-a="fStep" data-k="${f.k}" data-d="-1" aria-label="${f.l}を減らす">−</button><input data-f="${f.k}" inputmode="numeric" value="${T.capNum(v[f.k])}" aria-label="${f.l}"><button data-a="fStep" data-k="${f.k}" data-d="1" aria-label="${f.l}を増やす">＋</button></div>`;
        return `<label class="fld">${f.l}<input data-f="${f.k}" value="${esc(v[f.k])}" placeholder="${esc(f.ph)}" ${f.m ? `inputmode="${f.m}"` : ''} autocomplete="off"></label>`;
      }).join('') + (noMic ? '<p class="vmsg" id="vmsg"></p>' : micBtn('選んだ欄に音声で入力')) + (onDel ? '<button class="link dng" data-a="fDel">削除する</button>' : ''),
      foot: () => btn('saveInp', noMic ? '印刷へ進む' : '保存', 'pri big'),
      onInput(e) { const k = e.target.dataset.f; if (k) v[k] = e.target.value; },
      fopt(k, x) { v[k] = x; drawSheet(); }, step(k, d) { v[k] = Math.max(0, T.capNum(v[k]) + d); drawSheet(); },
      voice(t) { const k = this.focusK, f = fields.find(x => x.k === k); if (!f) return vmsg('先に入力する欄を選んでください。'); const n = T.parseNumber(t); if (f.t === 'step' || f.m === 'numeric') { if (n === null) return vmsg(`「${t}」から数を読み取れません。`); v[k] = n; } else v[k] = t.replace(/[。、]$/, ''); drawSheet(); vmsg(`「${t}」`); },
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
  function hospSheet(id) {
    const h = id ? hosp(id) || {} : { status: 'open', heli: '' };
    formSheet(id ? '病院情報の変更' : '病院を追加', [{ k: 'name', l: '病院名' }, { k: 'status', l: '受入', t: 'opts', o: Object.entries(HST) },
      { k: 'r', l: '赤 Ⅰ', t: 'step', c: 'k1' }, { k: 'y', l: '黄 Ⅱ', t: 'step', c: 'k2' }, { k: 'g', l: '緑 Ⅲ', t: 'step', c: 'k3' },
      { k: 'eta', l: '現場からの所要時間（分）', m: 'numeric' }, { k: 'heli', l: 'ヘリの離着陸', t: 'opts', o: [['1', '可'], ['', '不可・未確認']] },
      { k: 'doctors', l: '現場へ派遣できる医師（名）', m: 'numeric' }, { k: 'tel', l: '電話', m: 'tel' }, { k: 'note', l: '備考', ph: '例 熱傷対応可' }], Object.assign({ heli: '' }, h), v => {
      if (!has(v.name)) return '病院名を入力してください。';
      S.update(patchOf(`hospitals/${id || uid('h')}`, { name: has(v.name), status: v.status, r: T.capNum(v.r), y: T.capNum(v.y), g: T.capNum(v.g), eta: T.parseNumber(v.eta), heli: v.heli, doctors: T.parseNumber(v.doctors), tel: v.tel, note: v.note, updatedAt: Date.now(), updatedBy: me.name }));
    }, id && (() => delRes('hospitals', 'hospitalId', id, h.name)));
  }
  function vehSheet(id) {
    const v0 = id ? veh(id) || {} : { kind: '救急車', cap: 1 };
    formSheet(id ? '搬送部隊の変更' : '搬送部隊を追加', [{ k: 'kind', l: '種類', t: 'opts', o: KINDS.map(k => [k, k]) }, { k: 'name', l: '部隊名', ph: '例 南救急1' }, { k: 'cap', l: '乗せられる人数', t: 'step' }, { k: 'note', l: '備考', ph: '例 10:40 現着予定' }], v0,
      v => { if (!has(v.name)) return '部隊名を入力してください。'; S.update(patchOf(`vehicles/${id || uid('v')}`, { kind: v.kind, name: has(v.name), cap: T.capNum(v.cap), note: v.note })); }, id && (() => delRes('vehicles', 'vehicleId', id, v0.name)));
  }
  function docSheet(id) {
    const d0 = id ? (S.data.doctors || {})[id] || {} : { status: '検討中', count: 1 };
    formSheet(id ? '医師投入の変更' : '医師の現場投入', [{ k: 'status', l: '状況', t: 'opts', o: DST.map(k => [k, k]) }, { k: 'team', l: '派遣元・チーム名', ph: '例 A病院 DMAT' }, { k: 'count', l: '人数', t: 'step' }, { k: 'place', l: '投入場所', ph: '例 現場救護所' }, { k: 'note', l: '備考' }], d0,
      v => { if (!has(v.team)) return '派遣元・チーム名を入力してください。'; S.update(patchOf(`doctors/${id || uid('d')}`, { status: v.status, team: has(v.team), count: T.capNum(v.count), place: v.place, note: v.note, updatedAt: Date.now() })); }, id && (() => delRes('doctors', null, id, d0.team)));
  }
  function assignSheet(ids) {
    const ps = ids.map(patient).filter(Boolean).map(p => Object.assign(p, { cat: T.catOf(p) })); if (!ps.length) return;
    const one = ps.length === 1 ? ps[0] : null, t = (one && one.tr) || {}, KS = ['1', '2', '3'], cnt = c => ps.filter(p => p.cat === c).length;
    const s = { hospitalId: t.hospitalId || '', vehicleId: t.vehicleId || '', status: t.status || 'wait', order: t.order || '' };
    const info = () => { const d = S.clone(S.data); ids.forEach(i => { if (d.patients && d.patients[i]) delete d.patients[i].tr; }); return { load: T.hospitalLoad(d), vl: T.vehicleLoad(d) }; }; // 自分たちの分を除いた残数
    const over = () => {
      const { load, vl } = info(), h = hosp(s.hospitalId), v = veh(s.vehicleId), w = [];
      if (h && h.status !== 'open') w.push(`${h.name} は「${HST[h.status] || HST.check}」です。`);
      if (h) KS.forEach(c => { const r = T.remaining(h, load[s.hospitalId], c); if (cnt(c) > r) w.push(`${h.name} の${T.CATS[c].color}の残りは${Math.max(0, r)}名です（${cnt(c)}名を割当）。`); });
      if (v && s.status !== 'arrived' && (vl[s.vehicleId] || 0) + ps.length > T.capNum(v.cap)) w.push(`${v.name} の定員${T.capNum(v.cap)}名を超えます。`);
      if (s.status === 'moving') ps.filter(p => T.bandState(p).pending).forEach(p => w.push(`${tagNo(p)} は${bandNote(p)}です。`));
      return w;
    };
    const pick = (k, v, inner, cls = '') => `<button class="pick ${s[k] === v ? 'sel' : ''} ${cls}" aria-pressed="${s[k] === v}" data-a="asPick" data-k="${k}" data-v="${esc(v)}">${inner}</button>`;
    openSheet({
      title: one ? `${tagNo(one)} の搬送` : `${ps.length}名の搬送をまとめて決める`,
      body() {
        const { load, vl } = info(), hs = list(S.data.hospitals).sort((a, b) => (Number(a.eta) || 999) - (Number(b.eta) || 999));
        return `${one ? `<p>${catChip(one.cat)} ${whoT(one)}</p><p class="mut">${esc(lastNote(one))}</p><button class="link" data-a="open" ${did(one.id)}>タッグの詳細を見る</button><label class="fld">搬送順位<input data-as="order" inputmode="numeric" value="${esc(s.order)}"></label>` : `<p>${KS.filter(cnt).map(c => `${catChip(c)} ${cnt(c)}名`).join('　')}</p>`}
        <h3>搬送先</h3><div class="picks">${pick('hospitalId', '', '未定')}${hs.map(h => pick('hospitalId', h.id, `<b>${esc(h.name)}</b><span>${h.status === 'open' ? '' : `<em>${HST[h.status] || HST.check}</em> `}残り ${KS.map(c => `<i class="${cnt(c) ? 'on' : ''}">${T.CATS[c].color}${T.remaining(h, load[h.id], c)}</i>`).join(' ')}${h.eta ? `　${esc(h.eta)}分` : ''}${h.heli ? '　ヘリ可' : ''}</span><small>${esc(h.note)}</small>`, h.status === 'closed' ? 'off' : '')).join('')}</div>
        <h3>搬送部隊</h3><div class="picks">${pick('vehicleId', '', '未定')}${list(S.data.vehicles).map(v => pick('vehicleId', v.id, `<b>${esc(v.name)}</b><span>${esc(v.kind)}　乗車 ${vl[v.id] || 0}／${T.capNum(v.cap)}名</span>`)).join('')}</div>
        <h3>状況</h3><div class="chips">${Object.entries(ST).map(([k, l]) => `<button class="chip ${s.status === k ? 'sel' : ''}" aria-pressed="${s.status === k}" data-a="asPick" data-k="status" data-v="${k}">${l}</button>`).join('')}</div>`;
      },
      foot() { const w = over(); return `${w.map(x => `<p class="warn">${esc(x)}</p>`).join('')}${btn('saveInp', w.length ? 'それでも決定する' : '決定する', 'pri big')}`; },
      onInput(e) { if (e.target.dataset.as === 'order') s.order = e.target.value; },
      as(k, v) { s[k] = v; drawSheet(); },
      save() {
        const now = Date.now(), patch = {};
        ps.forEach(p => {
          const b = `patients/${p.id}/tr`, o = { hospitalId: s.hospitalId, vehicleId: s.vehicleId, status: s.status, cat: p.cat, by: me.name || ROLES[me.role], at: now };
          if (one) o.order = T.parseNumber(s.order);
          Object.assign(patch, patchOf(b, o), times(b, p.tr || {}, s.status, now));
        });
        S.update(patch); ui.sel.clear(); closeSheet(); toast('搬送の決定を反映しました');
      }
    });
  }
  const times = (b, t, st, now) => ({ [`${b}/departAt`]: st === 'wait' ? null : t.departAt || now, [`${b}/arriveAt`]: st === 'arrived' ? t.arriveAt || now : null });
  const waiting = () => sorted(T.living(S.data).filter(p => p.cat !== '0' && isWait(p)));
  function putOrder(a, re) { const patch = {}; a.forEach((p, i) => { if (ordOf(p) !== i + 1) patch[`patients/${p.id}/tr/order`] = i + 1; if (!(p.tr || {}).cat || (re && !(p.tr || {}).hospitalId)) patch[`patients/${p.id}/tr/cat`] = p.cat; }); S.update(patch); }
  function move(id, d) { const a = waiting(), i = a.findIndex(p => p.id === id), j = i + d; if (i < 0 || j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; putOrder(a); }

  function csv() {
    const H = ['区分', '色', '番号', '旧番号', '部隊名', '氏名', '年齢', '性別', '住所', '電話', '最終判定時刻', '実施者', '実施機関', '資格', '実施場所', '救助活動', '救出場所', '救出隊名', '隊種別', '症状等・特記事項', '初回区分', '推移', '判定回数', 'カードの状態', '写真枚数', '搬送順位', '搬送先', '搬送部隊', '状況', '出発', '到着'];
    const rows = T.living(S.data).sort(byPrio).map(p => { const L = T.byEntry(p).filter(r => r.cat).pop(), t = p.tr || {}; return [T.CATS[p.cat].sym, T.CATS[p.cat].color, tagNo(p), oldBands(p).join(' '), p.unit, p.name, p.age, sexT(p.sex), p.addr, p.tel, localDT(L.at).replace('T', ' '), L.by, L.org, L.qual, L.place, p.rescue, p.rescuePlace, p.rescueTeam, p.rescueKind, lastNote(p), T.CATS[T.trend(p)[0]].sym, trendT(p, 99), T.byEntry(p).filter(r => r.cat).length, bandNote(p), photosOf(p).length, t.order, hName(p), vName(p), ST[t.status] || ST.wait, hm(t.departAt), hm(t.arriveAt)]; });
    const q = v => { let s = String(v === null || v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + [H, ...rows].map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' }));
    a.download = `負傷者一覧_${localDT(Date.now()).replace(/[T:]/g, '-')}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  function sample() {
    const now = Date.now(), patch = {};
    [['A救命センター', 3, 4, 5, 12, '1', 2, '熱傷・多発外傷対応可', 'open'], ['B総合病院', 1, 5, 10, 18, null, 1, null, 'open'], ['C市民病院', 1, 3, 15, 9, null, null, '整形外科当直あり', 'open'], ['D大学病院', 2, 3, 0, 35, '1', 3, 'ヘリ搬送向き', 'check'], ['E中央病院', 0, 0, 20, 15, null, null, '軽症のみ', 'open']]
      .forEach(h => { patch[`hospitals/${uid('h')}`] = { name: h[0], r: h[1], y: h[2], g: h[3], eta: h[4], heli: h[5], doctors: h[6], note: h[7], status: h[8], updatedAt: now, updatedBy: '見本' }; });
    [['救急車', '救急1', 1], ['救急車', '救急2', 1], ['救急車', '救急3', 1], ['ヘリ', '消防ヘリ1', 1], ['大型バス', '大型バス1', 40]].forEach(v => { patch[`vehicles/${uid('v')}`] = { kind: v[0], name: v[1], cap: v[2] }; });
    patch[`doctors/${uid('d')}`] = { team: 'A救命センター 医師チーム', count: 2, status: '要請済', place: '現場救護所', updatedAt: now };
    const batch = 'M' + Math.random().toString(36).slice(2, 5).toUpperCase().padEnd(3, 'X');
    [['44', 'M', '21', '歩行不能', '呼吸30、脈拍120、血圧90/50、ショック症状', { f_belly: ['圧痛', '打撲痕'], f_thigh_r: ['変形', '腫脹'] }], ['30', 'F', '13', '呼吸32回/分', 'バイタルサイン安定、歩行可能'], ['67', 'M', '1', '歩行不能、橈骨動脈触知不可', '', { f_leg_l: ['出血', '切創・裂創'] }], ['25', 'F', '3', '歩行可能', ''], ['8', 'M', '32', '歩行可能', '小児'], ['52', 'M', '2', '歩行不能、簡単な指示に応じる', '', { b_belly: ['打撲痕'] }], ['71', 'F', '2', '歩行不能、大腿部痛', ''], ['38', 'M', '3', '歩行可能', '', { f_hand_r: ['擦過傷'] }], ['19', 'F', '3', '歩行可能', ''], ['不明', 'M', '0', '気道確保しても自発呼吸なし', '']].forEach((p, i, all) => {
      const at = now - (all.length - i) * 150000, rounds = {}, inj = {}, unit = i < 5 ? '見本第1P' : '見本第2P', band = `${batch}-${String(i + 1).padStart(3, '0')}`;
      [...p[2]].forEach((c, j) => { const t = j ? now - 60000 + i * 1000 : at; rounds['r' + j] = { method: j ? 'PAT' : 'START', phase: j + 1, cat: c, at: t, seq: t, findings: p[3 + j].split('、'), by: j ? '訓練 次郎' : '訓練 一郎', org: j ? '見本救急隊' : unit.replace('P', '消防隊'), qual: j ? '救急救命士' : 'その他', place: j ? '現場救護所' : '現場' }; });
      Object.entries(p[5] || {}).forEach(([k, v]) => { inj[k] = { k: v, org: '見本救急隊', by: '訓練 次郎', at: at + 30000 }; });
      patch[`patients/${bandPid(band)}`] = { band, attach: p[2] === '13' && i === 1 ? { a1: { from: band, to: `${batch}-011`, at: now - 30000, seq: now - 30000, org: '見本救急隊', by: '訓練 次郎' } } : null, unit, age: p[0], sex: p[1], rescue: i % 3 ? '無' : '有', rescuePlace: i % 3 ? null : '先頭車両', createdAt: at, rounds, inj };
    });
    S.update(patch); toast('見本データを入れました');
  }

  /* ---------- 描画 ---------- */
  function viewMain() { return { tag: viewTag, pat: viewPatients, hos: viewHospitals, tr: viewTransport, set: viewSettings }[ui.tab](); }
  let rq = null;
  const schedule = () => { if (!rq) rq = setTimeout(() => { rq = null; render(true); }, 60); };
  function render(remote) {
    const M = $('#main'), bar = $('#bar'), nav = $('#nav');
    if (!me || setup.edit) { bar.hidden = nav.hidden = true; if (!remote) M.innerHTML = viewSetup(); return; }
    bar.hidden = nav.hidden = false;
    bar.innerHTML = `<div><b>${esc((S.data.meta || {}).name || '訓練')}</b><small>${ROLES[me.role]}${me.role === 'field' ? '　' + esc(me.unit) : ''}</small></div><button class="sync s-${S.state} ${S.bad || S.storageError ? 'bad' : ''}" data-a="tab" data-v="set">${syncText()}</button>`;
    nav.innerHTML = (me.role === 'field' ? [['tag', 'タッグ']] : []).concat([['pat', '負傷者一覧'], ['hos', '病院一覧'], ['tr', '搬送調整'], ['set', '設定']]).map(([k, l]) => `<button data-a="tab" data-v="${k}" ${ui.tab === k ? 'aria-current="page"' : ''}>${l}</button>`).join('');
    const keep = {}; M.querySelectorAll('[data-keep]').forEach(e => { keep[e.dataset.keep] = e.scrollLeft; });
    if (remote && document.activeElement.id === 'q') { $('#tiles').innerHTML = tiles(); $('#plist').innerHTML = plist(); } // 検索の入力中は欄を作り直さない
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
  S.on(() => {
    if (me && me.role !== 'field') { // 新着・区分変更を知らせる
      const now = T.living(S.data);
      if (known) now.forEach(p => { const k = known[p.id], n = tagNo(p); if (!k) toast(`新規 ${n}　${N(p.cat)}`); else if (k.c !== p.cat) toast(`区分変更 ${k.n === n ? n : k.n + ' → ' + n}　${N(k.c)}→ ${N(p.cat)}`); else if (k.n !== n) toast(`番号更新 ${k.n} → ${n}`); });
      if (S.state === 'local' || S.lastSync) known = Object.fromEntries(now.map(p => [p.id, { c: p.cat, n: tagNo(p) }]));
    }
    schedule();
  });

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
    mic() { startVoice(t => sh && sh.voice && sh.voice(t)); },
    optPick: d => sh.optPick(Number(d.i)), optClear: () => sh.pick(''), saveInp: () => sh.save(),
    quick(d) { $('#inp').value = d.v; sh.save(); }, sym: d => sh.add(d.v),
    stBand: d => sh.band(d.v), stBack: () => sh.back1(), stDone: () => sh.finish(true), stTag: () => sh.finish(false),
    patChk: d => sh.chk(d.k, Number(d.i)), patTog: d => sh.tog(d.k, d.v === 'true'), patJcs: d => sh.jcs(d.v), patPick: d => sh.pick(d.c),
    fOpt: d => sh.fopt(d.k, d.v), fStep: d => sh.step(d.k, Number(d.d)), fDel: () => sh.del(),
    fcat(d) { ui.cat = ui.cat === d.c ? '' : d.c; render(); }, fwait() { ui.wait = !ui.wait; render(); }, ttoggle() { ui.table = !isTable(); render(); }, csv, bands: bandsSheet,
    hosp: d => hospSheet(d.id), veh: d => vehSheet(d.id), doc: d => docSheet(d.id),
    assign: d => assignSheet([d.id]), assignSel: () => assignSheet([...ui.sel]), asPick: d => sh.as(d.k, d.v),
    sel(d, e) { e.target.checked ? ui.sel.add(d.id) : ui.sel.delete(d.id); render(); },
    up: d => move(d.id, -1), down: d => move(d.id, 1),
    async auto() { const a = waiting(); if (a.some(p => ordOf(p) < 1e9) && !await ask('いまの搬送順位を、赤→黄→緑・判定の早い順に付け直しますか？', '付け直す')) return; putOrder(a.sort(byPrio), true); },
    async stat(d) { const p = patient(d.id); if (d.s === 'moving' && T.bandState(p).pending && !await ask(`${tagNo(p)} は${bandNote(p)}です。このまま搬送を開始しますか？`, '搬送開始')) return; const b = `patients/${d.id}/tr`; S.update(Object.assign({ [`${b}/status`]: d.s, [`${b}/by`]: me.name || ROLES[me.role], [`${b}/at`]: Date.now() }, times(b, p.tr || {}, d.s, Date.now()))); },
    async copy() { try { await navigator.clipboard.writeText(link()); toast('コピーしました'); } catch (e) { await ask(link(), '閉じる', '戻る'); } },
    sync() { S.sync(); PH.flush(); toast('同期しています'); }, retry: () => S.retryBad(), sample,
    async reset() { if (await ask('負傷者・写真・病院・搬送部隊・医師の記録を、参加者全員の画面から消します。元に戻せません。', 'すべて消す')) { S.update({ patients: null, hospitals: null, vehicles: null, doctors: null }); PH.forget(me.room, true); toast('消しました'); } },
    async leave() {
      const n = S.pending + S.bad + Object.keys(drafts).length + await PH.unsent();
      if (!await ask(`この災害から抜けますか？${n ? `\n未送信・記入中の記録が${n}件あり、失われます。` : ''}${me.db ? '' : '\n端末内だけの記録なので、すべて消えます。'}`, '抜ける')) return;
      const r = me.room; PH.forget(r); S.close(); S.forget(r); Object.assign(setup, prof(), { room: '', mode: 'new' });
      me = null; drafts = {}; try { sessionStorage.removeItem('tri:me'); localStorage.removeItem('tri:me'); } catch (e) { /* noop */ } render();
    },
    profile() { Object.assign(setup, prof(), { edit: true }); render(); scrollTo(0, 0); },
    cancelProfile() { setup.edit = false; render(); },
    srole(d) { setup.role = d.v; render(); }, smode(d) { setup.mode = d.v; render(); }, squal(d) { setup.qual = d.v; render(); }, enter
  };
  const prof = () => ({ role: me.role, unit: me.unit || '', org: me.org || '', name: me.name || '', qual: me.qual || 'その他' });
  document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled && A[b.dataset.a]) A[b.dataset.a](b.dataset, e); });
  document.addEventListener('change', e => { if (e.target.dataset.file && e.target.files[0] && sh && sh.file) sh.file(e.target.files[0]); });
  document.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.s) setup[t.dataset.s] = t.value;
    else if (t.id === 'q') { ui.q = t.value; $('#plist').innerHTML = plist(); }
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
    if (sh) closeSheet(); else if (ui.pid) A.back(); else return history.back();
    history.pushState({ tri: 1 }, '');
  });
  let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (me && !sh && ui.table === null && document.activeElement.id !== 'q') render(true); }, 200); });

  setInterval(() => { if (me && !sh && !setup.edit && !document.hidden) render(true); }, 60000); // 経過時間の更新

  /* ---------- 起動 ---------- */
  const h = new URLSearchParams(location.hash.slice(1)), r = (h.get('r') || '').toUpperCase();
  try { me = JSON.parse(sessionStorage.getItem('tri:me')); } catch (e) { me = null; }
  me = me || ls.get('tri:me', null);
  if (ROOM.test(r) && (!me || me.room !== r)) {
    const db = h.get('db') || CFG.dbUrl || ''; if (me) Object.assign(setup, prof());
    Object.assign(setup, { mode: 'join', room: r, db: validDb(db) ? db : '' }); me = null;
  }
  history.replaceState(null, '', location.pathname + location.search); history.pushState({ tri: 1 }, '');
  if (me && me.room) begin(); else { me = null; render(); }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
})();
