'use strict';
/* 企鹅侠客：生成地形、池塘、小路与草/芦苇分布，并搭好树、石、竹、花、睡莲、锦鲤等布景 */

const WL = 0;                                      // 水面高度
// 地图：池塘（默认）或芦苇荡，记在网址 # 后面和本地存储里，换图时整页重载
const MAP = (() => { let m = ''; try { m = location.hash.slice(1) || localStorage.getItem('pxmap') || ''; } catch (e) { /* 无存储 */ } return m === 'marsh' ? 'marsh' : 'pond'; })();
const WORLD = { size: 96, n: 385, half: 48, step: 0.25 };
const POND = { x: 9, z: 4, r: 10 };
const COVE = { x: 1, z: 12, r: 4.8 };
const ISLAND = { x: 12.5, z: 5.5 };
const PATH_CTRL = [[-46, -22], [-32, -15], [-19, -10], [-9, -8.5], [0, -10.5], [8, -12.5], [17, -10], [24, -3], [29, 7], [37, 15], [46, 19]];

// ---------- 基础几何 ----------
function geoSphere(lat, lon) {
  const pos = [], idx = [];
  for (let i = 0; i <= lat; i++) {
    const th = (i / lat) * Math.PI;
    for (let j = 0; j <= lon; j++) { const ph = (j / lon) * TAU; pos.push(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)); }
  }
  for (let i = 0; i < lat; i++) for (let j = 0; j < lon; j++) { const a = i * (lon + 1) + j, b = a + lon + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  return { pos: new Float32Array(pos), nor: new Float32Array(pos), idx: new Uint16Array(idx) };
}
function geoCone(seg, rings) {           // 底面半径 1 在 y=0，尖在 y=1，底部敞口
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= rings; i++) {
    const y = i / rings, r = 1 - y;
    for (let j = 0; j <= seg; j++) { const ph = (j / seg) * TAU, c = Math.cos(ph), s = Math.sin(ph); pos.push(r * c, y, r * s); const n = norm3([c, 1, s]); nor.push(...n); }
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx: new Uint16Array(idx) };
}
function geoCylinder(seg) {              // y 0..1，半径 1，带盖
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= 2; i++) for (let j = 0; j <= seg; j++) { const ph = (j / seg) * TAU, c = Math.cos(ph), s = Math.sin(ph); pos.push(c, i / 2, s); nor.push(c, 0, s); }
  for (let i = 0; i < 2; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  for (const y of [0, 1]) {
    const c0 = pos.length / 3; pos.push(0, y, 0); nor.push(0, y ? 1 : -1, 0);
    for (let j = 0; j <= seg; j++) { const ph = (j / seg) * TAU; pos.push(Math.cos(ph), y, Math.sin(ph)); nor.push(0, y ? 1 : -1, 0); }
    for (let j = 0; j < seg; j++) idx.push(c0, c0 + 1 + j, c0 + 2 + j);
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx: new Uint16Array(idx) };
}
function geoTorus(R, r, seg, sides) {
  const pos = [], nor = [], idx = [];
  for (let i = 0; i <= seg; i++) {
    const u = (i / seg) * TAU, cu = Math.cos(u), su = Math.sin(u);
    for (let j = 0; j <= sides; j++) { const v = (j / sides) * TAU, cv = Math.cos(v), sv = Math.sin(v); pos.push((R + r * cv) * cu, r * sv, (R + r * cv) * su); nor.push(cv * cu, sv, cv * su); }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx: new Uint16Array(idx) };
}
function flatGeo(verts, tris) {          // 拆成无索引三角并给面法线
  const pos = [], nor = [];
  for (const [a, b, c] of tris) {
    const A = verts[a], B = verts[b], C = verts[c];
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const n = norm3([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]);
    for (const P of [A, B, C]) { pos.push(...P); nor.push(...n); }
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor) };
}
function geoBlade() {                    // 剑身：菱形截面，沿 +y 长 1，尖在 y=1
  const L = (y, k) => [[-0.5 * k, y, 0], [0, y, 0.5 * k], [0.5 * k, y, 0], [0, y, -0.5 * k]];
  const v = [...L(0, 1), ...L(0.82, 1), [0, 1, 0]], t = [];
  for (let k = 0; k < 4; k++) { const k1 = (k + 1) % 4; t.push([k, k1, 4 + k1], [k, 4 + k1, 4 + k], [4 + k, 4 + k1, 8]); }
  t.push([0, 2, 1], [0, 3, 2]);
  return flatGeo(v, t);
}
function geoIco(sub) {
  const t = (1 + Math.sqrt(5)) / 2;
  let v = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(norm3);
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let s = 0; s < sub; s++) {
    const cache = new Map(), nf = [];
    const mid = (a, b) => { const k = a < b ? a + '_' + b : b + '_' + a; if (cache.has(k)) return cache.get(k); const A = v[a], B = v[b]; v.push(norm3([(A[0] + B[0]) / 2, (A[1] + B[1]) / 2, (A[2] + B[2]) / 2])); cache.set(k, v.length - 1); return v.length - 1; };
    for (const [a, b, c] of f) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); nf.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    f = nf;
  }
  return { v, f };
}
function smoothNormals(pos, idx) {
  const nor = new Float32Array(pos.length);
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) { nor[k] += nx; nor[k + 1] += ny; nor[k + 2] += nz; }
  }
  for (let i = 0; i < nor.length; i += 3) { const l = Math.hypot(nor[i], nor[i + 1], nor[i + 2]) || 1; nor[i] /= l; nor[i + 1] /= l; nor[i + 2] /= l; }
  // 统一朝外
  for (let i = 0; i < nor.length; i += 3) if (nor[i] * pos[i] + nor[i + 1] * pos[i + 1] + nor[i + 2] * pos[i + 2] < 0) { nor[i] *= -1; nor[i + 1] *= -1; nor[i + 2] *= -1; }
  return nor;
}
let ICO2 = null;
function blobGeo(seed, amp) {            // 凹凸的团状球体（树冠）
  if (!ICO2) ICO2 = geoIco(2);
  const { v, f } = ICO2;
  const pos = new Float32Array(v.length * 3);
  v.forEach((p, i) => {
    const n = fbm(p[0] * 1.7 + p[1] * 0.9 + seed, p[2] * 1.7 - p[1] * 0.6 + seed * 0.37, 3, 5);
    const r = 1 + (n - 0.5) * 2 * amp;
    pos[i * 3] = p[0] * r; pos[i * 3 + 1] = p[1] * r; pos[i * 3 + 2] = p[2] * r;
  });
  const idx = new Uint16Array(f.flat());
  return { pos, nor: smoothNormals(pos, idx), idx };
}
function rockGeo(seed) {                 // 有棱角的石头（面法线）
  const { v, f } = geoIco(1);
  const vv = v.map((p) => { const n = fbm(p[0] * 1.3 + seed, p[2] * 1.3 + p[1] * 0.8 + seed, 3, 9); const r = 0.8 + n * 0.45; return [p[0] * r, p[1] * r, p[2] * r]; });
  return flatGeo(vv, f);
}

// 合并几何：把 geo 用矩阵 m 变换后追加进 out，colFn 给出每顶点 rgba
function pushGeo(out, geo, m, colFn) {
  const base = out.pos.length / 3, nm = M4.normalMat(m), P = geo.pos, Nn = geo.nor;
  for (let i = 0; i < P.length; i += 3) {
    const w = M4.xform(m, P[i], P[i + 1], P[i + 2]);
    const nx = Nn[i], ny = Nn[i + 1], nz = Nn[i + 2];
    const n = norm3([nm[0] * nx + nm[1] * ny + nm[2] * nz, nm[3] * nx + nm[4] * ny + nm[5] * nz, nm[6] * nx + nm[7] * ny + nm[8] * nz]);
    out.pos.push(w[0], w[1], w[2]); out.nor.push(n[0], n[1], n[2]);
    out.col.push(...colFn([P[i], P[i + 1], P[i + 2]], w, n));
  }
  if (geo.idx) for (const k of geo.idx) out.idx.push(base + k);
  else for (let i = 0; i < P.length / 3; i++) out.idx.push(base + i);
}

// ---------- 地形 ----------
// 池塘轮廓：半径随角度起伏，预先按角度打表
const POND_R = [[POND, 7.3], [COVE, 3.1]].map(([P, seed]) => {
  const t = new Float32Array(513);
  for (let i = 0; i <= 512; i++) { const a = (i / 512) * TAU - Math.PI; t[i] = P.r * (0.45 + 1.1 * fbm(Math.cos(a) * 1.4 + seed, Math.sin(a) * 1.4 + seed * 0.7, 3, seed | 0)); }
  return t;
});
function pondRing(x, z, P, t) {
  const dx = x - P.x, dz = z - P.z, f = ((Math.atan2(dz, dx) + Math.PI) / TAU) * 512, i = Math.min(f | 0, 511), u = f - i;
  return Math.hypot(dx, dz) / (t[i] + (t[i + 1] - t[i]) * u);
}
function pondS(x, z) { return Math.min(pondRing(x, z, POND, POND_R[0]), pondRing(x, z, COVE, POND_R[1])); }
function catmull(pts, k) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, pts.length - 1)];
    for (let j = 0; j < k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

// 小路中线沿法线叠两层正弦和噪声，路才会弯来弯去而不是一条顺滑大弧；fade(i) 控制哪一段不弯
function wigglePath(path, amp, salt, fade) {
  for (let i = 0, len = 0; i < path.length; i++) {
    const a = path[Math.max(i - 1, 0)], b = path[Math.min(i + 1, path.length - 1)];
    if (i) len += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    const tx = b[0] - a[0], tz = b[1] - a[1], tl = Math.hypot(tx, tz) || 1;
    const off = (1.05 * Math.sin(len * 0.2 + 0.7) + 0.5 * Math.sin(len * 0.47 + 2.1) + (fbm(len * 0.09, 3.7, 2, salt) - 0.5) * 1.6) * smoothstep(0, 6, len) * amp * fade(path[i]);
    path[i] = [path[i][0] - (tz / tl) * off, path[i][1] + (tx / tl) * off];
  }
  return path;
}
// 逐段光栅化到小路的距离
function rasterPath(path, PD) {
  const N = WORLD.n, S = WORLD.step, HF = WORLD.half;
  for (let s = 0; s < path.length - 1; s++) {
    const [ax, az] = path[s], [bx, bz] = path[s + 1];
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - 3 + HF) / S)), i1 = Math.min(N - 1, Math.ceil((Math.max(ax, bx) + 3 + HF) / S));
    const j0 = Math.max(0, Math.floor((Math.min(az, bz) - 3 + HF) / S)), j1 = Math.min(N - 1, Math.ceil((Math.max(az, bz) + 3 + HF) / S));
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = -HF + i * S, z = -HF + j * S;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      const k = j * N + i; if (d < PD[k]) PD[k] = d;
    }
  }
}
// 高度、草、路、芦苇四张场打包成贴图，再给出按坐标取值的函数和地形网格
function finishWorld(H, G, B, A, PD, path) {
  const N = WORLD.n, S = WORLD.step, HF = WORLD.half;
  const tex = new Float32Array(N * N * 4);
  for (let k = 0; k < N * N; k++) { tex[k * 4] = H[k]; tex[k * 4 + 1] = G[k]; tex[k * 4 + 2] = B[k]; tex[k * 4 + 3] = A[k]; }
  const sample = (arr, x, z) => {
    const fx = clamp((x + HF) / S, 0, N - 1.001), fz = clamp((z + HF) / S, 0, N - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * N + i;
    return lerp(lerp(arr[k], arr[k + 1], u), lerp(arr[k + N], arr[k + N + 1], u), v);
  };
  const W = {
    H, G, B, A, tex, path,
    heightAt: (x, z) => sample(H, x, z),
    grassAt: (x, z) => sample(G, x, z),
    pathAt: (x, z) => sample(B, x, z),
    reedAt: (x, z) => sample(A, x, z),
    pathDist: (x, z) => sample(PD, x, z),
  };
  const pos = new Float32Array(N * N * 3), nor = new Float32Array(N * N * 3);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i;
    pos[k * 3] = -HF + i * S; pos[k * 3 + 1] = H[k]; pos[k * 3 + 2] = -HF + j * S;
    const hx = H[j * N + Math.min(i + 1, N - 1)] - H[j * N + Math.max(i - 1, 0)], hz = H[Math.min(j + 1, N - 1) * N + i] - H[Math.max(j - 1, 0) * N + i];
    const n = norm3([-hx, 2 * S, -hz]); nor[k * 3] = n[0]; nor[k * 3 + 1] = n[1]; nor[k * 3 + 2] = n[2];
  }
  const idx = new Uint32Array((N - 1) * (N - 1) * 6);
  let q = 0;
  for (let j = 0; j < N - 1; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i, b = a + 1, c = a + N, d = c + 1; idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d; }
  W.terrain = { pos, nor, idx };
  return W;
}

function buildWorld() {
  if (MAP === 'marsh') return buildMarsh();
  const N = WORLD.n, S = WORLD.step, HF = WORLD.half;
  const H = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), A = new Float32Array(N * N), PD = new Float32Array(N * N).fill(99);
  const path = wigglePath(catmull(PATH_CTRL, 24), 1, 31, () => 1);
  rasterPath(path, PD);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HF + i * S, z = -HF + j * S, k = j * N + i;
    // 路宽忽宽忽窄，边缘再叠细碎噪声，草才像是从两边乱长进来
    const pw = 0.82 + 0.5 * fbm(x * 0.12, z * 0.12, 2, 21);
    const pdw = PD[k] + (fbm(x * 0.42 + 5.3, z * 0.42 + 1.1, 2, 23) - 0.5) * 1.1 + (fbm(x * 1.4, z * 1.4, 2, 25) - 0.5) * 0.45;
    const pm = smoothstep(pw, pw * 0.6, pdw);
    let h = 0.62 + (fbm(x * 0.028 + 11.3, z * 0.028 + 5.1, 4, 1) - 0.5) * 1.7 + (fbm(x * 0.17 + 2.2, z * 0.17 + 9.4, 3, 2) - 0.5) * 0.2;
    const e = Math.max(Math.abs(x), Math.abs(z));
    h += Math.pow(smoothstep(33, 47.5, e), 1.5) * (4 + 3 * fbm(x * 0.07, z * 0.07, 2, 3));
    h -= pm * 0.07;
    const s = pondS(x, z);
    const kk = smoothstep(1.5, 0.93, s);
    h = lerp(h, -0.1 - 1.25 * smoothstep(0.95, 0.3, s), kk);
    const di = Math.hypot(x - ISLAND.x, z - ISLAND.z);
    h += 1.85 * Math.exp(-(di * di) / 7.5);
    H[k] = h; B[k] = pm;
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = -HF + i * S, z = -HF + j * S, h = H[k];
    const hx = H[j * N + Math.min(i + 1, N - 1)] - H[j * N + Math.max(i - 1, 0)], hz = H[Math.min(j + 1, N - 1) * N + i] - H[Math.max(j - 1, 0) * N + i];
    const slope = Math.hypot(hx, hz) / (2 * S);
    // 路面上零星冒出的草簇，以及中间没人踩的一溜矮草
    const tuft = smoothstep(0.56, 0.7, fbm(x * 0.55 + 7.1, z * 0.55 + 2.3, 2, 27)) * 0.75 + smoothstep(0.32, 0.08, PD[k]) * smoothstep(0.45, 0.62, fbm(x * 0.3 + 1.9, z * 0.3 + 6.2, 2, 29)) * 0.5;
    let g = smoothstep(0.2, 0.42, h) * (1 - B[k] * (0.97 - tuft)) * smoothstep(1.2, 0.7, slope);
    g *= 0.5 + 0.5 * smoothstep(0.32, 0.5, fbm(x * 0.085 + 3.1, z * 0.085 + 8.7, 3, 5));
    G[k] = g;
    const band = smoothstep(-0.32, -0.08, h) * smoothstep(0.32, 0.08, h);
    A[k] = band * smoothstep(0.47, 0.6, fbm(x * 0.21 + 4.4, z * 0.21 + 1.7, 2, 8)) * (1 - B[k]);
  }
  const W = finishWorld(H, G, B, A, PD, path);
  W.name = '小池塘'; W.pondC = POND; W.camYaw = -2.2;
  buildProps(W);
  return W;
}

// ---------- 布景 ----------
const CANOPY = {
  green: [[0.075, 0.2, 0.03], [0.11, 0.25, 0.035], [0.06, 0.16, 0.035], [0.14, 0.27, 0.04]],
  blossom: [[0.92, 0.42, 0.52], [0.98, 0.6, 0.66], [0.86, 0.34, 0.46]],
  lime: [[0.26, 0.38, 0.06], [0.3, 0.42, 0.08], [0.2, 0.32, 0.05]],
};

function buildProps(W) {
  const R = rng(20261207);
  const out = { pos: [], nor: [], col: [], idx: [] };
  const colliders = [], blossoms = [], spots = [], trunks = [];
  const CYL = geoCylinder(9);
  const SPAWN = { x: -3.5, z: -4.5 };
  const free = (x, z, r) => spots.every((s) => Math.hypot(s[0] - x, s[1] - z) > s[2] + r);

  function addTree(x, z, kind) {
    const g = W.heightAt(x, z);
    const th = 1.15 + R() * 1.0, tr = 0.13 + R() * 0.06;
    const m = M4.create(); M4.translate(m, x, g - 0.15, z); M4.rotY(m, R() * TAU); M4.rotX(m, (R() - 0.5) * 0.16);
    M4.scale(m, tr, th + 0.2, tr);
    pushGeo(out, CYL, m, (lp) => { const t = lp[1]; return [0.06 + 0.04 * t, 0.035 + 0.022 * t, 0.02 + 0.01 * t, t * 0.22]; });
    const top = M4.xform(m, 0, 1, 0);
    const pal = CANOPY[kind], cr = 0.95 + R() * 0.4, cy = top[1] + cr * 0.4;
    const nb = 4 + ((R() * 3) | 0);
    for (let b = 0; b < nb; b++) {
      const a = R() * TAU, d = b === 0 ? 0 : cr * (0.45 + R() * 0.38);
      const bx = top[0] + Math.cos(a) * d, bz = top[2] + Math.sin(a) * d;
      const by = cy + (b === 0 ? cr * 0.22 : (R() - 0.4) * cr * 0.6);
      const br = b === 0 ? cr : cr * (0.52 + R() * 0.3);
      const tint = pal[(R() * pal.length) | 0], geo = blobGeo(R() * 50, 0.2);
      const mb = M4.create(); M4.translate(mb, bx, by, bz); M4.rotY(mb, R() * TAU); M4.scale(mb, br, br * 0.84, br);
      pushGeo(out, geo, mb, (lp, wp) => {
        const up = clamp((wp[1] - (cy - cr * 0.9)) / (cr * 2.1), 0, 1);
        const ao = 0.38 + 0.62 * Math.pow(up, 0.85);
        const sp = 0.9 + 0.2 * vnoise(wp[0] * 3.1, wp[2] * 3.1 + wp[1] * 2.3, 13);
        return [tint[0] * ao * sp, tint[1] * ao * sp, tint[2] * ao * sp, 0.55 + 0.45 * up];
      });
    }
    colliders.push({ x, z, r: tr + 0.24 });
    spots.push([x, z, cr * 0.9]);
    trunks.push([x, z]);
    if (kind === 'blossom') blossoms.push({ x, z, y: cy, r: cr * 1.3 });
  }

  function addRock(x, z, s, flat) {
    const g = W.heightAt(x, z), geo = rockGeo(R() * 80);
    const m = M4.create(); M4.translate(m, x, g - s * 0.2, z); M4.rotY(m, R() * TAU); M4.rotX(m, (R() - 0.5) * 0.3);
    M4.scale(m, s * (1 + R() * 0.45), s * (flat ? 0.38 : 0.55 + R() * 0.35), s);
    const base = 0.12 + R() * 0.07, warm = R() * 0.02;
    pushGeo(out, geo, m, (lp, wp, n) => {
      const moss = smoothstep(0.4, 0.85, n[1]) * smoothstep(0.38, 0.62, vnoise(wp[0] * 2.3, wp[2] * 2.3, 4)) * (wp[1] > 0.05 ? 1 : 0.3);
      const v = 0.85 + 0.3 * vnoise(wp[0] * 6, wp[2] * 6 + wp[1] * 4, 5);
      return [lerp(base + warm, 0.07, moss) * v, lerp(base, 0.13, moss) * v, lerp(base * 0.9, 0.03, moss) * v, 0];
    });
    if (s > 0.32) colliders.push({ x, z, r: s * 0.95 });
    spots.push([x, z, s]);
  }

  function addBamboo(cx, cz) {
    const n = 7 + ((R() * 4) | 0);
    const leaf = geoSphere(5, 8);
    for (let k = 0; k < n; k++) {
      const a = R() * TAU, d = R() * 0.9, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const g = W.heightAt(x, z), hgt = 3.2 + R() * 1.8, rad = 0.05 + R() * 0.025;
      const la = Math.atan2(z - cz, x - cx), lean = 0.08 + R() * 0.1;
      const m = M4.create(); M4.translate(m, x, g - 0.1, z); M4.rotY(m, -la); M4.rotZ(m, -lean);
      const segs = Math.round(hgt / 0.55);
      for (let s = 0; s < segs; s++) {
        const ms = M4.clone(m); M4.translate(ms, 0, s * 0.55, 0); M4.scale(ms, rad, 0.53, rad);
        const t0 = s / segs;
        pushGeo(out, CYL, ms, (lp) => { const t = t0 + lp[1] / segs; const c = 0.85 + 0.15 * lp[1]; return [0.17 * c, 0.3 * c, 0.06 * c, Math.min(t * 0.5, 0.44)]; });
        const mn = M4.clone(m); M4.translate(mn, 0, s * 0.55 + 0.53, 0); M4.scale(mn, rad * 1.25, 0.03, rad * 1.25);
        pushGeo(out, CYL, mn, () => [0.2, 0.28, 0.08, Math.min(t0 * 0.5, 0.44)]);
      }
      // 竹叶：顶部几簇细长叶片
      for (let c = 0; c < 4; c++) {
        const hy = hgt * (0.62 + c * 0.11);
        for (let l = 0; l < 6; l++) {
          const ml = M4.clone(m); M4.translate(ml, 0, hy, 0); M4.rotY(ml, c * 1.7 + l * 1.05 + R() * 0.5); M4.rotX(ml, 0.5 + R() * 0.5);
          M4.translate(ml, 0, 0, 0.22); M4.scale(ml, 0.045, 0.012, 0.24);
          const tone = 0.8 + R() * 0.35;
          pushGeo(out, leaf, ml, () => [0.08 * tone, 0.22 * tone, 0.04 * tone, 1]);
        }
      }
    }
    colliders.push({ x: cx, z: cz, r: 1.0 });
    spots.push([cx, cz, 1.6]);
  }

  // 竹林三丛，岛上一棵花树
  addBamboo(-27, 20); addBamboo(24, -26); addBamboo(-35, -29); addBamboo(32, 30);
  addTree(ISLAND.x + 0.2, ISLAND.z - 0.1, 'blossom');
  // 岸边几块石头
  for (let i = 0; i < 70 && spots.length < 30; i++) {
    const a = R() * TAU, rr = POND.r * (0.95 + R() * 0.5), x = POND.x + Math.cos(a) * rr, z = POND.z + Math.sin(a) * rr;
    const s = pondS(x, z);
    if (s < 0.95 || s > 1.35 || W.pathDist(x, z) < 2 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 3) continue;
    const sz = 0.25 + R() * 0.7;
    if (!free(x, z, sz)) continue;
    addRock(x, z, sz, R() < 0.4);
    if (R() < 0.5) addRock(x + (R() - 0.5) * 1.4, z + (R() - 0.5) * 1.4, 0.12 + R() * 0.2, true);
  }
  // 树：越靠外越密，避开池塘、小路与出生点
  let trees = 0;
  for (let i = 0; i < 4000 && trees < 64; i++) {
    const x = (R() - 0.5) * 88, z = (R() - 0.5) * 88;
    const e = Math.max(Math.abs(x), Math.abs(z));
    if (R() > 0.22 + 0.78 * smoothstep(14, 38, e)) continue;
    if (pondS(x, z) < 1.4 || W.pathDist(x, z) < 2.4 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 7 || W.heightAt(x, z) > 3.2) continue;
    if (!free(x, z, 2.2)) continue;
    const r = R();
    addTree(x, z, r < 0.18 ? 'blossom' : r < 0.34 ? 'lime' : 'green');
    trees++;
  }
  // 散落的石头
  for (let i = 0; i < 400 && spots.length < 120; i++) {
    const x = (R() - 0.5) * 84, z = (R() - 0.5) * 84;
    if (pondS(x, z) < 1.3 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 4) continue;
    const sz = W.pathDist(x, z) < 2 ? 0.1 + R() * 0.15 : 0.2 + R() * 0.6;
    if (!free(x, z, sz + 0.3)) continue;
    addRock(x, z, sz, R() < 0.5);
  }
  // 灌木：成团的小树丛，随风轻摆，有的开着小白花
  const FLOWERLET = geoSphere(2, 5);
  const BUSH = [[0.07, 0.17, 0.035], [0.1, 0.21, 0.04], [0.055, 0.15, 0.05], [0.13, 0.2, 0.05]];
  function addBush(x, z, r) {
    const g = W.heightAt(x, z), tint = BUSH[(R() * BUSH.length) | 0], bloom = R() < 0.35;
    const nb = 3 + ((R() * 3) | 0);
    for (let b = 0; b < nb; b++) {
      const a = R() * TAU, d = b === 0 ? 0 : r * (0.4 + R() * 0.4);
      const br = b === 0 ? r : r * (0.55 + R() * 0.3);
      const bx = x + Math.cos(a) * d, bz = z + Math.sin(a) * d, by = g + br * 0.42;
      const mb = M4.create(); M4.translate(mb, bx, by, bz); M4.rotY(mb, R() * TAU); M4.scale(mb, br, br * 0.8, br);
      pushGeo(out, blobGeo(R() * 50, 0.26), mb, (lp, wp) => {
        const up = clamp((wp[1] - g) / (r * 1.3), 0, 1), ao = 0.32 + 0.68 * Math.pow(up, 0.8);
        const sp = 0.86 + 0.28 * vnoise(wp[0] * 4.1, wp[2] * 4.1 + wp[1] * 3, 17);
        return [tint[0] * ao * sp, tint[1] * ao * sp, tint[2] * ao * sp, 0.1 + 0.28 * up];
      });
      // 开花的灌木：顶面点缀小白花，不再把整块面片染白
      if (bloom) for (let j = 0, nf = (br * 30) | 0; j < nf; j++) {
        const fa = R() * TAU, fy = 0.3 + R() * 0.65, fr = Math.sqrt(1 - fy * fy);
        const fx = bx + Math.cos(fa) * fr * br * 0.97, fz = bz + Math.sin(fa) * fr * br * 0.97, fyy = by + fy * br * 0.8 * 0.97;
        const up = clamp((fyy - g) / (r * 1.3), 0, 1), sz = 0.03 + R() * 0.025, pk = R() < 0.3;
        const mf = M4.create(); M4.translate(mf, fx, fyy, fz); M4.scale(mf, sz, sz * 0.6, sz);
        pushGeo(out, FLOWERLET, mf, () => (pk ? [0.8, 0.62, 0.66, 0.1 + 0.28 * up] : [0.8, 0.78, 0.72, 0.1 + 0.28 * up]));
      }
    }
    colliders.push({ x, z, r: r * 0.7 });
    spots.push([x, z, r]);
  }
  let bushes = 0;
  for (let i = 0; i < 4000 && bushes < 48; i++) {
    const x = (R() - 0.5) * 84, z = (R() - 0.5) * 84;
    if (pondS(x, z) < 1.35 || W.pathDist(x, z) < 1.5 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 4.5 || W.heightAt(x, z) > 3) continue;
    if (fbm(x * 0.07 + 5, z * 0.07 + 17, 2, 71) < 0.52) continue;
    const r = 0.42 + R() * 0.42;
    if (!free(x, z, r + 0.5)) continue;
    addBush(x, z, r); bushes++;
  }
  // 蘑菇：树根旁和石头边一小簇，伞盖高出草尖
  const capGeo = geoSphere(5, 10);
  function addMushrooms(cx, cz) {
    const red = R() < 0.45, n = 2 + ((R() * 4) | 0);
    for (let k = 0; k < n; k++) {
      const a = R() * TAU, d = k === 0 ? 0 : 0.12 + R() * 0.3, x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      const g = W.heightAt(x, z), s = (0.65 + R() * 0.55) * (k === 0 ? 1.25 : 1);
      const h = 0.3 * s, cr = 0.13 * s;
      const ms = M4.create(); M4.translate(ms, x, g - 0.03, z); M4.rotX(ms, (R() - 0.5) * 0.35); M4.rotZ(ms, (R() - 0.5) * 0.35);
      const st = M4.clone(ms); M4.scale(st, cr * 0.28, h, cr * 0.28);
      pushGeo(out, CYL, st, (lp) => [0.5 + lp[1] * 0.1, 0.46 + lp[1] * 0.09, 0.36 + lp[1] * 0.06, 0]);
      const cp = M4.clone(ms); M4.translate(cp, 0, h, 0); M4.scale(cp, cr, cr * (red ? 0.62 : 0.5), cr);
      const capC = red ? [0.42, 0.045, 0.025] : [0.34, 0.2, 0.1];
      pushGeo(out, capGeo, cp, (lp) => (lp[1] < -0.15 ? [0.42, 0.38, 0.3, 0] : [capC[0] * (0.8 + 0.3 * lp[1]), capC[1] * (0.8 + 0.3 * lp[1]), capC[2] * (0.8 + 0.3 * lp[1]), 0]));
      if (red) for (let j = 0; j < 5; j++) {
        const da = R() * TAU, dr = 0.25 + R() * 0.5, dy = Math.sqrt(1 - dr * dr);
        const md = M4.clone(cp); M4.translate(md, Math.cos(da) * dr, dy * 1.01, Math.sin(da) * dr); M4.scale(md, 0.12, 0.05, 0.12);
        pushGeo(out, capGeo, md, () => [0.78, 0.74, 0.68, 0]);
      }
    }
  }
  for (let i = 0; i < 34; i++) {
    let x, z;
    if (i < 24 && trunks.length) { const t = trunks[(R() * trunks.length) | 0], a = R() * TAU, d = 0.55 + R() * 0.9; x = t[0] + Math.cos(a) * d; z = t[1] + Math.sin(a) * d; }
    else { x = (R() - 0.5) * 80; z = (R() - 0.5) * 80; }
    if (pondS(x, z) < 1.3 || W.pathDist(x, z) < 1.2 || W.heightAt(x, z) < 0.3 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 2) continue;
    addMushrooms(x, z);
  }
  // 小路边和岸边的碎石子
  for (let i = 0; i < 3000 && spots.length < 330; i++) {
    const x = (R() - 0.5) * 84, z = (R() - 0.5) * 84, pd = W.pathDist(x, z), s = pondS(x, z);
    if (!((pd > 0.6 && pd < 2.4) || (s > 0.95 && s < 1.2))) continue;
    if (s < 0.95 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 1.5) continue;
    const sz = 0.05 + R() * 0.11;
    if (!free(x, z, sz + 0.05)) continue;
    addRock(x, z, sz, R() < 0.6);
  }
  W.props = { pos: new Float32Array(out.pos), nor: new Float32Array(out.nor), col: new Float32Array(out.col), idx: new Uint32Array(out.idx) };
  W.colliders = colliders;
  W.blossoms = blossoms;

  // 野花：成簇，颜色按大块噪声分区
  const flowers = [];
  for (let i = 0; i < 60000 && flowers.length < 1800; i++) {
    const x = (R() - 0.5) * 84, z = (R() - 0.5) * 84;
    if (W.grassAt(x, z) < 0.55 || W.pathAt(x, z) > 0.05 || W.heightAt(x, z) < 0.35) continue;
    const dn = fbm(x * 0.1 + 40, z * 0.1 + 13, 2, 31);
    if (dn < 0.53 && R() > 0.04) continue;
    if (!spots.every((s) => Math.hypot(s[0] - x, s[1] - z) > s[2] * 0.8)) continue;
    const hue = R() < 0.1 ? (R() * 5) | 0 : Math.floor(fbm(x * 0.075 + 7, z * 0.075 + 2, 2, 41) * 9.99) % 5;
    flowers.push({ x, z, hue, s: 0.8 + R() * 0.5, cutT: -99 });
  }
  W.flowers = flowers;

  // 蒲公英：绒球一碰就散
  const dand = [];
  for (let i = 0; i < 40000 && dand.length < 240; i++) {
    const x = (R() - 0.5) * 84, z = (R() - 0.5) * 84;
    if (W.grassAt(x, z) < 0.5 || W.pathAt(x, z) > 0.05 || W.heightAt(x, z) < 0.35) continue;
    if (fbm(x * 0.11 + 31, z * 0.11 + 2, 2, 91) < 0.55) continue;
    if (!spots.every((s) => Math.hypot(s[0] - x, s[1] - z) > s[2] * 0.8)) continue;
    dand.push({ x, z, s: 1.15 + R() * 0.5, blown: 0, t: -99 });
  }
  W.dandelions = dand;

  // 狗尾巴草：草里一丛丛冒出来的毛穗
  const fox = [];
  for (let i = 0; i < 60000 && fox.length < 1600 * 4; i++) {
    const x = (R() - 0.5) * 84, z = (R() - 0.5) * 84;
    if (W.grassAt(x, z) < 0.55 || W.pathAt(x, z) > 0.05 || W.heightAt(x, z) < 0.32) continue;
    const cl = fbm(x * 0.13 + 21, z * 0.13 + 5, 2, 81);
    if (cl < 0.56 && R() > 0.06) continue;
    if (Math.hypot(x - SPAWN.x, z - SPAWN.z) < 1.2) continue;
    fox.push(x, z, (1.0 + R() * 0.4) * (0.85 + 0.3 * smoothstep(0.56, 0.7, cl)), R());
  }
  W.foxtails = new Float32Array(fox);

  // 睡莲：池中成片
  const lilies = [];
  for (let i = 0; i < 3000 && lilies.length < 30; i++) {
    const x = POND.x + (R() - 0.5) * 26, z = POND.z + (R() - 0.5) * 26;
    const d = WL - W.heightAt(x, z);
    if (d < 0.45 || fbm(x * 0.16 + 3, z * 0.16 + 9, 2, 51) < 0.5) continue;
    const s = 0.3 + R() * 0.2;
    if (lilies.some((l) => Math.hypot(l.x - x, l.z - z) < (l.s + s) * 1.1)) continue;
    lilies.push({ x, z, vx: 0, vz: 0, rot: R() * TAU, vr: 0, s, flower: R() < 0.28 ? 1 : 0, tint: R(), ph: R() * TAU });
  }
  W.lilies = lilies;

  // 高芦苇：沿岸成丛，靠水越密越高
  const reeds = [];
  for (let i = 0; i < 90000 && reeds.length < 2000 * 4; i++) {
    const x = POND.x + (R() - 0.5) * 36, z = POND.z + (R() - 0.5) * 36;
    const h = W.heightAt(x, z);
    if (h < -0.4 || h > 0.45 || W.pathAt(x, z) > 0.05 || Math.hypot(x - SPAWN.x, z - SPAWN.z) < 1.6) continue;
    const cl = fbm(x * 0.15 + 9, z * 0.15 + 4, 3, 61);
    if (cl < 0.54 + Math.abs(h - 0.02) * 0.4) continue;
    if (!spots.every((sp) => Math.hypot(sp[0] - x, sp[1] - z) > sp[2] * 0.7)) continue;
    reeds.push(x, z, (1.35 + R() * 1.0) * (0.8 + 0.45 * smoothstep(0.5, 0.68, cl)), R());
  }
  W.reeds = new Float32Array(reeds);

  // 锦鲤
  const koi = [];
  for (let i = 0; i < 500 && koi.length < 7; i++) {
    const x = POND.x + (R() - 0.5) * 18, z = POND.z + (R() - 0.5) * 18;
    if (WL - W.heightAt(x, z) < 0.7) continue;
    koi.push({ x, z, y: -0.35, h: R() * TAU, sp: 0.8, ph: R() * TAU, seed: R(), s: 0.85 + R() * 0.45, turn: 0, rise: 3 + R() * 8, flee: 0 });
  }
  W.koi = koi;

  // 蝴蝶：守着花丛
  const flies = [];
  const pal = [[1.0, 0.82, 0.3], [0.98, 0.98, 0.95], [0.5, 0.72, 1.0], [1.0, 0.55, 0.3]];
  for (let i = 0; i < 9 && flowers.length; i++) {
    const f = flowers[(R() * flowers.length) | 0];
    flies.push({ x: f.x, z: f.z, y: W.heightAt(f.x, f.z) + 0.6, hx: f.x, hz: f.z, vx: 0, vz: 0, ph: R() * 10, col: pal[i % pal.length], flee: 0, wt: R() * 10 });
  }
  W.flies = flies;
  W.spawn = { x: SPAWN.x, z: SPAWN.z };
}
