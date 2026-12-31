/* 傷病者記録のPDFを端末の中で作る（外部へは送らない）。
 * 1人につきA4を2ページ（表：タッグと搬送、裏：経過・人体図・写真）に必ず収める。両面印刷で1人1枚になる。
 * ページに描いて画像としてPDFに収める。日本語フォントの埋め込みが要らず、どのスマホでも同じ見た目になる。 */
(function (root) {
  'use strict';
  const W = 1240, H = 1754, Z = 1.5, M = 70, F = '"Hiragino Sans","Noto Sans JP","Noto Sans CJK JP","Yu Gothic",Meiryo,sans-serif';
  const COL = { '0': ['#111', '#fff'], '1': ['#e0131f', '#fff'], '2': ['#ffe100', '#111'], '3': ['#0b8f45', '#fff'] }, YEL = '#fffcc8', PAPER = '#e2f3fa', INK = '#14202a', MUT = '#566570';
  const SYM = { '0': '0', '1': 'Ⅰ', '2': 'Ⅱ', '3': 'Ⅲ' }, JA = { '0': '黒', '1': '赤', '2': '黄', '3': '緑' };

  function Doc(foot) {
    const pages = []; let side = ''; let c, g, y;
    const font = (s, b) => { g.font = `${b ? 700 : 400} ${s}px ${F}`; };
    const d = {
      get y() { return y; }, set y(v) { y = v; },
      page(t) { d.flush(); side = t || ''; c = document.createElement('canvas'); c.width = W * Z; c.height = H * Z; g = c.getContext('2d'); g.scale(Z, Z); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.textBaseline = 'alphabetic'; y = M; },
      flush() { if (!c) return; font(20); g.fillStyle = MUT; g.textAlign = 'left'; g.fillText(foot, M, H - 36); g.textAlign = 'right'; g.fillText(side, W - M, H - 36); g.textAlign = 'left'; pages.push(bytes(c.toDataURL('image/jpeg', 0.85))); c.width = c.height = 1; c = null; },
      // 決まった高さに収まるまで字を小さくする。それでも入らない分は切り、件数を返す
      fit(items, w, maxH, big, small) { for (let z = big; ; z--) { const lh = Math.round(z * 1.36), ls = items.map(t => d.wrap(t, w, z)), n = ls.reduce((a, l) => a + l.length, 0); if (n * lh <= maxH) return { z, lh, lines: ls.flat(), cut: 0 }; if (z <= small) { const out = []; let k = 0; for (const l of ls) { if ((out.length + l.length + 1) * lh > maxH) break; out.push(...l); k++; } return { z, lh, lines: out, cut: ls.length - k }; } } },
      wrap(t, w, s, b) { // 1文字ずつ測って折り返す
        font(s, b); const out = [];
        String(t === null || t === undefined ? '' : t).split('\n').forEach(line => { let cur = ''; for (const ch of line) { if (cur && g.measureText(cur + ch).width > w) { if ('、。）」］・'.includes(ch)) { cur += ch; out.push(cur); cur = ''; continue; } out.push(cur); cur = ch; } else cur += ch; } if (cur || !line) out.push(cur); });
        return out;
      },
      text(t, x, yy, s = 26, o = {}) { font(s, o.b); g.fillStyle = o.c || INK; g.textAlign = o.a || 'left'; g.fillText(t, x, yy); g.textAlign = 'left'; },
      width(t, s, b) { font(s, b); return g.measureText(t).width; },
      rect(x, yy, w, h, fill, line = 2) { if (fill) { g.fillStyle = fill; g.fillRect(x, yy, w, h); } if (line) { g.strokeStyle = '#111'; g.lineWidth = line; g.strokeRect(x, yy, w, h); } },
      line(x1, y1, x2, y2, w = 3, col = '#111') { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); },
      oval(x, yy, rx, ry) { g.strokeStyle = '#111'; g.lineWidth = 4; g.beginPath(); g.ellipse(x, yy, rx, ry, 0, 0, Math.PI * 2); g.stroke(); },
      chip(cat, x, yy, w = 88, h = 40) { const k = COL[cat]; if (!k) return; g.fillStyle = k[0]; g.fillRect(x, yy, w, h); d.text(`${SYM[cat]} ${JA[cat]}`, x + w / 2, yy + h / 2 + 9, 25, { b: 1, c: k[1], a: 'center' }); },
      h2(t) { y += 8; d.text(t, M, y + 28, 30, { b: 1, c: '#0b5cad' }); d.line(M, y + 42, W - M, y + 42, 2, '#0b5cad'); y += 60; },
      image(im, x, yy, w, h) { const k = Math.min(w / im.naturalWidth, h / im.naturalHeight), iw = im.naturalWidth * k, ih = im.naturalHeight * k; g.drawImage(im, x + (w - iw) / 2, yy, iw, ih); return ih; },
      path(p, tx, hurt) { g.save(); g.translate(tx.x, tx.y); g.scale(tx.k, tx.k); if (p.mirror) { g.translate(200, 0); g.scale(-1, 1); } const q = new Path2D(p.d); g.fillStyle = hurt ? '#f0867b' : '#fff'; g.fill(q); g.strokeStyle = hurt ? '#7d0f0a' : '#3a4a55'; g.lineWidth = hurt ? 2 : 1.2; g.lineJoin = 'round'; g.stroke(q); g.restore(); },
      done() { d.flush(); return pages; }
    };
    return d;
  }
  const bytes = u => { const s = atob(u.split(',')[1]), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
  const load = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });

  function pdf(pages, title) {
    const enc = new TextEncoder(), parts = [], off = []; let len = 0;
    const put = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (n, f) => { off[n] = len; put(`${n} 0 obj\n`); f(); put('\nendobj\n'); };
    put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>'));
    obj(2, () => put(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}]>>`));
    const hex = Array.from(title, ch => ch.codePointAt(0) > 0xffff ? '003F' : ch.charCodeAt(0).toString(16).padStart(4, '0')).join('');
    obj(3, () => put(`<</Title<FEFF${hex}>>>`));
    pages.forEach((im, i) => {
      const n = 4 + i * 3, s = 'q 595.28 0 0 841.89 0 0 cm /I Do Q';
      obj(n, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</XObject<</I ${n + 2} 0 R>>>>/Contents ${n + 1} 0 R>>`));
      obj(n + 1, () => put(`<</Length ${s.length}>>stream\n${s}\nendstream`));
      obj(n + 2, () => { put(`<</Type/XObject/Subtype/Image/Width ${W * Z}/Height ${H * Z}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${im.length}>>stream\n`); put(im); put('\nendstream'); });
    });
    const x = len, n = off.length;
    put(`xref\n0 ${n}\n0000000000 65535 f \n${off.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer<</Size ${n}/Root 1 0 R/Info 3 0 R>>\nstartxref\n${x}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  /* r: app.js が用意した1人分の記録 */
  async function person(d, r) {
    d.page(`${r.no}　表`);
    // 見出し
    d.text('傷病者記録', M, d.y + 34, 36, { b: 1 }); d.rect(M + 210, d.y + 4, 110, 38, null, 2); d.text('訓練用', M + 265, d.y + 32, 24, { b: 1, a: 'center' });
    d.text(`${r.incident}　出力 ${r.printed}`, W - M, d.y + 32, 22, { c: MUT, a: 'right' }); d.line(M, d.y + 56, W - M, d.y + 56, 4); d.y += 74;
    if (r.cat) d.chip(r.cat, M, d.y, 130, 60); d.text(r.no, M + 150, d.y + 46, 46, { b: 1 }); const nw = d.width(r.no, 46, 1);
    d.text([r.name, r.ageT, r.sexT].filter(Boolean).join('・'), M + 180 + nw, d.y + 44, 32); if (r.old.length) d.text(`旧番号 ${r.old.join('、')}`, W - M, d.y + 44, 24, { c: MUT, a: 'right' });
    d.y += 80; if (r.flag) { d.text(r.flag, M, d.y + 22, 24, { b: 1, c: '#b3120f' }); d.y += 36; }
    // タッグ
    const X = M, TW = W - M * 2; let y0 = d.y;
    const room = H - 70 - (d.y + 52 + 804 + 44 * (r.cat ? Number(r.cat) + 1 : 0) + 130), nt = d.fit(r.lines, TW - 28, room - 48, 25, 17), nh = Math.max(110, nt.lines.length * nt.lh + (nt.cut ? nt.lh : 0) + 48);
    const row = (h, cells) => { let x = X; cells.forEach(k => { const w = TW * k.w; d.rect(x, d.y, w, h, k.y ? YEL : PAPER, 2); if (k.l) d.text(k.l, x + 10, d.y + 24, 18, { c: '#222' }); if (k.f) k.f(x, d.y, w, h); else { let s = k.s || 28, ls = d.wrap(k.v, w - 20, s, 1); while (ls.length * (s + 6) > h - 32 && s > 16) { s -= 2; ls = d.wrap(k.v, w - 20, s, 1); } const lh = s + 6, top = d.y + 30 + (h - 34 - ls.length * lh) / 2; ls.forEach((t, i) => d.text(t, x + 12, top + lh * (i + 1) - 7, s, { b: 1 })); } x += w; }); d.y += h; };
    const opts = (list, sel, s = 24, top = 22) => (x, y, w, h) => { const st = (h - top - 4) / list.length; list.forEach((t, i) => { const cy = y + top + st * (i + 0.5); d.text(t, x + w / 2, cy + s * 0.36, s, { a: 'center', b: sel === t }); if (sel === t) d.oval(x + w / 2, cy, d.width(t, s, 1) / 2 + 16, Math.min(st / 2, s * 0.72)); }); };
    d.rect(X, d.y, TW, 52, PAPER, 0); d.text(`（部隊名：${r.unit}）`, X + 12, d.y + 36, 28, { b: 1 }); d.text(`（災害現場用）　${r.org}`, W - M - 12, d.y + 36, 24, { a: 'right' }); d.y += 52;
    row(116, [{ w: .17, l: 'カードNo.', v: r.num, s: 44 }, { w: .45, l: '氏名(Name)', v: r.name }, { w: .19, l: '年齢(Age)', v: r.age, y: 1, s: 38 }, { w: .19, l: '性別(Sex)', y: 1, f: opts(['男(M)', '女(F)'], r.sexT === '男' ? '男(M)' : r.sexT === '女' ? '女(F)' : '', 23, 32) }]);
    row(84, [{ w: .66, l: '住所(Address)', v: r.addr, s: 25 }, { w: .34, l: '電話(Phone)', v: r.tel }]);
    row(120, [{ w: .6, l: 'トリアージ実施月日・時刻', v: r.times.join('\n'), y: 1, s: 26 }, { w: .4, l: 'トリアージ実施者氏名', v: r.bys.join('\n'), y: 1, s: 26 }]);
    row(80, [{ w: .5, l: '搬送機関名', v: r.carrier }, { w: .5, l: '収容医療機関名', v: r.hospital }]);
    row(96, [{ w: .42, l: 'トリアージ実施場所', v: r.places.join('、'), y: 1 }, { w: .58, l: 'トリアージ区分', y: 1, f(x, y, w, h) { ['0', '1', '2', '3'].forEach((c, i) => { const cx = x + w * (i + .5) / 4, cy = y + h / 2 + 10; d.text(SYM[c], cx, cy + 14, 40, { a: 'center', b: c === r.cat }); if (c === r.cat || r.passed.includes(c)) d.oval(cx, cy, 44, 30); if (c !== r.cat && r.passed.includes(c)) { d.line(cx - 54, cy - 4, cx + 54, cy - 4); d.line(cx - 54, cy + 5, cx + 54, cy + 5); } }); } }]);
    row(128, [{ w: .7, l: 'トリアージ実施機関(実施隊名)', v: r.orgs.join('\n'), y: 1, s: 26 }, { w: .3, y: 1, f: opts(['医師', '救急救命士', 'その他'], r.qual, 22) }]);
    row(128, [{ w: .17, l: '救助活動', y: 1, f(x, y, w, h) { ['有', '無'].forEach((t, i) => { const cx = x + w * (i ? .72 : .28); d.text(t, cx, y + h / 2 + 22, 30, { a: 'center', b: r.rescue === t }); if (r.rescue === t) d.oval(cx, y + h / 2 + 12, 28, 26); }); d.text('・', x + w / 2, y + h / 2 + 22, 26, { a: 'center' }); } }, { w: .37, l: '救出場所', v: r.rescuePlace, y: 1, s: 25 }, { w: .28, l: '救出隊名', v: r.rescueTeam, y: 1, s: 25 }, { w: .18, y: 1, f: opts(['消防隊', '救助隊', '救急隊'], r.rescueKind, 22) }]);
    row(nh, [{ w: 1, l: '症状等・特記事項', f(x, y) { nt.lines.forEach((t, i) => d.text(t, x + 14, y + 36 + (i + 1) * nt.lh - 4, nt.z)); if (nt.cut) d.text('（続きは裏面）', x + 14, y + 36 + (nt.lines.length + 1) * nt.lh - 4, nt.z, { c: MUT }); } }]);
    const cs = ['0', '1', '2', '3'].filter(c => r.cat && Number(c) <= Number(r.cat)); cs.forEach(c => { d.rect(X, d.y, TW, 44, COL[c][0], 2); d.text(SYM[c], W / 2, d.y + 34, 32, { b: 1, c: COL[c][1], a: 'center' }); d.y += 44; });
    d.rect(X, y0, TW, d.y - y0, null, 4);
    // 搬送
    d.h2('搬送'); [`搬送先：${r.hospital || '未定'}　　搬送部隊：${r.carrier || '未定'}　　状況：${r.status}`, [['搬送先決定', r.decided], ['伝達', r.told], ['搬送開始', r.depart], ['病院到着', r.arrive]].filter(x => x[1]).map(x => `${x[0]} ${x[1]}`).join('　　')].filter(Boolean).forEach(t => d.wrap(t, TW, 26).forEach(l => { d.text(l, M, d.y + 26, 24); d.y += 36; }));

    // 裏面
    d.page(`${r.no}　裏`); if (r.cat) d.chip(r.cat, M, d.y, 96, 42); d.text(`${r.no}　${[r.name, r.ageT, r.sexT].filter(Boolean).join('・')}`, M + 112, d.y + 32, 30, { b: 1 }); d.y += 50;
    const np = r.photos.length, END = H - 70;
    // 経過：字を小さくしても入らないほど多いときは、初回と新しい判定を残す
    d.h2(`トリアージの経過（${r.rounds.length}回）`);
    const maxT = np ? 640 : 820, lay = (list, z) => list.map(q => { const f = d.wrap(`${q.findings || '所見の記録なし'}　［${q.who}］`, TW - 160, z), lh = Math.round(z * 1.36); return { q, f, lh, h: lh * (f.length + 1) + 14 }; }), sum = a => a.reduce((n, x) => n + x.h, 0);
    let z = 24, rows = lay(r.rounds.map((q, i) => Object.assign({ i }, q)), z); while (sum(rows) > maxT && z > 16) rows = lay(rows.map(x => x.q), --z);
    let skip = 0; while (sum(rows) > maxT - 30 && rows.length > 2 && z <= 16) { rows.splice(1, 1); skip++; }
    rows.forEach((x, n) => {
      const t = d.y; d.text(String(x.q.i + 1), M + 34, t + x.lh, z, { b: 1, a: 'right' }); d.chip(x.q.cat, M + 48, t + 3, 88, Math.min(40, x.lh + 6)); d.text(`${x.q.time}　${x.q.method}`, M + 156, t + x.lh, z, { b: 1 });
      x.f.forEach((l, k) => d.text(l, M + 156, t + x.lh * (k + 2), z)); d.y += x.h; d.line(M, d.y - 4, W - M, d.y - 4, 1, '#b9c5cc');
      if (n === 0 && skip) { d.text(`（途中の${skip}回は省略。アプリの画面で確認できます）`, M + 156, d.y + 20, 19, { c: MUT }); d.y += 30; }
    });
    // 人体図と所見
    const B = root.Body; d.h2('負傷部位・追記'); const top = d.y, k = 1.2;
    ['f', 'b'].forEach((q, i) => { const x = M + i * 235 - 24; d.text(q === 'f' ? '前面' : '背面', x + 100 * k, top + 20, 22, { b: 1, a: 'center' }); d.text(q === 'f' ? '右' : '左', x + 26 * k, top + 56, 19, { c: MUT }); d.text(q === 'f' ? '左' : '右', x + 164 * k, top + 56, 19, { c: MUT }); Object.entries(B.REGIONS).filter(([, v]) => v.side === q).forEach(([id, v]) => d.path(v, { x, y: top + 26, k }, !!r.inj[id])); });
    const lx = M + 490, bh = 26 + 392 * k, it = Object.values(r.inj).map(t => '・' + t).concat(r.notes.map(t => '追記 ' + t), r.attach.length ? ['カードの付け替え　' + r.attach.join('　')] : []);
    const fx = d.fit(it.length ? it : ['記録はありません。'], W - M - lx, bh - 24, 24, 15); fx.lines.forEach((l, i) => d.text(l, lx, top + (i + 1) * fx.lh, fx.z)); if (fx.cut) d.text(`（ほか${fx.cut}件はアプリの画面で確認）`, lx, top + (fx.lines.length + 1) * fx.lh, fx.z, { c: MUT });
    d.y = top + bh + 4;
    // 写真：枚数に合わせて並べ方を変え、1枚の裏面に収める
    let miss = 0; if (!np) return 0;
    const show = r.photos.slice(0, 12); d.h2(`写真（${np}枚）${np > 12 ? '　※先に撮った12枚を掲載' : ''}`);
    const cols = show.length <= 2 ? 2 : show.length <= 3 ? 3 : show.length <= 8 ? 4 : 6, rn = Math.ceil(show.length / cols), gap = 14, w = (TW - gap * (cols - 1)) / cols, cap = cols > 3 ? 40 : 30, h = (END - d.y - rn * cap - (rn - 1) * 6) / rn;
    for (let i = 0; i < show.length; i++) {
      const x = M + (i % cols) * (w + gap), y = d.y + Math.floor(i / cols) * (h + cap + 6), src = await root.Photo.get(show[i].id), im = src && await load(src), cz = cols > 3 ? 15 : 20;
      let ih = h; if (im) ih = d.image(im, x, y, w, h); else { miss++; d.rect(x, y, w, h, '#eef2f4', 1); d.text('未着', x + w / 2, y + h / 2, 22, { a: 'center', c: MUT }); }
      d.wrap(show[i].cap, w, cz).slice(0, cols > 3 ? 2 : 1).forEach((t, q) => d.text(t, x, y + ih + cz + 4 + q * (cz + 3), cz));
    }
    return miss;
  }
  root.Report = {
    async make(list, title, foot, tick) { const d = Doc(foot); let miss = 0; for (let i = 0; i < list.length; i++) { if (tick) tick(i + 1); miss += await person(d, list[i]); await new Promise(f => setTimeout(f)); } return { blob: pdf(d.done(), title), miss }; }
  };
})(self);
