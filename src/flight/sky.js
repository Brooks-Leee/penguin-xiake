'use strict';
/* 火箭飞鼠：大气。瑞利 + 米氏 + 臭氧的单次散射（外加一点多次散射的近似），
   烘出天空 LUT、太阳到达高处时的颜色、整片天空对各朝向的环境光（二阶球谐） */
const Sky = (() => {
  const bR = [5.802e-6, 13.558e-6, 33.1e-6], bO = [0.65e-6, 1.881e-6, 0.085e-6];
  const Rg = 6360e3, Rt = 6460e3;
  const SUN_E = 10;                  // 大气层顶的太阳照度（场景亮度单位）
  const W = 128, H = 72;             // LUT：横轴相对太阳的方位 0..π，纵轴仰角（贴近地平线处加密）

  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function hit(o, d, r) {            // 射线与球面交点 [近, 远]，不相交给 [-1,-1]
    const b = dot(o, d), c = dot(o, o) - r * r, h = b * b - c;
    if (h < 0) return [-1, -1];
    const s = Math.sqrt(h); return [-b - s, -b + s];
  }
  const dens = (h) => [Math.exp(-h / 8000), Math.exp(-h / 1200), Math.max(0, 1 - Math.abs(h - 25000) / 15000)];
  const hg = (c, g) => (1 - g * g) / (12.566 * Math.pow(Math.max(1 + g * g - 2 * g * c, 1e-4), 1.5));

  function makeAtmo(haze) {
    const bM = 3.996e-6 * haze, bMe = 4.44e-6 * haze;
    const ext = (od, c) => bR[c] * od[0] + bMe * od[1] + bO[c] * od[2];
    function transmit(alt, d) {
      const o = [0, Rg + alt, 0];
      if (hit(o, d, Rg - 50)[0] > 0) return [0, 0, 0];
      const t1 = hit(o, d, Rt)[1], M = 32, dl = t1 / M, od = [0, 0, 0];
      for (let j = 0; j < M; j++) {
        const t = (j + 0.5) * dl, p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], dn = dens(Math.hypot(p[0], p[1], p[2]) - Rg);
        od[0] += dn[0] * dl; od[1] += dn[1] * dl; od[2] += dn[2] * dl;
      }
      return [0, 1, 2].map((c) => Math.exp(-ext(od, c)));
    }
    function scatter(d, sun, alt, ground) {
      const o = [0, Rg + alt, 0], ta = hit(o, d, Rt), tg = hit(o, d, Rg);
      let tmax = ta[1]; const gnd = tg[0] > 0; if (gnd) tmax = tg[0];
      const mu = dot(d, sun), pR = 3 / (16 * Math.PI) * (1 + mu * mu), pM = hg(mu, 0.8) * 0.82 + hg(mu, 0.3) * 0.18;
      const od = [0, 0, 0], sR = [0, 0, 0], sM = [0, 0, 0], ms = [0, 0, 0];
      const N = 20; let tPrev = 0;
      for (let i = 0; i < N; i++) {
        const tn = tmax * ((i + 1) / N) ** 2, dt = tn - tPrev, t = tPrev + dt * 0.5; tPrev = tn;
        const p = [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t], r = Math.hypot(p[0], p[1], p[2]), dn = dens(r - Rg);
        od[0] += dn[0] * dt; od[1] += dn[1] * dt; od[2] += dn[2] * dt;
        const pu = [p[0] / r, p[1] / r, p[2] / r];
        const shadow = hit(p, sun, Rg)[0] > 0 ? 0 : 1;
        const tl = hit(p, sun, Rt)[1], M = 6, dl = tl / M, odl = [0, 0, 0];
        for (let j = 0; j < M; j++) {
          const q = [p[0] + sun[0] * (j + 0.5) * dl, p[1] + sun[1] * (j + 0.5) * dl, p[2] + sun[2] * (j + 0.5) * dl], d2 = dens(Math.hypot(q[0], q[1], q[2]) - Rg);
          odl[0] += d2[0] * dl; odl[1] += d2[1] * dl; odl[2] += d2[2] * dl;
        }
        const up = Math.max(0, dot(pu, sun) + 0.1);
        for (let c = 0; c < 3; c++) {
          const tot = [od[0] + odl[0], od[1] + odl[1], od[2] + odl[2]];
          const att = Math.exp(-ext(tot, c)) * shadow;
          sR[c] += att * dn[0] * dt; sM[c] += att * dn[1] * dt;
          // 多次散射的近似：被散射过一次的天光再各向同性地散一次
          ms[c] += Math.exp(-ext(od, c)) * (dn[0] * bR[c] + dn[1] * bM) * dt * Math.exp(-ext(odl, c) * 0.4) * up;
        }
      }
      const L = [0, 1, 2].map((c) => SUN_E * (sR[c] * bR[c] * pR + sM[c] * bM * pM + ms[c] * 0.09));
      if (gnd && ground) {
        // 看向地面：远处地面本身（反照率 ground）被晒亮的部分，透过整段大气
        const gp = [o[0] + d[0] * tmax, o[1] + d[1] * tmax, o[2] + d[2] * tmax], gr = Math.hypot(gp[0], gp[1], gp[2]);
        const gn = [gp[0] / gr, gp[1] / gr, gp[2] / gr], cs = Math.max(0, dot(gn, sun));
        for (let c = 0; c < 3; c++) L[c] += ground / Math.PI * SUN_E * cs * 0.75 * Math.exp(-ext(od, c));
      }
      return L;
    }
    return { transmit, scatter, bM };
  }

  // 根据太阳仰角、方位、霾的浓度，算出全部天空数据
  function compute(o) {
    const el = o.elev * Math.PI / 180, az = o.azim * Math.PI / 180;
    const sun = [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
    const A = makeAtmo(o.haze);
    const alt = o.alt || 1800;
    // LUT 在以太阳为基准的坐标里算：太阳放在方位 0
    const sunL = [0, Math.sin(el), Math.cos(el)];
    const lut = new Float32Array(W * H * 4);
    for (let j = 0; j < H; j++) {
      const v = (j + 0.5) / H, s = v < 0.5 ? -1 : 1, e = s * ((v - 0.5) * 2) ** 2 * Math.PI / 2;
      for (let i = 0; i < W; i++) {
        const a = (i + 0.5) / W * Math.PI;
        const d = [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
        const L = A.scatter(d, sunL, alt, 0.32);
        const k = (j * W + i) * 4; lut[k] = L[0]; lut[k + 1] = L[1]; lut[k + 2] = L[2]; lut[k + 3] = 1;
      }
    }
    const T = A.transmit(alt, sunL);
    const sunE = T.map((t) => t * SUN_E);
    // 环境光：在球面上均匀撒点，查 LUT 投影到二阶球谐，再乘上余弦卷积核
    const sample = (d) => {
      const e = Math.asin(clamp(d[1], -1, 1)), v = 0.5 + 0.5 * Math.sign(e) * Math.sqrt(Math.abs(e) / (Math.PI / 2));
      const hl = Math.hypot(d[0], d[2]) || 1e-5;
      const a = Math.acos(clamp(d[2] / hl, -1, 1));   // 相对太阳（方位 0 = +z）
      const fi = clamp(a / Math.PI * W - 0.5, 0, W - 1), fj = clamp(v * H - 0.5, 0, H - 1);
      const i0 = Math.floor(fi), j0 = Math.floor(fj), i1 = Math.min(i0 + 1, W - 1), j1 = Math.min(j0 + 1, H - 1), tx = fi - i0, ty = fj - j0;
      const g = (i, j, c) => lut[(j * W + i) * 4 + c];
      return [0, 1, 2].map((c) => lerp(lerp(g(i0, j0, c), g(i1, j0, c), tx), lerp(g(i0, j1, c), g(i1, j1, c), tx), ty));
    };
    const sh = Array.from({ length: 9 }, () => [0, 0, 0]);
    const NS = 2048;
    for (let k = 0; k < NS; k++) {
      const y = 1 - (k + 0.5) / NS * 2, r = Math.sqrt(1 - y * y), ph = k * 2.399963;
      const dl = [r * Math.cos(ph), y, r * Math.sin(ph)];        // 太阳坐标系里的方向
      const L = sample(dl);
      // 转回世界坐标：绕 y 轴转到太阳的方位
      const dw = [dl[0] * Math.cos(az) + dl[2] * Math.sin(az), dl[1], -dl[0] * Math.sin(az) + dl[2] * Math.cos(az)];
      const b = basis(dw);
      for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) sh[i][c] += L[c] * b[i] * (4 * Math.PI / NS);
    }
    const Ak = [Math.PI, 2 * Math.PI / 3, 2 * Math.PI / 3, 2 * Math.PI / 3, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4];
    for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) sh[i][c] *= Ak[i];
    // 空气透视用的消光系数（霾越浓米氏越强）
    return { lut, W, H, sun, sunE, sh, betaR: bR, betaM: A.bM, elev: o.elev, azim: o.azim };
  }

  // 二阶实球谐（以 y 为竖轴），着色器里用同一组
  function basis(n) {
    const [x, y, z] = n;
    return [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * y * y - 1), 1.092548 * x * z, 0.546274 * (x * x - z * z)];
  }
  // 着色器里 E(n) = Σ uSH[i]·基函数(n)，系数已经乘过余弦卷积核，直接摊平
  function shUniform(sh) {
    const out = new Float32Array(27);
    for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = sh[i][c];
    return out;
  }
  function irradiance(S, n) {     // CPU 上求某朝向的环境光（给树、角色估亮度用）
    const b = basis(n), e = [0, 0, 0];
    for (let i = 0; i < 9; i++) for (let c = 0; c < 3; c++) e[c] += S.sh[i][c] * b[i];
    return e.map((v) => Math.max(0, v));
  }
  return { compute, shUniform, irradiance, W, H, SUN_E };
})();
