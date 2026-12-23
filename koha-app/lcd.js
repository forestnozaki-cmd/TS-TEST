/* Nikon NST-20SC の液晶(5×7ドット文字)専用の読み取り。
 * 画面の配置: 0行=VA 1行=HA 2行=HD、角度は 4-6桁=度 7=° 8-9=分 10=' 11-12=秒 13="
 * 距離は 3-6桁=整数部 7=小数点 8-10=小数部 16=M */
(function (root) {
  'use strict';
  const FONT = {
    '0': '.###./#...#/#..##/#.#.#/##..#/#...#/.###.',
    '1': '..#../.##../..#../..#../..#../..#../.###.',
    '2': '.###./#...#/....#/...#./..#../.#.../#####',
    '3': '#####/...#./..#../...#./....#/#...#/.###.',
    '4': '...#./..##./.#.#./#..#./#####/...#./...#.',
    '5': '#####/#..../####./....#/....#/#...#/.###.',
    '6': '..##./.#.../#..../####./#...#/#...#/.###.',
    '7': '#####/....#/...#./..#../.#.../.#.../.#...',
    '8': '.###./#...#/#...#/.###./#...#/#...#/.###.',
    '9': '.###./#...#/#...#/.####/....#/...#./.##..',
    'A': '.###./#...#/#...#/#...#/#####/#...#/#...#',
    'D': '###../#..#./#...#/#...#/#...#/#..#./###..',
    'H': '#...#/#...#/#...#/#####/#...#/#...#/#...#',
    'V': '#...#/#...#/#...#/#...#/#...#/.#.#./..#..',
    'S': '.####/#..../#..../.###./....#/....#/####.',
    'M': '#...#/##.##/#.#.#/#.#.#/#...#/#...#/#...#',
    ':': '...../.##../.##../...../.##../.##../.....',
    '.': '...../...../...../...../...../.##../.##..',
    '°': '###../#.#../###../...../...../...../.....',
    "'": '.##../..#../.#.../...../...../...../.....',
    '"': '.#.#./.#.#./.#.#./...../...../...../.....'
  };
  // 文字の周囲1ドット(空白)も含めた 7×9 の照合パターン(平均0・長さ1に正規化)
  const COLS = 7, ROWS = 9, N = COLS * ROWS;
  const TPL = {};
  for (const [ch, s] of Object.entries(FONT)) {
    const rows = s.split('/'), t = new Float64Array(N);
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (rows[r][c] === '#') t[(r + 1) * COLS + c + 1] = 1;
    normalize(t);
    TPL[ch] = t;
  }
  function normalize(v) {
    let m = 0; for (let i = 0; i < v.length; i++) m += v[i]; m /= v.length;
    let n = 0; for (let i = 0; i < v.length; i++) { v[i] -= m; n += v[i] * v[i]; }
    const sd = Math.sqrt(n / v.length);
    n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i] /= n;
    return sd;
  }

  function boxBlur(src, w, h, r) {
    const I = new Float64Array((w + 1) * (h + 1)), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { s += src[y * w + x]; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
        out[y * w + x] = (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
      }
    }
    return out;
  }
  // 照明むら・反射を打ち消して「文字の濃さ」にする
  function inkImage(gray, w, h) {
    const R = Math.round(w * 0.035);
    const mean = boxBlur(gray, w, h, R);
    const dev = new Float32Array(w * h);
    for (let i = 0; i < dev.length; i++) dev[i] = Math.abs(gray[i] - mean[i]);
    const md = boxBlur(dev, w, h, R);
    const ink = new Float32Array(w * h);
    for (let i = 0; i < ink.length; i++) ink[i] = Math.max(-1, Math.min(3, (mean[i] - gray[i]) / (md[i] + 6)));
    return boxBlur(ink, w, h, Math.max(1, Math.round(w * 0.0025)));
  }

  // p = [x0, y0, dx, dy, 行間, 傾き, 斜め] (dx,dy は1ドットの大きさ px)
  const buf = new Float64Array(N);
  function sample(img, p, line, col, ox, oy) {
    const [x0, y0, dx, dy, lp, slope, shear] = p, { ink, w, h } = img;
    const u0 = (col * 6 - 1 + 0.5 + ox) * dx, v0 = (line * lp - 1 + 0.5 + oy) * dy;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const u = u0 + c * dx, v = v0 + r * dy;
      const x = x0 + u + shear * v, y = y0 + v + slope * u;
      const xi = Math.floor(x), yi = Math.floor(y);
      let val = 0;
      if (xi >= 0 && yi >= 0 && xi < w - 1 && yi < h - 1) {
        const fx = x - xi, fy = y - yi, i = yi * w + xi;
        val = (ink[i] * (1 - fx) + ink[i + 1] * fx) * (1 - fy) + (ink[i + w] * (1 - fx) + ink[i + w + 1] * fx) * fy;
      }
      buf[r * COLS + c] = val;
    }
    return normalize(buf); // 戻り値は濃淡のばらつき
  }
  const dot = t => { let s = 0; for (let i = 0; i < N; i++) s += buf[i] * t[i]; return s; };

  const ANCHORS = [];
  for (const line of [0, 1]) ANCHORS.push([line, 1, 'A'], [line, 2, ':'], [line, 7, '°'], [line, 10, "'"], [line, 13, '"']);
  ANCHORS.push([2, 1, 'D'], [2, 2, ':'], [2, 7, '.']);
  const fitScore = (img, p) => {
    let s = 0;
    for (const [l, c, ch] of ANCHORS) { sample(img, p, l, c, 0, 0); s += dot(TPL[ch]); }
    return s / ANCHORS.length;
  };

  // 画面の位置・大きさ・傾きを探す
  function locate(img) {
    const { w, h } = img, top = [];
    let floor = -1;
    for (let dx = w * 0.0050; dx <= w * 0.0122; dx *= 1.045) {
      for (const aspect of [0.9, 1.0]) {
        const dy = dx * aspect, lp = 9.4;
        const xMax = w - 80 * dx, yMax = h - 25 * dy;
        for (let y0 = 0; y0 <= yMax; y0 += dy * 0.6) for (let x0 = -5 * dx; x0 <= xMax + 8 * dx; x0 += dx * 0.6) {
          const p = [x0, y0, dx, dy, lp, 0, 0];
          // まず「°」2か所と「D」で足切り
          sample(img, p, 1, 7, 0, 0); let q = dot(TPL['°']);
          if (q < 0.25) continue;
          sample(img, p, 0, 7, 0, 0); q += dot(TPL['°']);
          sample(img, p, 2, 1, 0, 0); q += dot(TPL.D);
          if (q < 1.0) continue;
          const s = fitScore(img, p);
          if (s > floor) {
            top.push({ p, s }); top.sort((a, b) => b.s - a.s);
            if (top.length > 60) { top.pop(); floor = top[top.length - 1].s; }
          }
        }
      }
    }
    // 上位候補を細かく追い込む
    let best = null;
    for (const c of top) {
      const step = [c.p[2] * 0.4, c.p[3] * 0.4, c.p[2] * 0.02, c.p[3] * 0.02, 0.25, 0.012, 0.02];
      let p = c.p.slice(), s = c.s;
      for (let it = 0; it < 6; it++) {
        let moved = true, guard = 0;
        while (moved && guard++ < 8) {
          moved = false;
          for (let k = 0; k < 7; k++) for (const sign of [1, -1]) {
            const t = p.slice(); t[k] += sign * step[k];
            const v = fitScore(img, t);
            if (v > s + 1e-4) { s = v; p = t; moved = true; break; }
          }
        }
        for (let k = 0; k < 7; k++) step[k] *= 0.6;
      }
      if (!best || s > best.s) best = { p, s };
    }
    return best;
  }

  // 1文字を判定(少しずらしながら照合)
  // ref: 同じ行の記号の濃さ。これより明らかに薄いマスは空白。中間は「?」にして採用しない
  function readCell(img, p, line, col, chars, ref = 0) {
    const score = {}; let spread = 0;
    for (const ch of chars) score[ch] = -1;
    for (let oy = -0.6; oy <= 0.61; oy += 0.3) for (let ox = -0.6; ox <= 0.61; ox += 0.3) {
      spread = Math.max(spread, sample(img, p, line, col, ox, oy));
      const penalty = 0.03 * (ox * ox + oy * oy);
      for (const ch of chars) { const v = dot(TPL[ch]) - penalty; if (v > score[ch]) score[ch] = v; }
    }
    const rank = Object.entries(score).sort((a, b) => b[1] - a[1]);
    const blank = { ch: ' ', q: rank[0][1], margin: 1, spread };
    if (spread < 0.22 || spread < ref * 0.55) return blank;
    if (ref && (spread < ref * 0.63 || rank[0][1] < 0.5)) return { ch: '?', q: rank[0][1], margin: 0, spread };
    if (rank[0][1] < 0.3) return blank;
    return { ch: rank[0][0], q: rank[0][1], margin: rank.length > 1 ? rank[0][1] - rank[1][1] : 1, spread };
  }

  // gray: 明るさ(赤成分)の配列。切り抜き画像を幅 WIDTH にそろえて渡す
  function read(gray, w, h) {
    const img = { ink: inkImage(gray, w, h), w, h };
    const fit = locate(img);
    const none = { angle: null, dist: null, score: fit ? fit.s : 0, mode: null };
    if (!fit || fit.s < 0.42) return none;
    const DIGITS = '0123456789';
    const ref = [readCell(img, fit.p, 0, 7, '°').spread, readCell(img, fit.p, 1, 7, '°').spread, readCell(img, fit.p, 2, 1, 'D').spread];
    const cells = (line, cols) => cols.map(c => readCell(img, fit.p, line, c, DIGITS, ref[line]));
    const text = list => list.map(c => c.ch).join('');
    const worst = list => list.filter(c => c.ch !== ' ').reduce((a, c) => ({ q: Math.min(a.q, c.q), margin: Math.min(a.margin, c.margin) }), { q: 1, margin: 1 });

    let angle = null;
    const d = cells(1, [4, 5, 6]), m = cells(1, [8, 9]), s = cells(1, [11, 12]);
    const ds = text(d), ms = text(m), ss = text(s);
    if (/^ *\d+$/.test(ds) && /^\d\d$/.test(ms) && /^\d\d$/.test(ss) && +ds < 360 && +ms < 60 && +ss < 60) {
      const k = worst([...d, ...m, ...s]);
      angle = { d: String(+ds), m: ms, s: ss, sure: k.q > 0.55 && k.margin > 0.05 };
    }
    // 2行目が HD か(SD/VD を距離として取り込まない)
    const label = readCell(img, fit.p, 2, 0, 'HSV').ch;
    let dist = null, distSure = false;
    if (label !== 'S' && label !== 'V') {
      const i = cells(2, [3, 4, 5, 6]), f = cells(2, [8, 9, 10]);
      const is = text(i), fs = text(f);
      if (/^ *\d+$/.test(is) && /^\d{3}$/.test(fs) && +(is + '.' + fs) > 0) {
        dist = String(+is) + '.' + fs;
        const k = worst([...i, ...f]); distSure = k.q > 0.55 && k.margin > 0.05;
      }
    }
    return { angle, dist, distSure, score: fit.s, mode: label, params: fit.p };
  }

  const api = { read, WIDTH: 560 };
  if (typeof module !== 'undefined') module.exports = api; else root.Lcd = api;
})(this);
