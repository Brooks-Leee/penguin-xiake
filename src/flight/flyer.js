'use strict';
/* 火箭飞鼠：翼装飞行。
   质点 + 升阻极曲线：俯仰杆给“想要的航迹角”，压坡度转弯，速度全靠能量——
   俯冲换速度、拉起掉速度，转弯越急诱导阻力越大，慢到托不住就自然掉头下沉。 */
const Flyer = (() => {
  const G = 9.81, D2R = Math.PI / 180;
  const LD = 3.6, VBG = 42;                       // 最佳滑翔比与对应空速（火箭翼装比真翼装飘一点）
  const CL_OPT = G * 0.95 / (VBG * VBG);         // 折算升力系数（ρS/2m 已折进去，单位 1/m）
  const CD0 = CL_OPT / (2 * LD), K = 1 / (2 * LD * CL_OPT);
  const CL_MAX = CL_OPT * 2.7;                   // 失速前的最大升力
  const N_MAX = 4.5, N_MIN = -0.7;               // 过载上下限
  const BANK_MAX = 74 * D2R;
  const GLIDE = -Math.atan(1 / LD);              // 松杆时自然滑翔的航迹角
  const DIVE = 54 * D2R, CLIMB = 42 * D2R;       // 推满 / 拉满在滑翔角上加减多少
  const THRUST = 13;                             // 火箭推力 m/s²
  const VBRAKE = 74, KBRAKE = 0.012;             // 太快时布料抖动、姿态撑不住，额外阻力把极速压在 300 km/h 上下
  const P = { G, LD, VBG, CL_OPT, CD0, K, CL_MAX, N_MAX, BANK_MAX, GLIDE, THRUST };

  function create() {
    return {
      p: [0, 0, 0], V: 0, gam: 0, psi: 0, phi: 0, n: 1, cl: CL_OPT,
      thrust: 0,                 // 0..1，游戏层决定喷不喷
      wind: [0, 0, 0],
      vel: [0, 0, 0],            // 对地速度
      fwd: [0, 0, 1], up: [0, 1, 0], right: [-1, 0, 0],
      pitchVis: 0,               // 机体俯仰（航迹角 + 迎角），给模型和镜头用
      gFelt: 1,
    };
  }

  // 把人摆到某个位置、航向、航迹角、速度上
  function place(f, p, psi, gam, V) {
    f.p = p.slice(); f.psi = psi; f.gam = gam; f.V = V; f.phi = 0; f.n = Math.cos(gam);
    f.wind = [0, 0, 0]; derive(f);
  }

  // inp: { pitch: -1..1（正 = 拉起）, roll: -1..1（正 = 右转） }
  function step(f, dt, inp) {
    const n = Math.max(1, Math.ceil(dt * 120)), h = dt / n;
    for (let i = 0; i < n; i++) integrate(f, h, inp);
    derive(f);
  }

  function integrate(f, h, inp) {
    // 坡度：有杆量就压过去，松手自己回平（最快约 180°/秒）
    const phiT = clamp(inp.roll, -1, 1) * BANK_MAX;
    f.phi += clamp((phiT - f.phi) * 6.5, -3.2, 3.2) * h;
    // 俯仰杆 → 目标航迹角；控制律算出需要的过载，再受失速与结构限制
    const u = clamp(inp.pitch, -1, 1);
    const gT = GLIDE + (u >= 0 ? u * CLIMB : u * DIVE);
    const V = Math.max(f.V, 2);
    const nAvail = CL_MAX * V * V / G;
    const want = (Math.cos(f.gam) + 1.9 * (gT - f.gam) * V / G) / Math.max(Math.cos(f.phi), 0.26);
    // 压着坡度还往下推，升力也不会变负（不然转弯方向会反过来，手感很怪）
    const sb = Math.abs(Math.sin(f.phi));
    const nLow = Math.max(lerp(N_MIN, 0.3, Math.min(1, sb * 1.6)), -0.5 * nAvail);
    f.n = clamp(want, Math.min(nLow, nAvail), Math.min(N_MAX, nAvail));
    f.cl = f.n * G / (V * V);
    const cd = CD0 + K * f.cl * f.cl;
    const over = Math.max(0, V - VBRAKE);
    const dV = THRUST * f.thrust - cd * V * V - KBRAKE * over * over - G * Math.sin(f.gam);
    f.V = Math.max(3, f.V + dV * h);
    f.gam = clamp(f.gam + (f.n * G * Math.cos(f.phi) - G * Math.cos(f.gam)) / V * h, -1.42, 1.25);
    f.psi -= f.n * G * Math.sin(f.phi) / (V * Math.max(Math.cos(f.gam), 0.15)) * h;
    const cg = Math.cos(f.gam);
    f.vel[0] = f.V * cg * Math.sin(f.psi) + f.wind[0];
    f.vel[1] = f.V * Math.sin(f.gam) + f.wind[1];
    f.vel[2] = f.V * cg * Math.cos(f.psi) + f.wind[2];
    f.p[0] += f.vel[0] * h; f.p[1] += f.vel[1] * h; f.p[2] += f.vel[2] * h;
    f.gFelt += (f.n - f.gFelt) * Math.min(1, h * 6);
  }

  // 机体坐标轴：前 = 速度方向，按坡度绕前轴转，按迎角把机头抬一点
  function derive(f) {
    const alpha = clamp(f.cl / CL_MAX, -0.3, 1) * 20 * D2R;
    f.pitchVis = f.gam + alpha;
    const cp = Math.cos(f.pitchVis), sp = Math.sin(f.pitchVis), cy = Math.cos(f.psi), sy = Math.sin(f.psi);
    const fw = [cp * sy, sp, cp * cy];
    const r0 = [-cy, 0, sy];                                  // 未压坡度时的右
    const u0 = [r0[1] * fw[2] - r0[2] * fw[1], r0[2] * fw[0] - r0[0] * fw[2], r0[0] * fw[1] - r0[1] * fw[0]];  // 上 = 右 × 前
    const c = Math.cos(f.phi), s = Math.sin(f.phi);
    // 右转压坡度：右翼往下
    f.right = [r0[0] * c - u0[0] * s, r0[1] * c - u0[1] * s, r0[2] * c - u0[2] * s];
    f.up = [u0[0] * c + r0[0] * s, u0[1] * c + r0[1] * s, u0[2] * c + r0[2] * s];
    f.fwd = fw;
  }

  // 给定航迹角时的平衡空速（HUD 和自动驾驶用来估算）
  function eqSpeed(gam) {
    const t = Math.tan(-gam); if (t <= 0) return 0;
    const disc = t * t - 4 * K * CD0;
    const cl = disc > 0 ? (t - Math.sqrt(disc)) / (2 * K) : t / (2 * K);
    return Math.sqrt(G * Math.cos(gam) / Math.max(cl, 1e-5));
  }

  // ---------- 自动驾驶：沿航线走（曲率前馈 + 横向偏差修正），光圈有侧偏/上下偏就提前挪过去 ----------
  // 返回 { pitch, roll, boost }；ctx 里有 C, nextRing(), groundAt(x,z), dt
  function autopilot(f, ctx, st) {
    const C = ctx.C, V = Math.max(f.V, 10);
    const nr = Course.nearest(C, f.p[0], f.p[2], st.s); st.s = nr.s;
    // 目标横偏、上下偏：前方 160 米内有光圈就慢慢对过去
    let dT = 0, upT = st.yOff || 0;
    const ring = ctx.nextRing && ctx.nextRing();
    if (ring) {
      const ahead = ring.s - st.s, w = 1 - smoothstep(40, 170, ahead);
      dT = ring.lat * w; upT = lerp(upT, ring.up, w);
    }
    // 航向：前方一点的航线方向 + 横向偏差拉回
    const L = Math.max(45, V * 1.25);
    const a = Course.at(C, st.s + V * 0.35);
    let psiDes = a.psi + Math.atan((nr.d - dT) / L);
    // 最后两秒直接对准光圈中心
    let close = ring ? 1 - smoothstep(V * 0.9, V * 2.0, ring.s - st.s) : 0;
    if (close > 0 && Math.abs(wrapAngle(Math.atan2(ring.p[0] - f.p[0], ring.p[2] - f.p[2]) - f.psi)) > 0.7) close = 0;
    if (close > 0) psiDes = psiDes + wrapAngle(Math.atan2(ring.p[0] - f.p[0], ring.p[2] - f.p[2]) - psiDes) * close;
    const err = wrapAngle(psiDes - f.psi);
    const i = clamp(Math.round((st.s + V * 0.6 + C.PRE) / C.DS), 0, C.n - 1);
    const kap = C.kap[i];
    const tanPhi = (kap * V * V - 1.3 * err * V) / G;
    const roll = clamp(Math.atan(tanPhi) / BANK_MAX, -1, 1);
    // 高度：对准前方航线高度，离地太近就抬
    const b = Course.at(C, st.s + L);
    let ty = b.line + upT;
    const a0 = Course.at(C, st.s);
    const lineSlope = Math.atan2(b.line - a0.line, L);
    let gd = clamp(lineSlope + clamp((a0.line + upT - f.p[1]) / 60, -0.45, 0.35) - (f.vel[1] - Math.tan(lineSlope) * Math.hypot(f.vel[0], f.vel[2])) * 0.004, -1.1, 0.5);
    if (close > 0) {
      const rd = Math.max(Math.hypot(ring.p[0] - f.p[0], ring.p[2] - f.p[2]), 8);
      gd = lerp(gd, Math.atan2(ring.p[1] - f.p[1], rd), close); ty = lerp(ty, ring.p[1], close);
    }
    // 沿速度方向往前看 0.4~2.4 秒，预计离地不够就提前拉
    // （沿打算飞的路线看：航线前方、保持当前横偏；峡谷里转弯时不会被正前方的岩壁吓得乱拉）
    const hv = Math.hypot(f.vel[0], f.vel[2]);
    for (let k = 1; k <= 6; k++) {
      const t = k * 0.4, q = Course.at(C, st.s + hv * t), dd = lerp(nr.d, dT, Math.min(1, t / 2));
      const need = ctx.groundAt(q.x + q.rx * dd, q.z + q.rz * dd) + 6 + 1.2 * k;
      if (f.p[1] + f.vel[1] * t < need) gd = Math.max(gd, Math.atan2(need - f.p[1], hv * t + 1));
    }
    const clr = f.p[1] - ctx.groundAt(f.p[0], f.p[2]);
    if (clr < 14) gd = Math.max(gd, 0.15 * (14 - clr) / 14);
    let pitch = gd >= GLIDE ? (gd - GLIDE) / CLIMB : (gd - GLIDE) / DIVE;
    pitch = clamp(pitch * 1.3, -1, 1);
    const boost = (f.V < 46 && ty > f.p[1] - 30) || (f.V < 56 && ty > f.p[1] + 8);
    return { pitch, roll, boost };
  }

  // ---------- 翼装人模型（局部坐标：x 右、y 背、z 头） ----------
  // 顶点：位置 3、法线 3、颜色 3、材质 1（<0.5 粗糙度×2 的布料/漆；≥0.5 金属）、颤动权重 1、自发光 1
  function mesh() {
    const V = [];
    const push = (p, n, c, m, fl, em) => V.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], m, fl || 0, em || 0);
    const tri = (a, b, c, col, m, fa, fb, fc, em) => {
      const e1 = sub(b, a), e2 = sub(c, a), n = norm3(cross(e1, e2));
      push(a, n, col, m, fa, em); push(b, n, col, m, fb, em); push(c, n, col, m, fc, em);
    };
    // 椭球（平滑法线）
    const ellipsoid = (ctr, r, col, m, segU = 14, segV = 9, colFn) => {
      const P = (i, j) => { const u = i / segU * TAU, v = j / segV * Math.PI; const d = [Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)]; return [[ctr[0] + d[0] * r[0], ctr[1] + d[2] * r[1], ctr[2] + d[1] * r[2]], norm3([d[0] / r[0], d[2] / r[1], d[1] / r[2]])]; };
      for (let j = 0; j < segV; j++) for (let i = 0; i < segU; i++) {
        const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1);
        const cc = colFn ? colFn(a[0], a[1]) : col;
        push(a[0], a[1], cc, m); push(c[0], c[1], cc, m); push(b[0], b[1], cc, m);
        push(a[0], a[1], cc, m); push(d[0], d[1], cc, m); push(c[0], c[1], cc, m);
      }
    };
    // 两端不同粗细的管子
    const tube = (p0, p1, r0, r1, col, m, seg = 10, fl = 0) => {
      const ax = norm3(sub(p1, p0)); let t = Math.abs(ax[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
      const bx = norm3(cross(ax, t)), by = cross(bx, ax);
      for (let i = 0; i < seg; i++) {
        const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
        const d0 = add(scale(bx, Math.cos(a0)), scale(by, Math.sin(a0))), d1 = add(scale(bx, Math.cos(a1)), scale(by, Math.sin(a1)));
        const q00 = add(p0, scale(d0, r0)), q01 = add(p0, scale(d1, r0)), q10 = add(p1, scale(d0, r1)), q11 = add(p1, scale(d1, r1));
        push(q00, d0, col, m, fl); push(q10, d0, col, m, fl); push(q11, d1, col, m, fl);
        push(q00, d0, col, m, fl); push(q11, d1, col, m, fl); push(q01, d1, col, m, fl);
        // 端盖
        push(p1, ax, col, m, fl); push(q11, ax, col, m, fl); push(q10, ax, col, m, fl);
        const nax = scale(ax, -1);
        push(p0, nax, col, m, fl); push(q00, nax, col, m, fl); push(q01, nax, col, m, fl);
      }
    };
    // 翼膜：四边形网格双线性插值，中间往下鼓（兜风），上下两面
    const membrane = (A, B, Cc, D, colTop, colBot, m, nu = 6, nv = 6, edgeCol) => {
      const pt = (u, v) => {
        const p = add(add(scale(A, (1 - u) * (1 - v)), scale(B, u * (1 - v))), add(scale(Cc, u * v), scale(D, (1 - u) * v)));
        const bulge = Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
        p[1] -= 0.05 * bulge;
        return [p, bulge];
      };
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = pt(i / nu, j / nv), b = pt((i + 1) / nu, j / nv), c = pt((i + 1) / nu, (j + 1) / nv), d = pt(i / nu, (j + 1) / nv);
        const ct = edgeCol && (j === 0) ? edgeCol : colTop;
        tri(a[0], c[0], b[0], ct, m, a[1], c[1], b[1]); tri(a[0], d[0], c[0], ct, m, a[1], d[1], c[1]);
        const lo = (q) => [q[0], q[1] - 0.012, q[2]];
        tri(lo(a[0]), lo(b[0]), lo(c[0]), colBot, m, a[1], b[1], c[1]); tri(lo(a[0]), lo(c[0]), lo(d[0]), colBot, m, a[1], c[1], d[1]);
      }
    };
    const ORANGE = srgb('#ff5a14'), DARK = srgb('#1b1d22'), GREY = srgb('#3b4048'), WHITE = srgb('#eef0f2'), STRIPE = srgb('#ffd34a');
    const VISOR = srgb('#141a22'), METAL = srgb('#9aa3ad'), SKIN = srgb('#2a2b30');
    const FAB = 0.36, PAINT = 0.12, MET = 0.5 + 0.22;   // 布料粗糙 0.72，漆面 0.24，金属粗糙 0.44
    // 头盔 + 护目镜
    ellipsoid([0, 0.03, 0.8], [0.125, 0.13, 0.15], WHITE, PAINT, 16, 10, (p) => (p[2] > 0.84 && p[1] < 0.06 ? VISOR : p[1] > 0.1 && Math.abs(p[0]) < 0.03 ? ORANGE : WHITE));
    // 躯干
    ellipsoid([0, 0, 0.36], [0.19, 0.115, 0.36], ORANGE, FAB, 14, 9, (p) => (Math.abs(p[0]) > 0.13 ? DARK : p[1] < -0.04 ? GREY : ORANGE));
    // 手臂、腿
    for (const sx of [-1, 1]) {
      tube([sx * 0.17, 0.02, 0.58], [sx * 0.52, 0.03, 0.42], 0.065, 0.055, DARK, FAB);
      tube([sx * 0.52, 0.03, 0.42], [sx * 0.86, 0.02, 0.2], 0.055, 0.045, DARK, FAB, 10, 0.3);
      ellipsoid([sx * 0.9, 0.02, 0.18], [0.05, 0.03, 0.07], SKIN, FAB, 8, 6);
      tube([sx * 0.11, 0, 0.0], [sx * 0.22, 0.0, -0.46], 0.085, 0.07, ORANGE, FAB);
      tube([sx * 0.22, 0.0, -0.46], [sx * 0.3, 0.0, -0.88], 0.065, 0.05, ORANGE, FAB, 10, 0.25);
      ellipsoid([sx * 0.31, -0.02, -0.95], [0.05, 0.06, 0.1], DARK, FAB, 8, 6);
      // 臂翼：肩—手—膝—髋
      const A = [sx * 0.2, 0.0, 0.6], B = [sx * 0.88, 0.0, 0.2], Cc = [sx * 0.3, -0.01, -0.5], D = [sx * 0.17, -0.01, 0.0];
      if (sx > 0) membrane(A, B, Cc, D, ORANGE, GREY, FAB, 6, 6, STRIPE); else membrane(B, A, D, Cc, ORANGE, GREY, FAB, 6, 6);
      // 反光条
      tube([sx * 0.24, 0.012, 0.52], [sx * 0.82, 0.012, 0.2], 0.012, 0.012, STRIPE, PAINT, 6);
    }
    // 腿翼：两膝、两脚之间
    membrane([-0.22, -0.01, -0.3], [0.22, -0.01, -0.3], [0.3, -0.01, -0.92], [-0.3, -0.01, -0.92], DARK, GREY, FAB, 6, 5);
    // 背上的火箭包
    ellipsoid([0, 0.13, 0.34], [0.12, 0.07, 0.24], GREY, MET, 12, 8);
    for (const sx of [-1, 1]) {
      tube([sx * 0.085, 0.15, 0.5], [sx * 0.085, 0.15, 0.1], 0.05, 0.05, METAL, MET, 10);
      tube([sx * 0.085, 0.15, 0.1], [sx * 0.085, 0.15, 0.02], 0.05, 0.065, DARK, MET, 10);
      // 喷口内圈：喷火时发光
      const ring = [];
      for (let i = 0; i < 10; i++) {
        const a0 = i / 10 * TAU, a1 = (i + 1) / 10 * TAU;
        const c = [sx * 0.085, 0.15, 0.019];
        tri(c, [c[0] + Math.cos(a1) * 0.058, c[1] + Math.sin(a1) * 0.058, c[2]], [c[0] + Math.cos(a0) * 0.058, c[1] + Math.sin(a0) * 0.058, c[2]], srgb('#ff8a3a'), PAINT, 0, 0, 0, 1);
      }
    }
    const data = new Float32Array(V);
    return { data, count: data.length / 12, stride: 12 };
  }
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const scale = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

  // 喷口、手、脚在局部坐标里的位置（拉尾迹、喷火用）
  const SOCKETS = {
    nozzleL: [-0.085, 0.15, 0.0], nozzleR: [0.085, 0.15, 0.0],
    handL: [-0.9, 0.0, 0.16], handR: [0.9, 0.0, 0.16],
    footL: [-0.31, -0.02, -1.0], footR: [0.31, -0.02, -1.0],
  };
  // 局部点 → 世界坐标
  function toWorld(f, l, o = [0, 0, 0]) {
    for (let i = 0; i < 3; i++) o[i] = f.p[i] + f.right[i] * l[0] + f.up[i] * l[1] + f.fwd[i] * l[2];
    return o;
  }

  return { P, create, place, step, derive, eqSpeed, autopilot, mesh, SOCKETS, toWorld };
})();
