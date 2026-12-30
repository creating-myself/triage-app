/* 人体図。前面は「向かって左が本人の右」、背面は「向かって左が本人の左」。 */
(function (root) {
  'use strict';
  const FINDINGS = ['出血', '腫脹', '変形', '打撲痕', '切創・裂創', '擦過傷', '刺創', '熱傷', '切断', '圧痛', 'しびれ・麻痺', '骨折疑い'];
  // 向かって左半分の形。mirror は右側へ反転して使う
  const HALF = {
    chest: 'M99 69V127H70L66 86Q70 71 88 69Z', uarm: 'M64 79Q50 81 48 97L41 142L56 146L65 104Z', farm: 'M40 145L55 149L46 197L32 194Z',
    hand: 'M31 197L46 200L44 215Q36 224 30 214Z', thigh: 'M67 206L98 217L96 290H73Z', leg: 'M73 293H96L93 364H79Z', foot: 'M79 367H93L95 383Q82 391 70 383Z'
  };
  const MID = {
    f: { head: ['頭部', 'M80 31A20 25 0 0 1 120 31Z'], face: ['顔面', 'M80 33H120A20 25 0 0 1 80 33Z'], neck: ['頸部', 'M91 59H109V67H91Z'], belly: ['腹部', 'M70 130H130L127 168H73Z'], pelvis: ['骨盤部', 'M73 171H127L132 203L100 215L68 203Z'] },
    b: { head: ['後頭部', 'M80 33A20 25 0 0 1 120 33A20 25 0 0 1 80 33Z'], neck: ['後頸部', 'M91 59H109V67H91Z'], belly: ['腰部', 'M70 130H130L127 168H73Z'], pelvis: ['臀部', 'M73 171H127L132 203L100 215L68 203Z'] }
  };
  const NAMES = { chest: ['胸部', '背部'], uarm: ['上腕', '上腕'], farm: ['前腕', '前腕'], hand: ['手', '手'], thigh: ['大腿', '大腿'], leg: ['下腿', '下腿'], foot: ['足', '足'] };
  const REGIONS = {};
  ['f', 'b'].forEach((s, si) => {
    Object.entries(MID[s]).forEach(([k, [n, d]]) => { REGIONS[`${s}_${k}`] = { side: s, name: n, d }; });
    Object.entries(HALF).forEach(([k, d]) => [0, 1].forEach(m => {
      const lr = (s === 'f') === (m === 0) ? '右' : '左';
      REGIONS[`${s}_${k}_${lr === '右' ? 'r' : 'l'}`] = { side: s, name: lr + NAMES[k][si] + (si && k !== 'chest' ? '（後面）' : ''), d, mirror: !!m };
    }));
  });
  const text = (key, v) => `${REGIONS[key].name}：${[].concat((v && v.k) || [], (v && v.note) || []).join('・')}`;
  const entries = p => Object.entries((p && p.inj) || {}).filter(([k, v]) => Object.hasOwn(REGIONS, k) && v && typeof v === 'object');
  function svg(side, p, editable) {
    const on = Object.fromEntries(entries(p));
    const L = side === 'f' ? ['右', '左'] : ['左', '右'];
    return `<svg class="body" viewBox="20 0 160 396" role="group" aria-label="${side === 'f' ? '前面' : '背面'}"><text x="28" y="22">${L[0]}</text><text x="160" y="22">${L[1]}</text>${Object.entries(REGIONS).filter(([, r]) => r.side === side).map(([k, r]) => `<path d="${r.d}" ${r.mirror ? 'transform="translate(200 0) scale(-1 1)"' : ''} class="${on[k] ? 'hurt' : ''}" ${editable ? `data-a="region" data-k="${k}" role="button" tabindex="0"` : ''} aria-label="${r.name}${on[k] ? ' 所見あり' : ''}"><title>${r.name}</title></path>`).join('')}</svg>`;
  }
  root.Body = { FINDINGS, REGIONS, text, entries, svg };
})(self);
