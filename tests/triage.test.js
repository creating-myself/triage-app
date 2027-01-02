/* node --test tests/ */
const test = require('node:test'), assert = require('node:assert'), T = require('../triage.js');
const S = a => T.evalStart(a).cat, base = { walk: false, breath: true };
test('START', () => {
  assert.equal(S({ walk: true }), '3');
  assert.equal(S({ walk: false, breath: false, airway: false }), '0');
  assert.equal(S({ walk: false, breath: false, airway: true }), '1');
  assert.equal(T.evalStart({ walk: false, breath: false }).next, 'airway');
  for (const [rr, c] of [[8, '1'], [9, '1'], [30, '1'], [32, '1']]) assert.equal(S({ ...base, rr }), c, 'rr' + rr);
  for (const rr of [10, 29]) assert.equal(T.evalStart({ ...base, rr }).next, 'circ', 'rr' + rr);
  assert.equal(S({ ...base, rr: 20, circ: 'none' }), '1');
  assert.equal(S({ ...base, rr: 20, circ: 'poor' }), '1');
  assert.equal(S({ ...base, rr: 20, circ: 'ok', obey: false }), '1');
  assert.equal(S({ ...base, rr: 20, circ: 'ok', obey: true }), '2');
});
const N = { jcs: 0, rr: 18, hr: 80, sbp: 120, spo2: 98 };
const P = (v, o) => T.evalPat({ v: { ...N, ...v }, walk: false, ...o });
test('PAT 第1段階の境界', () => {
  for (const v of [{ jcs: 10 }, { rr: 9 }, { rr: 30 }, { hr: 49 }, { hr: 120 }, { sbp: 89 }, { sbp: 200 }, { spo2: 89 }, { temp: 35 }]) assert.equal(P(v).cat, '1', JSON.stringify(v));
  for (const v of [{ jcs: 3 }, { rr: 10 }, { rr: 29 }, { hr: 50 }, { hr: 119 }, { sbp: 90 }, { sbp: 199 }, { spo2: 90 }, { temp: 35.1 }]) assert.equal(P(v).cat, '2', JSON.stringify(v));
});
test('PAT 第2〜4段階と未測定', () => {
  assert.equal(P({}, { anat: ['四肢切断'], walk: true }).cat, '1');
  assert.equal(P({}, { mech: ['爆発'], walk: true }).cat, '2');
  assert.equal(P({}, { vuln: ['妊婦'], walk: true }).cat, '2');
  assert.equal(P({}, { walk: true }).cat, '3');
  assert.equal(P({}, { apnea: true }).cat, '0');
  const m = P({ sbp: '' }, { walk: true }); assert.equal(m.cat, null); assert.deepEqual(m.missing, ['収縮期血圧']);
});
test('タッグの枚数（重症側は同じタッグ、軽症側は新しいタッグ）', () => {
  const mk = (...c) => ({ rounds: Object.fromEntries(c.map((cat, i) => ['r' + i, { cat, at: 1000 + i, seq: 1000 + i }])) });
  assert.equal(T.splitTags(mk('2', '1')).length, 1);
  assert.equal(T.splitTags(mk('1', '3')).length, 2);
  assert.equal(T.splitTags(mk('2', '2')).length, 1);
  assert.equal(T.catOf(mk('1', '3')), '3');
});
test('音声', () => {
  assert.equal(T.parseNumber('四十四歳'), 44); assert.equal(T.parseNumber('百二十'), 120); assert.equal(T.parseNumber('３６点５'), 36.5);
  assert.deepEqual(T.parseVitals('呼吸浅く30、脈拍120、血圧90の50、SpO2 95'), { rr: 30, hr: 120, sbp: 90, dbp: 50, spo2: 95 });
  assert.deepEqual(T.parseVitals('JCS二十 体温三十四点八'), { jcs: 20, temp: 34.8 });
  assert.deepEqual(T.parseVitals('呼吸苦あり、脈拍なし'), {});
  assert.deepEqual(T.parseSpoken('44歳 男性 歩行不能 右足骨折'), { age: '44', sex: 'M', note: '歩行不能 右足骨折' });
  assert.equal(T.parseSpoken('女性、三十歳くらい').sex, 'F');
  const o = [{ label: '医師' }, { label: '救急救命士' }, { label: 'その他' }];
  assert.equal(T.matchOption('救急救命士です', o).label, '救急救命士'); assert.equal(T.matchOption('はい', o), null);
});
test('受入残数', () => {
  const p = (cat, tr) => ({ rounds: { r: { cat, at: 1, seq: 1 } }, tr });
  const d = { patients: { a: p('1', { hospitalId: 'h', vehicleId: 'v', status: 'arrived' }), b: p('1', { hospitalId: 'h', vehicleId: 'v' }), c: { ...p('1', { hospitalId: 'h' }), voided: true } } };
  assert.equal(T.remaining({ r: 3 }, T.hospitalLoad(d).h, '1'), 1); assert.equal(T.vehicleLoad(d).v, 1);
});
test('繰り返しトリアージとバンド', () => {
  // 'c' は判定、['from','to'] は付け替え
  const P = (...ev) => { const p = { band: 'A', rounds: {}, attach: {} }; ev.forEach((e, i) => { if (Array.isArray(e)) p.attach['a' + i] = { from: e[0], to: e[1], seq: i + 1 }; else p.rounds['r' + i] = { cat: e, at: i + 1, seq: i + 1 }; }); return p; };
  const st = (...ev) => { const b = T.bandState(P(...ev)); return [b.code, b.mark, b.pending, b.urgent, b.conflict.length].join(); };
  assert.equal(st('2', '1'), 'A,1,false,false,0');
  assert.equal(st('1', '1', '1'), 'A,1,false,false,0');
  assert.equal(st('1', '3'), 'A,1,true,false,0');
  assert.equal(st('1', '3', '1'), 'A,1,false,false,0');              // 元に戻れば未装着は消える
  assert.equal(st('1', '3', '2'), 'A,1,true,false,0');
  assert.equal(st('1', '3', '2', ['A', 'B']), 'B,2,false,false,0');   // バンドは1本で済む
  assert.equal(st('1', '3', ['A', 'B'], '2', '1', '3', ['B', 'C'], '3'), 'C,3,false,false,0');
  assert.equal(st('0', '1'), 'A,0,true,true,0');
  assert.equal(st('0', '1', '0'), 'A,0,true,true,0');                 // 黒に×を付けた後は必ず交換
  assert.equal(st('0', '1', ['A', 'B']), 'B,1,false,false,0');
  assert.equal(st('1', '3', ['A', 'B'], ['A', 'C']), 'C,3,false,false,2');
  assert.equal(st('1', '3', ['A', 'B'], ['A', 'C'], ['C', 'B']), 'B,3,false,false,0');
  assert.equal(T.needsBand(P('1'), '2'), true); assert.equal(T.needsBand(P('2'), '1'), false); assert.equal(T.needsBand(P('1', '3'), '1'), false);
  assert.equal(T.trend(P('2', '2', '1', '3', '3')).join(''), '213');
});
test('経過時間は5分単位の切り捨て', () => {
  const e = m => T.elapsed(1e12, 1e12 + m * 60000);
  assert.deepEqual([0, 4.9, 5, 14.9, 59, 60, 67, 125, -3].map(e), ['5分未満', '5分未満', '5分', '10分', '55分', '1時間', '1時間5分', '2時間5分', '5分未満']);
});
test('音声の言い換え', () => {
  const w = [{ v: 1, label: '歩ける', say: ['はい', 'あるける', '歩けます'] }, { v: 0, label: '歩けない', say: ['いいえ', 'あるけない', '歩けません'] }], b = [{ v: 1, label: '呼吸あり', say: ['あり', 'あります', 'はい'] }, { v: 0, label: '呼吸なし', say: ['なし', 'ありません', 'いいえ'] }];
  const m = (t, o) => (T.matchOption(t, o) || {}).v;
  assert.deepEqual(['歩けません', 'アルケナイ', 'はい、歩けます。', 'あるける'].map(t => m(t, w)), [0, 0, 1, 1]);
  assert.deepEqual(['呼吸はありません', 'あります', 'なしです'].map(t => m(t, b)), [0, 1, 0]);
  assert.equal(T.firstOf(['参上', '三十'], T.parseNumber), 30);
  assert.deepEqual(T.parseVitals('血圧は上が90、下が50 呼吸数は30回'), { sbp: 90, dbp: 50, rr: 30 });
});
test('救急隊の乗車基準', () => {
  const R = T.ambRule(null), c = (r, y, g, x = R) => T.ambCheck({ '1': r, '2': y, '3': g }, x) === null;
  assert.deepEqual([c(1, 0, 0), c(0, 1, 0), c(0, 1, 3), c(0, 0, 4)], [true, true, true, true]);
  assert.deepEqual([c(2, 0, 0), c(1, 1, 0), c(1, 0, 1), c(0, 2, 0), c(0, 1, 4), c(0, 0, 5)], [false, false, false, false, false, false]);
  assert.equal(c(1, 0, 2, T.ambRule({ r: 1, y: 2, g: 3, mix: true })), true); assert.equal(c(0, 2, 1, T.ambRule({ y: 2 })), true);
});
test('搬送の目標時間', () => {
  const M = 60000, P = (cat, tr, o) => Object.assign({ rounds: { a: { cat: '2', at: 1000 * M, seq: 1 }, b: { cat, at: 1020 * M, seq: 2 } }, tr }, o), s = (p, m, r) => { const x = T.goalState(p, r, (1000 + m) * M); return x && [x.done, x.min, x.over, x.soon].join(); };
  const H = { end: 'hosp', cats: '12' };
  assert.deepEqual([19, 20, 29, 30].map(m => s(P('1'), m)), ['false,19,false,false', 'false,20,false,true', 'false,29,false,true', 'false,30,true,false']); // 再トリアージでは戻らない
  assert.deepEqual(['2', '3', '0'].map(c => s(P(c), 90)), [null, null, null]); assert.equal(s(P('2'), 90, H), 'false,90,true,false'); // 始めは赤だけ
  assert.equal(s(P('1', { hospitalId: 'h', hospAt: 1012 * M }), 90), 'false,90,true,false'); // 病院が決まっただけでは止まらない
  assert.equal(s(P('1', { status: 'moving', departAt: 1041 * M }), 90), 'true,41,true,false');
  assert.equal(s(P('1', { hospitalId: 'h', hospAt: 1012 * M }), 90, H), 'true,12,false,false');
  assert.equal(T.goalRule({ min: 0 }).min, 30);
});
test('連絡先の検索とCSV', () => {
  assert.equal(T.hit('よこはま', ['横浜病院', 'ヨコハマビョウイン']), true); assert.equal(T.hit('０４５ 救急', ['045-000-1111', '救急外来']), true); assert.equal(T.hit('千葉', ['横浜']), false); assert.equal(T.hit('', ['x']), true);
  assert.deepEqual(T.parseCsv('\ufeff種類,名前\r\n"A,B","い""ろ"\r\n\r\n'), [['種類', '名前'], ['A,B', 'い"ろ']]);
  assert.deepEqual(['450001111', '9000001111', '119', '045-000-1111'].map(T.fixTel), ['0450001111', '09000001111', '119', '045-000-1111']);
});
