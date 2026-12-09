'use strict';
/* 火箭飞鼠：航线。地形照着航线雕——每段给转角、地面坡度、理想飞行线离地多高、横剖面长什么样；
   光圈和金币沿航线摆。全程：雪鹰峰顶起跳 → 断崖俯冲 → 冰脊 → 风口 → 一线峡 → 上升气流 → 松涛林海 → 瀑布河谷 → 镜湖 */
const Course = (() => {
  const DS = 5;            // 航线采样间距（米）
  const D2R = Math.PI / 180;

  // 横剖面参数（都以中线谷底为 0 往两侧量，单位米）：
  //   Hw 两侧岩壁高，w0..w1 岩壁从谷底立起的横向范围，kOut 壁顶以外继续上坡的斜率
  //   kLin 从中线起的线性坡（负数表示两侧下落），kDrop 山脊两侧加速下坠，flatW 中线平台半宽
  //   rough 岩壁与坡面的粗糙起伏，W1..W2 并入周边群山的过渡带，off 周边群山相对谷底的抬升
  //   forest 林木多少，river 谷底溪流
  const PROF = {
    summit: { Hw: 0, w0: 10, w1: 40, kOut: 0, kLin: -0.62, kDrop: 0.4, rough: 7, flatW: 5, W1: 160, W2: 440, forest: 0, river: 0, off: -260 },
    face: { Hw: 80, w0: 110, w1: 290, kOut: 0.32, kLin: 0.16, kDrop: 0, rough: 20, flatW: 0, W1: 320, W2: 720, forest: 0, river: 0, off: 120 },
    ridge: { Hw: 0, w0: 10, w1: 40, kOut: 0, kLin: 0, kDrop: 0.62, rough: 8, flatW: 8, W1: 260, W2: 540, forest: 0, river: 0, off: -230 },
    col: { Hw: 175, w0: 28, w1: 80, kOut: 0.5, kLin: 0, kDrop: 0, rough: 24, flatW: 0, W1: 150, W2: 270, forest: 0, river: 0, off: 170 },
    canyon: { Hw: 245, w0: 21, w1: 122, kOut: 0.45, kLin: 0, kDrop: 0, rough: 30, flatW: 0, W1: 130, W2: 215, forest: 0.12, river: 0.35, off: 280 },
    open: { Hw: 0, w0: 10, w1: 40, kOut: 0, kLin: 0.14, kDrop: 0, rough: 12, flatW: 0, W1: 230, W2: 470, forest: 0.55, river: 0, off: 60 },
    forest: { Hw: 45, w0: 150, w1: 370, kOut: 0.3, kLin: 0.24, kDrop: 0, rough: 10, flatW: 0, W1: 370, W2: 690, forest: 1, river: 0.25, off: 150 },
    gorge: { Hw: 190, w0: 34, w1: 155, kOut: 0.35, kLin: 0, kDrop: 0, rough: 26, flatW: 0, W1: 205, W2: 335, forest: 0.55, river: 1, off: 235 },
    meadow: { Hw: 70, w0: 340, w1: 700, kOut: 0.25, kLin: 0.05, kDrop: 0, rough: 4, flatW: 0, W1: 520, W2: 960, forest: 0.65, river: 0, off: 50 },
  };
  const KEYS = ['Hw', 'w0', 'w1', 'kOut', 'kLin', 'kDrop', 'rough', 'flatW', 'W1', 'W2', 'forest', 'river', 'off'];

  // 航段：len 长度，turn 转角（度，正为右转；数组表示分几段连续转），slope 地面下降角（度，负为上坡），clear 理想飞行线离地高度
  const PRE = 1000, POST = 1800;
  const SEGS = [
    { key: 'pre', len: PRE, turn: 0, slope: -46, clear: 40, prof: 'summit' },
    { key: 'exit', name: '雪鹰峰顶', len: 32, turn: 0, slope: 0, clear: 1.0, prof: 'summit' },
    { key: 'cliff', name: '断崖', len: 60, turn: 0, slope: 74, clear: 150, prof: 'summit' },
    { key: 'face', name: '断崖俯冲', len: 640, turn: 28, slope: 37, clear: 48, prof: 'face' },
    { key: 'ridge', name: '冰脊', len: 560, turn: -40, slope: 14, clear: 17, prof: 'ridge' },
    { key: 'col', name: '风口', len: 180, turn: 10, slope: 12, clear: 24, prof: 'col' },
    { key: 'canyon', name: '一线峡', len: 1150, turn: [38, -58, 50, -30], slope: 17, clear: 30, prof: 'canyon' },
    { key: 'updraft', name: '上升气流', len: 420, turn: 15, slope: 4, clear: 46, prof: 'open' },
    { key: 'forest', name: '松涛林海', len: 1050, turn: -35, slope: 20, clear: 33, prof: 'forest' },
    { key: 'gorge', name: '瀑布河谷', len: 820, turn: [30, -25], slope: 18, clear: 34, prof: 'gorge' },
    { key: 'finish', name: '镜湖', len: 520, turn: -10, slope: 3, clear: 30, prof: 'meadow' },
    { key: 'post', len: POST, turn: 0, slope: -1, clear: 30, prof: 'meadow' },
  ];
  const START_FLOOR = 2600;

  // 光圈：seg 所在航段，u 段内位置（0..1），lat 横向偏移（右正），up 上下偏移，type 种类，item 道具
  //   ring 普通圈  boost 加速圈  item 道具圈  lift 上升气流圈  finish 终点
  const RINGS = [
    { seg: 'face', u: 0.2, type: 'ring' },
    { seg: 'face', u: 0.45, lat: -9, type: 'ring' },
    { seg: 'face', u: 0.7, type: 'item', item: 'magnet' },
    { seg: 'face', u: 0.93, lat: 3, type: 'ring' },
    { seg: 'ridge', u: 0.15, up: -3, type: 'ring' },
    { seg: 'ridge', u: 0.42, type: 'item', item: 'double' },
    { seg: 'ridge', u: 0.68, up: -2, type: 'ring' },
    { seg: 'ridge', u: 0.92, type: 'ring' },
    { seg: 'col', u: 0.55, type: 'boost' },
    { seg: 'canyon', u: 0.06, type: 'ring' },
    { seg: 'canyon', u: 0.2, lat: 7, type: 'ring' },
    { seg: 'canyon', u: 0.34, type: 'item', item: 'shield' },
    { seg: 'canyon', u: 0.48, lat: -7, type: 'ring' },
    { seg: 'canyon', u: 0.62, type: 'boost' },
    { seg: 'canyon', u: 0.76, up: -6, type: 'ring' },
    { seg: 'canyon', u: 0.9, type: 'ring' },
    { seg: 'updraft', u: 0.1, up: -14, type: 'lift' },
    { seg: 'updraft', u: 0.42, up: 16, type: 'lift' },
    { seg: 'updraft', u: 0.82, up: 12, type: 'ring' },
    { seg: 'forest', u: 0.08, type: 'item', item: 'rocket' },
    { seg: 'forest', u: 0.24, up: -6, type: 'ring' },
    { seg: 'forest', u: 0.4, lat: 11, type: 'ring' },
    { seg: 'forest', u: 0.55, type: 'boost' },
    { seg: 'forest', u: 0.71, lat: -11, up: -4, type: 'ring' },
    { seg: 'forest', u: 0.87, type: 'item', item: 'magnet' },
    { seg: 'gorge', u: 0.1, type: 'ring' },
    { seg: 'gorge', u: 0.3, lat: 8, type: 'ring' },
    { seg: 'gorge', u: 0.5, type: 'boost' },
    { seg: 'gorge', u: 0.7, type: 'item', item: 'double' },
    { seg: 'gorge', u: 0.9, up: -5, type: 'ring' },
    { seg: 'finish', u: 0.3, type: 'boost' },
    { seg: 'finish', u: 0.72, type: 'finish' },
  ];

  // 沿 s 做高斯平滑（数组两端按边界值延拓）
  function smooth(a, sigma) {
    const r = Math.ceil(sigma * 3 / DS), n = a.length, w = [], out = new Float32Array(n);
    let tw = 0; for (let k = -r; k <= r; k++) { const v = Math.exp(-0.5 * (k * DS / sigma) ** 2); w.push(v); tw += v; }
    for (let i = 0; i < n; i++) { let s = 0; for (let k = -r; k <= r; k++) s += a[clamp(i + k, 0, n - 1)] * w[k + r]; out[i] = s / tw; }
    return out;
  }

  function build() {
    const total = SEGS.reduce((t, g) => t + g.len, 0);
    const n = Math.round(total / DS) + 1;
    const C = { DS, n, PRE, PROF, KEYS, segs: [], rings: RINGS };
    const kap = new Float32Array(n), slope = new Float32Array(n), clear = new Float32Array(n);
    const prm = {}; for (const k of KEYS) prm[k] = new Float32Array(n);
    // 1) 逐段铺原始参数
    let s0 = -PRE;
    for (const g of SEGS) {
      const turns = Array.isArray(g.turn) ? g.turn : [g.turn], sub = g.len / turns.length;
      const a = Math.round((s0 + PRE) / DS), b = Math.round((s0 + g.len + PRE) / DS);
      for (let i = a; i < Math.min(b, n); i++) {
        const u = clamp(i * DS - PRE - s0, 0, g.len - 1e-6), k = Math.min(turns.length - 1, Math.floor(u / sub)), v = (u - k * sub) / sub;
        // 每个小转弯里曲率按 sin² 起落，进出弯都顺
        kap[i] = (turns[k] * D2R / sub) * 2 * Math.sin(Math.PI * v) ** 2;
        slope[i] = g.slope; clear[i] = g.clear;
        const P = PROF[g.prof]; for (const key of KEYS) prm[key][i] = P[key];
      }
      C.segs.push({ key: g.key, name: g.name || '', s0, s1: s0 + g.len, prof: g.prof });
      s0 += g.len;
    }
    for (let i = Math.round(total / DS); i < n; i++) { kap[i] = 0; slope[i] = slope[i - 1]; clear[i] = clear[i - 1]; for (const k of KEYS) prm[k][i] = prm[k][i - 1]; }
    // 2) 平滑：坡度只抹掉棱角，离地高度和剖面过渡慢一些
    const sl = smooth(slope, 9), cl = smooth(clear, 22);
    for (const k of KEYS) prm[k] = smooth(prm[k], k === 'W1' || k === 'W2' || k === 'off' ? 90 : 38);
    // 3) 积分出航向、平面坐标、谷底高度
    const x = new Float32Array(n), z = new Float32Array(n), psi = new Float32Array(n), floor = new Float32Array(n), line = new Float32Array(n), s = new Float32Array(n);
    const i0 = Math.round(PRE / DS);
    psi[i0] = 0; x[i0] = 0; z[i0] = 0; floor[i0] = START_FLOOR;
    for (let i = i0 + 1; i < n; i++) {
      const k = 0.5 * (kap[i - 1] + kap[i]);
      psi[i] = psi[i - 1] - k * DS;   // 右转航向角减小
      const pm = 0.5 * (psi[i - 1] + psi[i]);
      x[i] = x[i - 1] + Math.sin(pm) * DS; z[i] = z[i - 1] + Math.cos(pm) * DS;
      floor[i] = floor[i - 1] - Math.tan(0.5 * (sl[i - 1] + sl[i]) * D2R) * DS;
    }
    for (let i = i0 - 1; i >= 0; i--) {
      const k = 0.5 * (kap[i + 1] + kap[i]);
      psi[i] = psi[i + 1] + k * DS;
      const pm = 0.5 * (psi[i + 1] + psi[i]);
      x[i] = x[i + 1] - Math.sin(pm) * DS; z[i] = z[i + 1] - Math.cos(pm) * DS;
      floor[i] = floor[i + 1] + Math.tan(0.5 * (sl[i + 1] + sl[i]) * D2R) * DS;
    }
    // 整条线挪到包围盒中心，世界原点落在航线中间
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    const fin = C.segs.find((g) => g.key === 'finish');
    for (let i = 0; i < n; i++) {
      s[i] = i * DS - PRE; line[i] = floor[i] + cl[i];
      if (s[i] > -200 && s[i] < fin.s1 + 400) { x0 = Math.min(x0, x[i]); x1 = Math.max(x1, x[i]); z0 = Math.min(z0, z[i]); z1 = Math.max(z1, z[i]); }
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    for (let i = 0; i < n; i++) { x[i] -= cx; z[i] -= cz; }
    Object.assign(C, { x, z, psi, floor, line, s, clear: cl, slope: sl, kap, prm, bbox: [x0 - cx, z0 - cz, x1 - cx, z1 - cz] });
    C.length = fin.s1;            // 起点 s=0 到终点段末
    C.segByKey = (k) => C.segs.find((g) => g.key === k);
    C.finishS = fin.s0 + (fin.s1 - fin.s0) * 0.72;
    // 终点后的镜湖：湖心在终点拱门前方，水面比那里的谷底低一点
    const lakeS = C.finishS + 330, L = at(C, lakeS);
    C.lake = { x: L.x, z: L.z, r: 360, level: L.floor - 3 };
    C.startS = 14;
    return C;
  }

  // 任意 s 处插值出全部航线量
  function at(C, s, o = {}) {
    const f = clamp((s + C.PRE) / C.DS, 0, C.n - 1.001), i = Math.floor(f), t = f - i;
    const L = (a) => a[i] + (a[i + 1] - a[i]) * t;
    o.s = s; o.x = L(C.x); o.z = L(C.z); o.psi = L(C.psi); o.floor = L(C.floor); o.line = L(C.line); o.clear = L(C.clear);
    o.fx = Math.sin(o.psi); o.fz = Math.cos(o.psi);      // 前
    o.rx = -o.fz; o.rz = o.fx;                             // 右
    return o;
  }

  // 离 (x,z) 最近的航线位置：先粗扫再细化，hint 给上一次的 s 可以只在附近找
  function nearest(C, x, z, hint) {
    let best = 1e18, bi = 0;
    const lo = hint == null ? 0 : Math.max(0, Math.round((hint + C.PRE) / C.DS) - 80);
    const hi = hint == null ? C.n - 1 : Math.min(C.n - 1, Math.round((hint + C.PRE) / C.DS) + 80);
    const step = hint == null ? 4 : 1;
    for (let i = lo; i <= hi; i += step) { const d = (C.x[i] - x) ** 2 + (C.z[i] - z) ** 2; if (d < best) { best = d; bi = i; } }
    if (step > 1) for (let i = Math.max(0, bi - 4); i <= Math.min(C.n - 1, bi + 4); i++) { const d = (C.x[i] - x) ** 2 + (C.z[i] - z) ** 2; if (d < best) { best = d; bi = i; } }
    // 在相邻两段上做投影
    let bs = C.s[bi], bd = Math.sqrt(best), side = 0;
    for (const j of [bi - 1, bi]) {
      if (j < 0 || j >= C.n - 1) continue;
      const ax = C.x[j], az = C.z[j], ex = C.x[j + 1] - ax, ez = C.z[j + 1] - az, l2 = ex * ex + ez * ez;
      const t = clamp(((x - ax) * ex + (z - az) * ez) / l2, 0, 1), px = ax + ex * t, pz = az + ez * t, d = Math.hypot(x - px, z - pz);
      if (d <= bd) { bd = d; bs = C.s[j] + t * C.DS; side = -((x - ax) * ez - (z - az) * ex) >= 0 ? 1 : -1; }
    }
    return { s: bs, d: bd * (side || 1) };
  }

  // 航段名（HUD 进入新区域时提示）
  function segAt(C, s) { for (const g of C.segs) if (s >= g.s0 && s < g.s1) return g; return C.segs[C.segs.length - 1]; }

  return { build, at, nearest, segAt, DS };
})();
