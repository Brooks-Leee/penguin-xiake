'use strict';
/* 火箭飞鼠：程序生成的网格——环管、环膜、道具晶体、方孔金钱、针叶树 / 阔叶树（两级细节）、湖面圆盘 */
const Meshes = (() => {
  // (u,v) 网格：环管和环膜都在着色器里按参数算位置
  function uvGrid(nu, nv) {
    const uv = [], idx = [];
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) uv.push(i / nu, j / nv);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      idx.push(a, b, d, a, d, c);
    }
    return { uv: new Float32Array(uv), idx: new Uint16Array(idx) };
  }
  // 环膜：u 绕圈，v 是半径（0 圆心 → 1 边）
  function discUV(nu, nr) {
    const uv = [0, 0], idx = [];
    for (let j = 1; j <= nr; j++) for (let i = 0; i <= nu; i++) uv.push(i / nu, j / nr);
    for (let i = 0; i < nu; i++) idx.push(0, 1 + i, 2 + i);
    for (let j = 1; j < nr; j++) for (let i = 0; i < nu; i++) {
      const a = 1 + (j - 1) * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
      idx.push(a, c, d, a, d, b);
    }
    return { uv: new Float32Array(uv), idx: new Uint16Array(idx) };
  }

  // 三角形汤 → pos/nor 数组
  function soup() {
    const pos = [], nor = [], ext = [];
    return {
      pos, nor, ext,
      tri(a, b, c, na, nb, nc, ea = 0, eb = ea, ec = ea) {
        let n0 = na, n1 = nb, n2 = nc;
        if (!na) { const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; n0 = n1 = n2 = norm3([e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]); }
        pos.push(...a, ...b, ...c); nor.push(...n0, ...n1, ...n2); ext.push(ea, eb, ec);
      },
      quad(a, b, c, d, na, nb, nc, nd, e) { this.tri(a, b, c, na, nb, nc, e); this.tri(a, c, d, na, nc, nd, e); },
      done() { return { pos: new Float32Array(pos), nor: new Float32Array(nor), ext: new Float32Array(ext), count: pos.length / 3 }; },
    };
  }

  // 道具晶体：拉长的八面体
  function gem() {
    const m = soup(), t = [0, 1.25, 0], b = [0, -1.25, 0], r = [];
    for (let i = 0; i < 4; i++) { const a = i / 4 * TAU; r.push([Math.cos(a) * 0.8, 0, Math.sin(a) * 0.8]); }
    for (let i = 0; i < 4; i++) { const p = r[i], q = r[(i + 1) % 4]; m.tri(t, q, p); m.tri(b, p, q); }
    return m.done();
  }

  // 方孔金钱：外圈加厚的边、凹一点的钱面、方孔外一圈凸起的“肉”、方孔内壁；正面朝局部 ±z（画的时候不剔背面）
  function coin() {
    const m = soup(), N = 32, R0 = 0.78, R1 = 0.65, SQ = 0.17, T0 = 0.085, T1 = 0.055;
    const sq = (a) => SQ / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    for (let i = 0; i < N; i++) {
      const a0 = i / N * TAU, a1 = (i + 1) / N * TAU;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const r0 = sq(a0), r1 = sq(a1);
      const P = (c, s, r, z) => [c * r, s * r, z];
      for (const sz of [1, -1]) {
        const fn = [0, 0, sz], z0 = T0 * sz, z1 = T1 * sz;
        m.quad(P(c0, s0, R0, z0), P(c1, s1, R0, z0), P(c1, s1, R1, z0), P(c0, s0, R1, z0), fn, fn, fn, fn);            // 外沿
        const in0 = [-c0, -s0, 0], in1 = [-c1, -s1, 0];
        m.quad(P(c0, s0, R1, z0), P(c1, s1, R1, z0), P(c1, s1, R1, z1), P(c0, s0, R1, z1), in0, in1, in1, in0);        // 往下的台阶
        m.quad(P(c0, s0, R1, z1), P(c1, s1, R1, z1), P(c1, s1, r1 * 1.35, z1), P(c0, s0, r0 * 1.35, z1), fn, fn, fn, fn); // 钱面
        const out0 = [c0, s0, 0], out1 = [c1, s1, 0];
        m.quad(P(c0, s0, r0 * 1.35, z1), P(c1, s1, r1 * 1.35, z1), P(c1, s1, r1 * 1.35, z0), P(c0, s0, r0 * 1.35, z0), out0, out1, out1, out0); // 往上的台阶
        m.quad(P(c0, s0, r0 * 1.35, z0), P(c1, s1, r1 * 1.35, z0), P(c1, s1, r1, z0), P(c0, s0, r0, z0), fn, fn, fn, fn); // 方孔外的凸边
      }
      const n0 = [c0, s0, 0], n1 = [c1, s1, 0];
      m.quad(P(c0, s0, R0, T0), P(c0, s0, R0, -T0), P(c1, s1, R0, -T0), P(c1, s1, R0, T0), n0, n0, n1, n1);           // 外圆柱面
    }
    const C4 = [[SQ, SQ], [-SQ, SQ], [-SQ, -SQ], [SQ, -SQ]];
    for (let k = 0; k < 4; k++) {
      const a = C4[k], b = C4[(k + 1) % 4], n = norm3([-(a[0] + b[0]), -(a[1] + b[1]), 0]);
      m.quad([a[0], a[1], T0], [b[0], b[1], T0], [b[0], b[1], -T0], [a[0], a[1], -T0], n, n, n, n);
    }
    return m.done();
  }

  // 针叶树：一层层往下垂的“裙摆”锥，边缘参差；ext = 0 树干，0.5~1 枝叶
  function conifer(lod) {
    const m = soup(), seg = lod ? 6 : 10;
    if (!lod) {
      for (let i = 0; i < 6; i++) {
        const a0 = i / 6 * TAU, a1 = (i + 1) / 6 * TAU, r = 0.022;
        const n0 = [Math.cos(a0), 0, Math.sin(a0)], n1 = [Math.cos(a1), 0, Math.sin(a1)];
        m.quad([n0[0] * r, 0, n0[2] * r], [n1[0] * r, 0, n1[2] * r], [n1[0] * r * 0.6, 0.45, n1[2] * r * 0.6], [n0[0] * r * 0.6, 0.45, n0[2] * r * 0.6], n0, n1, n1, n0, 0);
      }
    }
    const L = lod ? 1 : 6;
    for (let l = 0; l < L; l++) {
      const f = L === 1 ? 0 : l / (L - 1);
      const yb = lod ? 0.12 : 0.13 + f * 0.66, yt = lod ? 1.0 : yb + 0.3 - f * 0.08;
      const rb = lod ? 0.21 : 0.25 * (1 - f * 0.78), droop = lod ? 0 : 0.035;
      const top = [0, yt, 0];
      for (let i = 0; i < seg; i++) {
        const a0 = (i + l * 0.5) / seg * TAU, a1 = (i + 1 + l * 0.5) / seg * TAU;
        const j0 = lod ? 1 : (i % 2 ? 0.82 : 1.08), j1 = lod ? 1 : ((i + 1) % 2 ? 0.82 : 1.08);
        const p0 = [Math.cos(a0) * rb * j0, yb - droop * j0, Math.sin(a0) * rb * j0], p1 = [Math.cos(a1) * rb * j1, yb - droop * j1, Math.sin(a1) * rb * j1];
        // 法线：锥面法线和从树心往外的方向混一下，看起来更“蓬”
        const cn = (p) => { const h = Math.hypot(p[0], p[2]) || 1; return norm3([p[0] / h * 0.9, 0.55, p[2] / h * 0.9]); };
        m.tri(top, p1, p0, [0, 1, 0], cn(p1), cn(p0), 0.55, 1, 1);
        if (!lod) { const u = [0, yb + 0.05, 0]; m.tri(u, p0, p1, [0, -1, 0], [0, -0.6, 0], [0, -0.6, 0], 0.5, 0.75, 0.75); }
      }
    }
    return m.done();
  }

  // 阔叶树：树干 + 几团鼓包的树冠
  function broadleaf(lod) {
    const m = soup();
    if (!lod) for (let i = 0; i < 6; i++) {
      const a0 = i / 6 * TAU, a1 = (i + 1) / 6 * TAU, r = 0.03;
      const n0 = [Math.cos(a0), 0, Math.sin(a0)], n1 = [Math.cos(a1), 0, Math.sin(a1)];
      m.quad([n0[0] * r, 0, n0[2] * r], [n1[0] * r, 0, n1[2] * r], [n1[0] * r * 0.6, 0.55, n1[2] * r * 0.6], [n0[0] * r * 0.6, 0.55, n0[2] * r * 0.6], n0, n1, n1, n0, 0);
    }
    const blobs = lod ? [[0, 0.62, 0, 0.3, 0.36]] : [[0, 0.66, 0, 0.27, 0.3], [0.13, 0.52, 0.06, 0.2, 0.2], [-0.12, 0.5, -0.07, 0.19, 0.19], [0.02, 0.46, -0.14, 0.17, 0.17]];
    const sub = lod ? 4 : 5;
    for (const [cx, cy, cz, rx, ry] of blobs) {
      for (let j = 0; j < sub; j++) for (let i = 0; i < sub * 2; i++) {
        const P = (ii, jj) => {
          const u = ii / (sub * 2) * TAU, v = jj / sub * Math.PI;
          const d = [Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)];
          const bump = lod ? 1 : 1 + 0.12 * Math.sin(u * 5 + cx * 20) * Math.sin(v * 4 + cz * 20);
          return [[cx + d[0] * rx * bump, cy + d[1] * ry * bump, cz + d[2] * rx * bump], d];
        };
        const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
        const e = (q) => 0.55 + 0.45 * Math.max(0, q[1][1] * 0.5 + 0.5);
        m.tri(a[0], b[0], c[0], a[1], b[1], c[1], e(a), e(b), e(c));
        m.tri(a[0], c[0], d[0], a[1], c[1], d[1], e(a), e(c), e(d));
      }
    }
    return m.done();
  }

  // 平面网格（云海、湖面）
  function disc(n) {
    const xz = [0, 0], idx = [];
    for (let i = 0; i <= n; i++) { const a = i / n * TAU; xz.push(Math.cos(a), Math.sin(a)); }
    for (let i = 0; i < n; i++) idx.push(0, i + 2, i + 1);
    return { xz: new Float32Array(xz), idx: new Uint16Array(idx) };
  }

  // 冲压翼伞：翼展方向弯成一道弧，气室一格格鼓起，前缘开口；伞绳汇到两根背带上
  // 局部坐标：x 翼展，y 向上，z 向前；背带挂点在 (0, -H, 0)。顶点格式同翼装人（12 个 float）
  function canopy() {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const V = [], L = [];
    const push = (A, p, n, c, m, fl) => A.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], m, fl, 0);
    const CELLS = 9, SUB = 3, NU = CELLS * SUB, NV = 12, SPAN = 8.6, RA = 7.2, H = 5.4;
    const hex = (h) => { const v = parseInt(h.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((x) => Math.pow(x / 255, 2.2)); };
    const COL = ['#2a4f86', '#ff6a1f', '#f3f0e6', '#ff6a1f', '#ff6a1f'].map(hex);   // 从中间往两边
    const P = (u, v, top) => {
      const th = u * SPAN / 2 / RA, c = 2.9 * (1 - 0.3 * u * u);
      const cf = (u + 1) / 2 * CELLS, fr = cf - Math.floor(cf), bulge = Math.sin(Math.PI * fr);
      const t = top ? 0.36 * Math.sin(Math.PI * Math.pow(0.1 + 0.9 * v, 0.72)) * (1 + 0.16 * bulge) : -0.07 * Math.sin(Math.PI * v) * (0.6 + 0.4 * bulge);
      const r = RA + t;
      return [Math.sin(th) * r, Math.cos(th) * r - RA, c * (0.45 - v)];
    };
    const N = (u, v, top) => {
      const e = 1e-3, p = P(u, v, top), pu = sub(P(u + e, v, top), p), pv = sub(P(u, v + e, top), p);
      const n = norm3(cross(pu, pv)); return top ? n : scale(n, -1);
    };
    for (const top of [true, false]) {
      for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
        const cell = Math.floor(i / SUB), col = COL[Math.abs(cell - (CELLS - 1) / 2)].map((x) => x * (top ? 1 : 0.72));
        const g = (ii, jj) => { const u = ii / NU * 2 - 1, v = jj / NV; return [P(u, v, top), N(u, v, top)]; };
        const a = g(i, j), b = g(i + 1, j), c = g(i + 1, j + 1), d = g(i, j + 1);
        const tri = top ? [a, b, d, b, c, d] : [a, d, b, b, d, c];
        for (const q of tri) push(V, q[0], q[1], col, 0.42, 1);
      }
    }
    // 翼尖的肋片
    for (const sgn of [-1, 1]) for (let j = 0; j < NV; j++) {
      const t0 = P(sgn, j / NV, true), t1 = P(sgn, (j + 1) / NV, true), b0 = P(sgn, j / NV, false), b1 = P(sgn, (j + 1) / NV, false);
      const n = [sgn * Math.cos(SPAN / 2 / RA), -Math.sin(SPAN / 2 / RA), 0], col = COL[4];
      const q = sgn > 0 ? [t0, b0, t1, t1, b0, b1] : [t0, t1, b0, t1, b1, b0];
      for (const p of q) push(V, p, n, col, 0.42, 1);
    }
    // 伞绳：每根肋下面前中后三根，左右各汇到一根背带；后缘外侧再来两根操纵绳
    const lineCol = [0.06, 0.06, 0.065], up = [0, 1, 0];
    for (let k = 0; k <= CELLS; k++) {
      const u = k / CELLS * 2 - 1, riser = [u < 0 ? -0.24 : 0.24, -H, 0.05];
      for (const v of [0.08, 0.34, 0.68]) { push(L, P(u, v, false), up, lineCol, 0.5, 0); push(L, riser, up, lineCol, 0.5, 0); }
      if (k <= 1 || k >= CELLS - 1) { push(L, P(u, 1, false), up, lineCol, 0.5, 0); push(L, [u < 0 ? -0.3 : 0.3, -H + 0.3, -0.05], up, lineCol, 0.5, 0); }
    }
    return { data: new Float32Array(V.concat(L)), tris: V.length / 12, lines: L.length / 12, H };
  }

  return { uvGrid, discUV, gem, coin, conifer, broadleaf, disc, canopy };
})();
