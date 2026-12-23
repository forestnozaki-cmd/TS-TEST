/* 光波座標計算・DXF出力(画面に依存しない部分) */
(function (root) {
  'use strict';
  const num = v => (v === '' || v == null) ? NaN : Number(v);

  // 点の状態: empty / ng / ok
  function pointState(p) {
    if ([p.d, p.m, p.s, p.dist].every(v => v === '' || v == null)) return 'empty';
    const d = num(p.d), m = num(p.m || 0), s = num(p.s || 0), l = num(p.dist);
    if (!(d >= 0 && d < 360 && m >= 0 && m < 60 && s >= 0 && s < 60 && l > 0)) return 'ng';
    return 'ok';
  }
  // 従来エクセルと同じ: CAD角度 = -(度+分/60+秒/3600)、単位mm
  function localXY(p) {
    const a = -(num(p.d) + num(p.m || 0) / 60 + num(p.s || 0) / 3600) * Math.PI / 180;
    const l = num(p.dist) * 1000;
    return { x: l * Math.cos(a), y: l * Math.sin(a) };
  }

  // 回転+平行移動(縮尺は変えない)の最小二乗あてはめ
  function fit(pairs) {
    const n = pairs.length;
    const c = k => ({ x: pairs.reduce((s, q) => s + q[k].x, 0) / n, y: pairs.reduce((s, q) => s + q[k].y, 0) / n });
    const cl = c('l'), cg = c('g');
    let dot = 0, cross = 0, span = 0;
    for (const q of pairs) {
      const ax = q.l.x - cl.x, ay = q.l.y - cl.y, bx = q.g.x - cg.x, by = q.g.y - cg.y;
      dot += ax * bx + ay * by;
      cross += ax * by - ay * bx;
      span = Math.max(span, 2 * Math.hypot(ax, ay));
    }
    const th = Math.atan2(cross, dot), cs = Math.cos(th), sn = Math.sin(th);
    const tx = cg.x - (cs * cl.x - sn * cl.y), ty = cg.y - (sn * cl.x + cs * cl.y);
    const map = p => ({ x: cs * p.x - sn * p.y + tx, y: sn * p.x + cs * p.y + ty });
    const res = pairs.map(q => { const r = map(q.l); return Math.hypot(r.x - q.g.x, r.y - q.g.y); });
    return { map, theta: th, res, maxRes: Math.max(...res), span };
  }

  // 全エリアをエリア1の座標系へ
  function solve(project) {
    const known = {}; // "area:no" -> 全体座標
    const areas = project.areas.map((area, ai) => {
      const out = { index: ai, aligned: ai === 0, points: [], ties: 0, maxRes: null, span: null, broken: 0, bad: [] };
      const list = [];
      for (const p of area.points) {
        const st = pointState(p);
        if (st === 'ng') out.bad.push(p.no);
        if (st === 'ok') list.push({ p, l: localXY(p) });
        else if (p.tie && ai > 0) out.broken++;
      }
      let map = q => q;
      if (ai > 0) {
        const pairs = [];
        for (const it of list) {
          if (!it.p.tie) continue;
          const g = it.p.tie.area < ai ? known[it.p.tie.area + ':' + it.p.tie.no] : null;
          if (g) pairs.push({ l: it.l, g }); else out.broken++;
        }
        out.ties = pairs.length;
        if (pairs.length >= 2) {
          const f = fit(pairs);
          if (f.span > 1) { map = f.map; out.aligned = true; out.maxRes = f.maxRes; out.span = f.span; }
        }
      }
      out.station = map({ x: 0, y: 0 });
      for (const it of list) {
        const g = map(it.l);
        out.points.push({ no: it.p.no, name: it.p.name || '', tie: ai > 0 ? it.p.tie : null, x: g.x, y: g.y });
        if (out.aligned) known[ai + ':' + it.p.no] = g;
      }
      return out;
    });
    return { areas, known };
  }

  // Shift-JIS(CP932): ブラウザのデコーダから逆引き表を作る
  let sjisMap = null;
  function sjis(str) {
    if (!sjisMap) {
      sjisMap = new Map();
      const dec = new TextDecoder('shift_jis', { fatal: true });
      const add = bytes => {
        try { const c = dec.decode(new Uint8Array(bytes)); if (c.length === 1 && !sjisMap.has(c)) sjisMap.set(c, bytes); } catch (e) { }
      };
      for (let b = 0x20; b < 0x7f; b++) add([b]);
      add([13]); add([10]);
      for (let b = 0xa1; b <= 0xdf; b++) add([b]);
      // NEC特殊文字・漢字を先に登録(IBM拡張の重複は後回し)
      for (let h = 0x81; h <= 0xfc; h++) {
        if (h >= 0xa0 && h <= 0xdf) continue;
        for (let l = 0x40; l <= 0xfc; l++) if (l !== 0x7f) add([h, l]);
      }
    }
    const out = [];
    for (const c of str) out.push(...(sjisMap.get(c) || [0x3f]));
    return new Uint8Array(out);
  }

  const COLORS = [7, 1, 3, 5, 6, 4, 2, 30, 94, 210];

  // DXF R12。mm単位の実寸
  function dxf(project, opt) {
    const sol = solve(project);
    const h = opt.scale * 2.5; // 図面上2.5mmの文字
    const out = [];
    const g = (...a) => { for (let i = 0; i < a.length; i += 2) out.push(String(a[i]), String(a[i + 1])); };
    const f = v => (Math.abs(v) < 5e-4 ? 0 : v).toFixed(3);
    const layers = sol.areas.map((a, i) => 'AREA' + (i + 1) + (a.aligned ? '' : '_NG'));
    g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 9, '$DWGCODEPAGE', 3, 'ANSI_932', 0, 'ENDSEC');
    g(0, 'SECTION', 2, 'TABLES');
    g(0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, '0.0', 0, 'ENDTAB');
    g(0, 'TABLE', 2, 'LAYER', 70, layers.length);
    layers.forEach((n, i) => g(0, 'LAYER', 2, n, 70, 0, 62, COLORS[i % COLORS.length], 6, 'CONTINUOUS'));
    g(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
    sol.areas.forEach((a, i) => {
      if (!a.points.length) return;
      const ly = layers[i];
      const text = (x, y, s) => g(0, 'TEXT', 8, ly, 10, f(x), 20, f(y), 30, '0.0', 40, f(h), 1, s);
      for (const p of a.points) {
        g(0, 'POINT', 8, ly, 10, f(p.x), 20, f(p.y), 30, '0.0');
        // 共通点は元エリア側にだけ名称を書く(文字の重なり防止)
        if (!(p.tie && a.aligned)) text(p.x + h * 0.3, p.y + h * 0.3, (i + 1) + '-' + p.no + p.name);
      }
      if (opt.station) { // 器械点: 十字と円
        const s = a.station, r = h * 0.6;
        g(0, 'CIRCLE', 8, ly, 10, f(s.x), 20, f(s.y), 30, '0.0', 40, f(r));
        g(0, 'LINE', 8, ly, 10, f(s.x - r), 20, f(s.y), 30, '0.0', 11, f(s.x + r), 21, f(s.y), 31, '0.0');
        g(0, 'LINE', 8, ly, 10, f(s.x), 20, f(s.y - r), 30, '0.0', 11, f(s.x), 21, f(s.y + r), 31, '0.0');
        text(s.x + r, s.y - h * 1.2, '器械点' + (i + 1));
      }
    });
    g(0, 'ENDSEC', 0, 'EOF');
    return out.join('\r\n') + '\r\n';
  }

  const api = { pointState, localXY, fit, solve, dxf, sjis };
  if (typeof module !== 'undefined') module.exports = api; else root.Koha = api;
})(this);
