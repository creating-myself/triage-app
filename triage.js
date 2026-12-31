/* 判定ロジック（画面・通信に依存しない部分）
 * 判定基準を変えるときは、このファイルの CRITERIA だけを直してください。
 */
(function (root) {
  'use strict';

  const CRITERIA = {
    start: { rrLow: 9, rrHigh: 30 },              // 9回/分以下・30回/分以上 → I
    pat: {
      jcs: 10,                                     // JCS 2桁以上
      rrLow: 9, rrHigh: 30,                        // 9回/分以下・30回/分以上
      hrLow: 50, hrHigh: 120,                      // 50未満・120以上
      sbpLow: 90, sbpHigh: 200,                    // 90未満・200以上
      spo2Low: 90,                                 // 90%未満
      tempLow: 35                                  // 35℃以下
    }
  };

  const CATS = {
    '0': { sym: '0', color: '黒', name: '無呼吸群' },
    '1': { sym: 'Ⅰ', color: '赤', name: '最優先治療群' },
    '2': { sym: 'Ⅱ', color: '黄', name: '待機的治療群' },
    '3': { sym: 'Ⅲ', color: '緑', name: '保留群（軽症）' }
  };
  const CAT_KEYS = ['0', '1', '2', '3'];

  const JCS = ['0', '1', '2', '3', '10', '20', '30', '100', '200', '300'];

  const PAT_ANATOMY = [
    '開放性頭蓋骨陥没骨折', '髄液鼻漏・耳漏（頭蓋底骨折）', '顔面・気道熱傷',
    '外頸静脈の著しい怒張', '頸部・胸部の皮下気腫', '気管偏位',
    '胸郭動揺・フレイルチェスト', '開放性気胸', '呼吸音の左右差',
    '腹部膨隆・腹壁緊張・腸管脱出', '骨盤骨折（動揺・圧痛・下肢長差）', '両側大腿骨骨折',
    '四肢切断', '四肢麻痺', '頭頸部・体幹・鼠径部の穿通性外傷',
    'デグロービング損傷', '圧挫症候群', '15％以上の熱傷を伴う外傷'
  ];
  const PAT_MECHANISM = [
    '体幹部の挟圧', '1肢以上の挟圧（4時間以上）', '爆発', '高所墜落',
    '異常温度環境', '有毒ガスの発生', '汚染（NBC）'
  ];
  const PAT_VULNERABLE = ['小児', '高齢者', '妊婦', '基礎疾患あり', '障がいのある方', '旅行者・外国人'];

  const num = v => (v === '' || v === null || v === undefined || !isFinite(Number(v))) ? null : Number(v);

  /* START法。answers は順に埋まっていく。戻り値 {next} か {cat, reasons} */
  function evalStart(a) {
    const c = CRITERIA.start;
    if (a.walk === undefined) return { next: 'walk' };
    if (a.walk) return { cat: '3', reasons: ['歩行可能'] };
    const r = ['歩行不能'];
    if (a.breath === undefined) return { next: 'breath' };
    if (!a.breath) {
      if (a.airway === undefined) return { next: 'airway' };
      return a.airway
        ? { cat: '1', reasons: r.concat('気道確保で自発呼吸あり') }
        : { cat: '0', reasons: r.concat('気道確保しても自発呼吸なし') };
    }
    const rr = num(a.rr);
    if (rr === null && !a.rrBand) return { next: 'rr' };
    const band = rr !== null ? (rr <= c.rrLow ? 'low' : rr >= c.rrHigh ? 'high' : 'mid') : a.rrBand;
    const rrText = rr !== null ? `呼吸${rr}回/分`
      : band === 'low' ? `呼吸${c.rrLow}回/分以下` : band === 'high' ? `呼吸${c.rrHigh}回/分以上` : `呼吸${c.rrLow + 1}〜${c.rrHigh - 1}回/分`;
    if (band !== 'mid') return { cat: '1', reasons: r.concat(rrText) };
    r.push(rrText);
    if (a.circ === undefined) return { next: 'circ' };
    if (a.circ === 'none') return { cat: '1', reasons: r.concat('橈骨動脈触知不可') };
    if (a.circ === 'poor') return { cat: '1', reasons: r.concat('橈骨動脈触知可・循環不全の徴候あり') };
    r.push('橈骨動脈触知可');
    if (a.obey === undefined) return { next: 'obey' };
    return a.obey
      ? { cat: '2', reasons: r.concat('簡単な指示に応じる') }
      : { cat: '1', reasons: r.concat('簡単な指示に応じない') };
  }

  function vitalsText(v) {
    const t = [];
    if (num(v.jcs) !== null) t.push(`JCS ${num(v.jcs)}`);
    if (num(v.rr) !== null) t.push(`呼吸${num(v.rr)}`);
    if (num(v.hr) !== null) t.push(`脈拍${num(v.hr)}`);
    if (num(v.sbp) !== null) t.push(`血圧${num(v.sbp)}${num(v.dbp) !== null ? '/' + num(v.dbp) : ''}`);
    if (num(v.spo2) !== null) t.push(`SpO2 ${num(v.spo2)}%`);
    if (num(v.temp) !== null) t.push(`体温${num(v.temp)}℃`);
    return t;
  }

  /* PAT法。cat は「提案」。最終判断は実施者が行う。
   * s = {v:{jcs,rr,hr,sbp,dbp,spo2,temp}, shock, apnea, walk:true|false|undefined, anat:[], mech:[], vuln:[]} */
  function evalPat(s) {
    const c = CRITERIA.pat, v = s.v || {}, s1 = [], missing = [];
    const chk = (key, label, bad) => {
      const n = num(v[key]);
      if (n === null) { missing.push(label); return; }
      if (bad(n)) s1.push(`${label}${key === 'jcs' ? ' ' : ''}${n}`);
    };
    chk('jcs', 'JCS', n => n >= c.jcs);
    chk('rr', '呼吸', n => n <= c.rrLow || n >= c.rrHigh);
    chk('hr', '脈拍', n => n < c.hrLow || n >= c.hrHigh);
    chk('sbp', '収縮期血圧', n => n < c.sbpLow || n >= c.sbpHigh);
    chk('spo2', 'SpO2 ', n => n < c.spo2Low);
    if (num(v.temp) !== null && num(v.temp) <= c.tempLow) s1.push(`体温${num(v.temp)}℃`);
    if (s.shock) s1.push('ショック症状');
    const anat = s.anat || [], mech = s.mech || [], vuln = s.vuln || [];
    const miss = missing.map(x => x.trim());
    if (s.apnea) return { cat: '0', stage: 1, reasons: ['気道確保しても自発呼吸なし'], missing: [] };
    if (s1.length) return { cat: '1', stage: 1, reasons: s1, missing: miss };
    if (anat.length) return { cat: '1', stage: 2, reasons: anat.slice(), missing: miss };
    if (mech.length) return { cat: '2', stage: 3, reasons: mech.slice(), missing: miss };
    if (vuln.length) return { cat: '2', stage: 4, reasons: vuln.slice(), missing: miss };
    if (s.walk === undefined) return { cat: null, stage: 0, reasons: [], missing: miss.concat('歩行') };
    // 生理学的評価が未測定のまま「異常なし」とは提案しない
    if (miss.length) return { cat: null, stage: 0, reasons: [], missing: miss };
    return s.walk
      ? { cat: '3', stage: 5, reasons: ['第1〜4段階に該当なし・歩行可能'], missing: [] }
      : { cat: '2', stage: 5, reasons: ['第1〜4段階に該当なし・歩行不能'], missing: [] };
  }

  function patFindings(s) {
    const t = vitalsText(s.v || {});
    if (s.apnea) t.push('気道確保しても自発呼吸なし');
    if (s.shock) t.push('ショック症状');
    if (s.walk === true) t.push('歩行可能');
    if (s.walk === false) t.push('歩行不能');
    return t.concat(s.anat || [], s.mech || [], s.vuln || []);
  }

  /* ---- 記録の読み取り ---- */
  const validCat = c => CAT_KEYS.includes(String(c)) ? String(c) : null;
  function roundsOf(p) {
    return Object.entries((p && p.rounds) || {})
      .filter(([, r]) => r && typeof r === 'object')
      .map(([id, r]) => Object.assign({}, r, { id, cat: validCat(r.cat) }))
      .sort((a, b) => (Number(a.at) || Infinity) - (Number(b.at) || Infinity) || (Number(a.seq) || 0) - (Number(b.seq) || 0) || (a.id < b.id ? -1 : 1));
  }
  /* 現在の区分は「最後に登録された判定」。時刻の手直しで順番が変わらないよう登録順(seq)を使う */
  function byEntry(p) {
    return roundsOf(p).sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0) || (a.id < b.id ? -1 : 1));
  }
  function catOf(p) {
    const r = byEntry(p).filter(x => x.cat);
    return r.length ? r[r.length - 1].cat : null;
  }
  /* 紙タッグと同じ扱い：重症側への変更は同じタッグをもぎ直し、軽症側への変更は新しいタッグ */
  function splitTags(p) {
    const tags = []; let cur = [], last = null;
    byEntry(p).forEach(r => {
      if (r.cat && last !== null && Number(r.cat) > Number(last)) { tags.push(cur); cur = []; }
      cur.push(r); if (r.cat) last = r.cat;
    });
    tags.push(cur);
    return tags;
  }

  /* ---- カードの状態 ----
   * 記録上の区分とは別に「本人のカードが示している区分」を、判定(rounds)と装着(attach)の履歴から順に再現する。
   * attach = {from: 旧番号, to: 新番号, at, seq}。p.band は最初に付けたカードで、書き換えない。
   *   重症側・同じ区分 → 今のカードに書ける ／ 軽症側 → 新しいカードが要る（付けるまで pending）
   *   区分0から変わったときは黒にその場で×を付けるので、必ず新しいカードが要る（urgent） */
  function bandState(p) {
    const out = { code: null, bands: [], pending: false, urgent: false, conflict: [], mark: null, at: {} };
    if (!p || !p.band) return out;
    const bands = [{ code: p.band, marks: [], gone: false, hand: false }];
    const live = () => bands.filter(b => !b.gone), cur = () => live().pop() || bands[bands.length - 1];
    let cat = null;
    byEntry(p).filter(r => r.cat).map(r => ({ s: Number(r.seq) || 0, r }))
      .concat(Object.values(p.attach || {}).filter(a => a && a.to).map(a => ({ s: Number(a.seq) || 0, a })))
      .sort((x, y) => x.s - y.s || (x.a ? 1 : 0) - (y.a ? 1 : 0))
      .forEach(({ r, a }) => {
        if (r) {
          const b = cur(), m = b.marks[b.marks.length - 1]; cat = r.cat;
          if (m === undefined || (!b.hand && Number(cat) <= Number(m))) { if (m !== cat) b.marks.push(cat); }
          else if (m === '0') b.hand = true;
          out.at[r.id] = b.code;
        } else {
          const o = bands.find(b => b.code === a.from); if (o) o.gone = true;
          if (!bands.some(b => b.code === a.to)) bands.push({ code: a.to, marks: cat ? [cat] : [], gone: false, hand: false });
        }
      });
    const b = cur(); out.bands = bands; out.code = b.code; out.mark = b.marks[b.marks.length - 1] || null;
    out.pending = cat !== null && (b.hand || cat !== out.mark);
    out.urgent = out.pending && b.hand;
    if (live().length > 1) out.conflict = live().map(x => x.code);
    return out;
  }
  // 区分 cat と判定したとき、新しいカードが要るか
  function needsBand(p, cat) {
    const b = bandState(p); if (!b.code || b.mark === null) return false;
    return b.urgent || Number(cat) > Number(b.mark);
  }
  // 区分の推移（同じ区分が続く分はまとめる）
  function trend(p) { return byEntry(p).filter(r => r.cat).map(r => r.cat).filter((c, i, a) => c !== a[i - 1]); }
  // 最終判定からの経過（5分単位で切り捨て）
  function elapsed(at, now) {
    const t = Number(at); if (!t) return '';
    const m = Math.floor(Math.max(0, now - t) / 300000) * 5;
    return m < 5 ? '5分未満' : m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? m % 60 + '分' : ''}`;
  }

  /* ---- 音声の読み取り ---- */
  const KD = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function kanjiNum(s) {
    if (!/[十百]/.test(s)) return [...s].map(c => KD[c]).join('');
    let total = 0, cur = 0;
    for (const c of s) {
      if (c === '百') { total += (cur || 1) * 100; cur = 0; }
      else if (c === '十') { total += (cur || 1) * 10; cur = 0; }
      else cur = KD[c];
    }
    return String(total + cur);
  }
  function normNum(t) {
    return String(t || '').normalize('NFKC').replace(/[〇零一二三四五六七八九十百]+/g, kanjiNum);
  }
  function parseNumber(t) {
    const m = normNum(t).replace(/(\d)点(\d)/g, '$1.$2').match(/\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : null;
  }
  function parseVitals(text) {
    const t = normNum(text).replace(/(\d)点(\d)/g, '$1.$2'), o = {};
    const g = (re, k) => { const m = t.match(re); if (m) o[k] = Number(m[1]); };
    g(/呼吸[^\d、。脈血]{0,6}(\d{1,3})/, 'rr');
    g(/(?:脈拍|心拍|脈)[^\d、。呼血]{0,5}(\d{2,3})/, 'hr');
    const bp = t.match(/血圧[^\d、。呼脈]{0,6}(\d{2,3})(?:\s*(?:の|\/|スラッシュ|-|\s|[、。]?\s*下[がはの]?)\s*(\d{2,3}))?/);
    if (bp) { o.sbp = Number(bp[1]); if (bp[2]) o.dbp = Number(bp[2]); }
    g(/(?:sp\s*o\s*2|サチュレーション|サチ|酸素飽和度|酸素)[^\d、。]{0,4}(\d{2,3})/i, 'spo2');
    g(/(?:JCS|ジェーシーエス)[^\d、。]{0,3}(\d{1,3})/i, 'jcs');
    g(/体温[^\d、。]{0,3}(\d{2}(?:\.\d)?)/, 'temp');
    if (o.jcs !== undefined && !JCS.includes(String(o.jcs))) delete o.jcs;
    return o;
  }
  function parseSpoken(text) {
    const o = {}, t = normNum(text);
    const a = t.match(/(\d{1,3})\s*[歳才]/);
    if (a && Number(a[1]) <= 120) o.age = a[1];
    if (/女性|女の|女児|女/.test(t)) o.sex = 'F';
    else if (/男性|男の|男児|男/.test(t)) o.sex = 'M';
    let rest = String(text || '').normalize('NFKC')
      .replace(/(?:年齢)?[は、\s]*[\d〇零一二三四五六七八九十百]+\s*[歳才](?:くらい|ぐらい|代)?[、の\s]*/, '')
      .replace(/(?:性別は?)?(?:女性|男性|女児|男児|女の子|男の子|女の人|男の人|男|女)[、。\s]*/, '')
      .replace(/^[、。\s]+|[、。\s]+$/g, '');
    if (rest) o.note = rest;
    return o;
  }
  // ひらがな・カタカナ・全角半角・空白の違いを無視して比べる
  const plain = t => normNum(t).toLowerCase().replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/[\s、。,.・]/g, '');
  function matchOption(text, options) {
    const t = plain(text);
    const hit = options.map(o => {
      const keys = [o.label].concat(o.say || []).map(plain);
      return { o, n: Math.max(0, ...keys.filter(k => k && t.includes(k)).map(k => k.length)) };
    }).filter(x => x.n).sort((a, b) => b.n - a.n);
    if (!hit.length || (hit[1] && hit[1].n === hit[0].n)) return null; // あいまいなら選ばない
    return hit[0].o;
  }
  // 音声認識の候補を上から順に試す
  function firstOf(alts, f) { for (const a of alts) { const v = f(a); if (v !== null && v !== undefined) return v; } return null; }

  /* ---- 搬送調整の集計 ---- */
  const CAP_KEY = { '1': 'r', '2': 'y', '3': 'g' };
  const capNum = v => Math.max(0, Math.floor(Number(v) || 0));
  function living(data) {
    return Object.entries((data && data.patients) || {})
      .filter(([, p]) => p && typeof p === 'object' && !p.voided && catOf(p) !== null)
      .map(([id, p]) => Object.assign({}, p, { id, cat: catOf(p) }));
  }
  function hospitalLoad(data) {
    const load = {};
    living(data).forEach(p => {
      const h = p.tr && p.tr.hospitalId; if (!h) return;
      load[h] = load[h] || { '0': 0, '1': 0, '2': 0, '3': 0 };
      load[h][p.cat]++;
    });
    return load;
  }
  function remaining(h, load, cat) {
    const k = CAP_KEY[cat]; if (!k) return null;
    return capNum(h[k]) - ((load && load[cat]) || 0);
  }
  function vehicleLoad(data) { // 病院到着済みは空きに戻す
    const load = {};
    living(data).forEach(p => {
      const t = p.tr || {}; if (t.vehicleId && t.status !== 'arrived') load[t.vehicleId] = (load[t.vehicleId] || 0) + 1;
    });
    return load;
  }

  /* 救急隊1隊に乗せられる組み合わせ（地域で違うため変更できる）
   * r:赤の上限 y:黄の上限 g:全体の上限（緑だけのとき） mix:赤とほかの人の同乗を認めるか */
  const AMB = { r: 1, y: 1, g: 4, mix: false };
  const ambRule = x => ({ r: x && x.r !== undefined ? capNum(x.r) : AMB.r, y: x && x.y !== undefined ? capNum(x.y) : AMB.y, g: x && x.g !== undefined ? capNum(x.g) : AMB.g, mix: !!(x && x.mix) });
  function ambCheck(n, rule) { // n = {'0':人数,...}。乗せられるなら null、だめなら理由
    const c = k => (n && n[k]) || 0, total = c('0') + c('1') + c('2') + c('3');
    if (c('1') > rule.r) return `赤は${rule.r}名までです`;
    if (c('1') && !rule.mix && total > c('1')) return '赤はほかの負傷者と一緒に乗せられません';
    if (c('2') > rule.y) return `黄は${rule.y}名までです`;
    if (total > rule.g) return `合わせて${rule.g}名までです`;
    return null;
  }
  function vehicleMix(data) { // 部隊ごとの、いま割り当てている人（到着済みを除く）
    const m = {};
    living(data).forEach(p => { const t = p.tr || {}; if (!t.vehicleId || t.status === 'arrived') return; const v = m[t.vehicleId] = m[t.vehicleId] || { n: { '0': 0, '1': 0, '2': 0, '3': 0 }, total: 0, moving: false, hosp: [] }; v.n[p.cat]++; v.total++; if (t.status === 'moving') v.moving = true; if (t.hospitalId && !v.hosp.includes(t.hospitalId)) v.hosp.push(t.hospitalId); });
    return m;
  }

  /* ---- 搬送の目標時間 ----
   * 最初の判定から数える（再トリアージで振り出しに戻さない）。end: hosp=搬送先の決定まで / depart=搬送開始まで */
  function goalRule(x) {
    const o = x || {}, m = capNum(o.min);
    return { min: m >= 5 && m <= 600 ? m : 30, end: o.end === 'hosp' ? 'hosp' : 'depart', cats: ['1', '12', '123'].includes(String(o.cats)) ? String(o.cats) : '1' };
  }
  function goalState(p, rule, now) { // 対象外は null
    const g = goalRule(rule), t = p.tr || {}, first = byEntry(p).filter(r => r.cat)[0], cat = catOf(p);
    if (!first || cat === null || p.voided || !g.cats.includes(cat)) return null;
    const left = t.status === 'moving' || t.status === 'arrived', done = left || (g.end === 'hosp' && !!(t.hospitalId || p.hospitalText));
    const to = !done ? now : (g.end === 'hosp' && t.hospAt) || t.departAt || null;
    const min = to === null ? null : Math.max(0, Math.floor((to - first.at) / 60000));
    return { done, min, at: first.at, over: min !== null && min >= g.min, soon: min !== null && !done && min < g.min && min >= g.min - Math.min(10, g.min / 2) };
  }

  /* ---- 検索・CSV ---- */
  const norm = v => String(v === null || v === undefined ? '' : v).normalize('NFKC').toLowerCase().replace(/[\u3041-\u3096]/g, c => String.fromCharCode(c.charCodeAt(0) + 96)).replace(/[\s\-‐－―()（）・]/g, '');
  const hit = (q, vals) => String(q || '').normalize('NFKC').split(/\s+/).filter(Boolean).every(w => vals.some(v => norm(v).includes(norm(w))));
  function parseCsv(text) {
    const out = [[]]; let cur = '', q = false; const s = String(text).replace(/^\ufeff/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"' && !cur) q = true;
      else if (c === ',') { out[out.length - 1].push(cur); cur = ''; }
      else if (c === '\n') { out[out.length - 1].push(cur); cur = ''; out.push([]); }
      else if (c !== '\r') cur += c;
    }
    out[out.length - 1].push(cur);
    return out.map(r => r.map(x => x.trim().replace(/^'(?=[=+\-@])/, ''))).filter(r => r.some(Boolean));
  }
  // Excelで開くと消える電話番号の先頭の0を補う
  const fixTel = t => { const n = String(t || '').normalize('NFKC').trim(); return /^[1-9]\d{8,9}$/.test(n) ? '0' + n : n; };

  const api = {
    goalRule, goalState, hit, norm, parseCsv, fixTel,
    AMB, ambRule, ambCheck, vehicleMix,
    CRITERIA, CATS, CAT_KEYS, JCS, PAT_ANATOMY, PAT_MECHANISM, PAT_VULNERABLE, CAP_KEY,
    num, capNum, evalStart, evalPat, patFindings, vitalsText, roundsOf, byEntry, catOf, validCat, splitTags, bandState, needsBand, trend, elapsed,
    normNum, parseNumber, parseVitals, parseSpoken, matchOption, firstOf, living, hospitalLoad, remaining, vehicleLoad
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Triage = api;
})(typeof self !== 'undefined' ? self : this);
