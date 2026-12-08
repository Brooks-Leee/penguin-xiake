'use strict';
/* 第二张图「芦苇荡」：夕阳下整片泡在浅水里的芦苇地，一条踩出来的小径弯弯绕绕通向一棵大树 */
const MARSH = { tree: { x: 12, z: 10 }, spawn: { x: 0, z: 0 }, pool: { x: -7, z: 12, r: 5.5 }, camYaw: -2.29, sunAz: 1.5 };
const MARSH_PATH = [[-47, -27], [-34, -21], [-22, -16], [-13.5, -12.5], [-7.5, -9.5], [-2.5, -4.5], [2, -1.5], [5.5, 2.5], [8.5, 6.5], [12, 10]];

function buildMarsh() {
  const N = WORLD.n, S = WORLD.step, HF = WORLD.half, TR = MARSH.tree, PL = MARSH.pool;
  const H = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), A = new Float32Array(N * N), PD = new Float32Array(N * N).fill(99);
  // 小径到了大树跟前就不再拐弯，直直地走上土墩
  const path = wigglePath(catmull(MARSH_PATH, 24), 0.85, 131, (p) => smoothstep(3, 10, Math.hypot(p[0] - TR.x, p[1] - TR.z)));
  rasterPath(path, PD);
  // 出生点：小径上离大树十四步远的地方，一抬眼就能看见树
  const sp = path.find((p) => Math.hypot(p[0] - TR.x, p[1] - TR.z) < 14.5);
  MARSH.spawn = { x: sp[0], z: sp[1] };
  // 镜头正对大树；太阳在树的右后方，芦苇和树冠都是逆光
  const look = Math.atan2(TR.x - sp[0], TR.z - sp[1]);
  MARSH.camYaw = wrapAngle(look + Math.PI); MARSH.sunAz = look + 0.7;
  // 树前清出一片镜子似的浅水当擂台；心魔盘腿坐在树根前，面朝来路
  const bx = Math.sin(look + Math.PI), bz = Math.cos(look + Math.PI);
  const AR = MARSH.arena = { x: TR.x + bx * 6.8, z: TR.z + bz * 6.8, r: 6.0 };
  MARSH.seat = { x: TR.x + bx * 2.3, z: TR.z + bz * 2.3, face: look + Math.PI };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HF + i * S, z = -HF + j * S, k = j * N + i;
    const pw = 0.62 + 0.36 * fbm(x * 0.12, z * 0.12, 2, 121);
    const pdw = PD[k] + (fbm(x * 0.42 + 5.3, z * 0.42 + 1.1, 2, 123) - 0.5) * 1.0 + (fbm(x * 1.4, z * 1.4, 2, 125) - 0.5) * 0.4;
    const pm = smoothstep(pw, pw * 0.55, pdw);
    // 底下是泥，整体比水面低一指
    let h = -0.085 + (fbm(x * 0.045 + 3.1, z * 0.045 + 7.7, 3, 101) - 0.5) * 0.12 + (fbm(x * 0.25, z * 0.25, 2, 102) - 0.5) * 0.05;
    // 弯弯的水道和一片开阔水面
    const ch = Math.abs(fbm(x * 0.03 + 1.7, z * 0.03 + 9.2, 3, 103) - 0.5);
    h -= 0.16 * smoothstep(0.045, 0.012, ch);
    const dp = Math.hypot(x - PL.x, z - PL.z) + (fbm(x * 0.2, z * 0.2, 2, 104) - 0.5) * 2.2;
    h = lerp(h, -0.45, smoothstep(PL.r, PL.r * 0.4, dp));
    // 零星露出水的小泥墩
    h += 0.17 * smoothstep(0.74, 0.82, fbm(x * 0.085 + 11, z * 0.085 + 3, 2, 105));
    // 擂台：抹平成齐脚踝的一汪浅水
    const da = Math.hypot(x - AR.x, z - AR.z);
    h = lerp(h, -0.075 + (fbm(x * 0.3 + 4, z * 0.3 + 9, 2, 140) - 0.5) * 0.03, smoothstep(AR.r + 2.5, AR.r - 1, da) * 0.85);
    // 小径：被踩实了，比两边高一点，水刚没过脚面，有几处露出泥
    h = lerp(h, -0.026 + (fbm(x * 0.6, z * 0.6, 2, 106) - 0.5) * 0.06, pm);
    // 大树脚下的土墩
    const dt = Math.hypot(x - TR.x, z - TR.z) + (fbm(x * 0.3 + 2, z * 0.3 + 5, 2, 107) - 0.5) * 1.4;
    h = Math.max(h, 0.42 * smoothstep(6.4, 1.4, dt) + 0.06 * smoothstep(2.4, 0.6, dt) - 0.05);
    // 远处一圈缓坡
    const e = Math.max(Math.abs(x), Math.abs(z));
    h += Math.pow(smoothstep(34, 47.5, e), 1.6) * (2.6 + 2.4 * fbm(x * 0.07, z * 0.07, 2, 108));
    H[k] = h; B[k] = pm;
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = -HF + i * S, z = -HF + j * S, h = H[k];
    const hx = H[j * N + Math.min(i + 1, N - 1)] - H[j * N + Math.max(i - 1, 0)], hz = H[Math.min(j + 1, N - 1) * N + i] - H[Math.max(j - 1, 0) * N + i];
    const slope = Math.hypot(hx, hz) / (2 * S);
    // 路面上零星冒出来的几丛
    const tuft = smoothstep(0.56, 0.7, fbm(x * 0.55 + 7.1, z * 0.55 + 2.3, 2, 127)) * 0.7;
    const dry = smoothstep(-0.005, 0.07, h);
    const mound = smoothstep(6.8, 4.8, Math.hypot(x - TR.x, z - TR.z));
    G[k] = dry * 0.9 * (1 - B[k] * (0.97 - tuft)) * smoothstep(1.2, 0.7, slope) * (0.55 + 0.45 * smoothstep(0.3, 0.5, fbm(x * 0.085 + 3.1, z * 0.085 + 8.7, 3, 109)));
    // 芦苇：浅水里大片连着长，深水和干地不长，疏密按大块噪声起伏
    const cn = fbm(x * 0.05 + 21, z * 0.05 + 4, 3, 110), cover = smoothstep(0.3, 0.42, cn) * (0.6 + 0.4 * smoothstep(0.45, 0.62, cn));
    const wet = smoothstep(0.05, -0.02, h) * smoothstep(-0.36, -0.22, h);
    A[k] = cover * wet * (1 - B[k] * (0.97 - tuft)) * (1 - mound) * smoothstep(MARSH.arena.r - 0.5, MARSH.arena.r + 2, Math.hypot(x - MARSH.arena.x, z - MARSH.arena.z));
  }
  const W = finishWorld(H, G, B, A, PD, path);
  W.marsh = true; W.name = '芦苇荡'; W.pondC = PL; W.camYaw = MARSH.camYaw; W.sunAz = MARSH.sunAz;
  W.camPitch = 0.62; W.camDist = 21;   // 镜头放低一点，看得出苇海起伏
  W.poi = { x: TR.x, z: TR.z };          // 走近大树时镜头抬高拉远，把整棵树框进来
  W.arena = MARSH.arena; W.seat = MARSH.seat;
  buildMarshProps(W);
  return W;
}

// 一段两头粗细不同的圆管（树干、树枝、根）
function pushTube(out, a, b, r0, r1, sides, col) {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], t = norm3(d);
  const ref = Math.abs(t[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
  const u = norm3([t[1] * ref[2] - t[2] * ref[1], t[2] * ref[0] - t[0] * ref[2], t[0] * ref[1] - t[1] * ref[0]]);
  const v = [t[1] * u[2] - t[2] * u[1], t[2] * u[0] - t[0] * u[2], t[0] * u[1] - t[1] * u[0]];
  const base = out.pos.length / 3;
  for (let j = 0; j < 2; j++) {
    const c = j ? b : a, r = j ? r1 : r0;
    for (let i = 0; i <= sides; i++) {
      const an = (i / sides) * TAU, ca = Math.cos(an), sa = Math.sin(an);
      const n = [u[0] * ca + v[0] * sa, u[1] * ca + v[1] * sa, u[2] * ca + v[2] * sa], p = [c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r];
      out.pos.push(p[0], p[1], p[2]); out.nor.push(n[0], n[1], n[2]); out.col.push(...col(p, j, n));
    }
  }
  for (let i = 0; i < sides; i++) { const q = base + i, w = base + sides + 1 + i; out.idx.push(q, w, q + 1, q + 1, w, w + 1); }
}

function buildMarshProps(W) {
  const R = rng(20261208);
  const out = { pos: [], nor: [], col: [], idx: [] };
  const colliders = [], spots = [], blossoms = [];
  const TR = MARSH.tree, SP = MARSH.spawn;
  const JOINT = geoSphere(6, 8), CYL = geoCylinder(9);
  const add3 = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
  const bark = (sw) => (p, j, n) => {
    const v = 0.8 + 0.4 * vnoise(p[0] * 3.1, p[2] * 3.1 + p[1] * 2.3, 21), moss = smoothstep(0.35, 0.8, n[1]) * smoothstep(0.45, 0.7, vnoise(p[0] * 1.3, p[2] * 1.3 + p[1], 22));
    return [lerp(0.085, 0.07, moss) * v, lerp(0.064, 0.085, moss) * v, lerp(0.046, 0.03, moss) * v, sw(p)];
  };

  // ---------- 大树：粗干、板根、六根大枝撑开一顶伞一样的树冠 ----------
  {
    const g = W.heightAt(TR.x, TR.z), x0 = TR.x, z0 = TR.z;
    const swT = (p) => clamp((p[1] - g) / 9, 0, 0.12);
    const trunk = [[x0, g - 0.3, z0], [x0 + 0.1, g + 0.9, z0 - 0.05], [x0 + 0.05, g + 1.8, z0 + 0.12], [x0 - 0.12, g + 2.6, z0 + 0.1], [x0 - 0.2, g + 3.2, z0 - 0.05]];
    const tr = [0.9, 0.74, 0.62, 0.54, 0.48];
    for (let s = 0; s < trunk.length - 1; s++) {
      pushTube(out, trunk[s], trunk[s + 1], tr[s], tr[s + 1], 14, bark(swT));
      const mj = M4.create(); M4.translate(mj, ...trunk[s + 1]); M4.scale(mj, tr[s + 1], tr[s + 1], tr[s + 1]);
      pushGeo(out, JOINT, mj, (lp, wp, n) => bark(swT)(wp, 0, n));
    }
    // 板根：从树干底部斜着扎进泥里
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * TAU + R() * 0.5, ca = Math.cos(a), sa = Math.sin(a), L = 2.0 + R() * 0.9;
      const p0 = [x0 + ca * 0.3, g + 0.8, z0 + sa * 0.3], p1 = [x0 + ca * L * 0.45, g + 0.22, z0 + sa * L * 0.45], p2 = [x0 + ca * L, g - 0.18, z0 + sa * L];
      pushTube(out, p0, p1, 0.38, 0.22, 9, bark(swT)); pushTube(out, p1, p2, 0.2, 0.05, 8, bark(swT));
      const mj = M4.create(); M4.translate(mj, ...p1); M4.scale(mj, 0.2, 0.2, 0.2); pushGeo(out, JOINT, mj, (lp, wp, n) => bark(swT)(wp, 0, n));
    }
    // 树枝：每段往上翘一点，再分出小枝；枝头挂树冠团
    const ends = [];
    const grow = (p, dir, len, r0, r1, depth) => {
      let cur = p, d = dir;
      for (let s = 0; s < 3; s++) {
        d = norm3([d[0] + (R() - 0.5) * 0.3, d[1] + 0.02 + R() * 0.07, d[2] + (R() - 0.5) * 0.3]);
        const nxt = add3(cur, d, len / 3), ra = lerp(r0, r1, s / 3), rb = lerp(r0, r1, (s + 1) / 3);
        const sw = (q) => clamp(0.12 + 0.1 * depth + 0.06 * s, 0, 0.42) * clamp((q[1] - g) / 6, 0.3, 1);
        pushTube(out, cur, nxt, ra, rb, depth ? 7 : 10, bark(sw));
        const mj = M4.create(); M4.translate(mj, ...nxt); M4.scale(mj, rb, rb, rb); pushGeo(out, JOINT, mj, (lp, wp, n) => bark(sw)(wp, 0, n));
        if (depth < 2 && s >= 1 && R() < 0.75) {
          const side = R() < 0.5 ? -1 : 1, ang = side * (0.55 + R() * 0.5), c = Math.cos(ang), sn = Math.sin(ang);
          grow(nxt, norm3([d[0] * c - d[2] * sn, d[1] + 0.08, d[0] * sn + d[2] * c]), len * 0.5, rb * 0.85, rb * 0.35, depth + 1);
        }
        if (s === 1) ends.push({ p: nxt, depth: depth + 0.5 });
        cur = nxt;
      }
      ends.push({ p: cur, depth });
    };
    const top = trunk[trunk.length - 1];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * TAU + 0.4 + (R() - 0.5) * 0.5, h = 2.0 + (k % 3) * 0.4 + R() * 0.25;
      const p = [lerp(x0, top[0], (h - 1.8) / 1.4), g + h, lerp(z0, top[2], (h - 1.8) / 1.4)];
      grow(p, norm3([Math.cos(a), 0.34 + R() * 0.18, Math.sin(a)]), 4.6 + R() * 1.0, 0.36, 0.1, 0);
    }
    grow(top, [0.05, 1, -0.05], 1.6, 0.36, 0.14, 1);
    // 树冠：一团团凹凸的叶球，扁扁地铺开像一把伞，下层压暗，零星几团泛黄
    const crownLo = g + 2.6, crownHi = g + 7.0;
    const LEAF = [[0.075, 0.1, 0.045], [0.09, 0.11, 0.05], [0.1, 0.115, 0.05], [0.07, 0.095, 0.048]], GOLD = [[0.2, 0.15, 0.05], [0.17, 0.13, 0.045]];
    const blob = (c, br, flat) => {
      const tint = R() < 0.07 ? GOLD[(R() * GOLD.length) | 0] : LEAF[(R() * LEAF.length) | 0], geo = blobGeo(R() * 50, 0.24);
      const mb = M4.create(); M4.translate(mb, c[0], c[1], c[2]); M4.rotY(mb, R() * TAU); M4.scale(mb, br, br * flat, br);
      pushGeo(out, geo, mb, (lp, wp) => {
        const up = clamp((wp[1] - crownLo) / (crownHi - crownLo), 0, 1), ao = 0.32 + 0.68 * Math.pow(up, 0.8);
        const sp = 0.88 + 0.24 * vnoise(wp[0] * 2.7, wp[2] * 2.7 + wp[1] * 2.1, 23);
        return [tint[0] * ao * sp, tint[1] * ao * sp, tint[2] * ao * sp, 0.55 + 0.45 * up];
      });
    };
    for (const e of ends) blob(add3(e.p, [0, 0.45, 0]), (e.depth < 0.6 ? 1.9 : e.depth < 1.6 ? 1.55 : 1.25) * (0.85 + R() * 0.3), 0.6);
    for (let k = 0; k < 9; k++) { const a = (k / 9) * TAU + R() * 0.5, r = 1.2 + R() * 2.4; blob([top[0] + Math.cos(a) * r, g + 5.2 + R() * 0.8, top[2] + Math.sin(a) * r], 1.9 + R() * 0.6, 0.62); }
    colliders.push({ x: x0, z: z0, r: 0.95 });
    spots.push([x0, z0, 3]);
    blossoms.push({ x: x0, z: z0, y: g + 4.8, r: 5.8, leaf: true });
  }

  // ---------- 远处缓坡上一排树影 ----------
  const RIM = [[0.07, 0.09, 0.03], [0.09, 0.1, 0.035], [0.12, 0.11, 0.04]];
  for (let i = 0, n = 0; i < 3000 && n < 46; i++) {
    const x = (R() - 0.5) * 92, z = (R() - 0.5) * 92, e = Math.max(Math.abs(x), Math.abs(z));
    if (e < 37 || e > 46) continue;
    if (spots.some((s) => Math.hypot(s[0] - x, s[1] - z) < s[2] + 2)) continue;
    const g = W.heightAt(x, z), th = 1.4 + R() * 1.2, trr = 0.14 + R() * 0.06;
    const m = M4.create(); M4.translate(m, x, g - 0.15, z); M4.scale(m, trr, th, trr);
    pushGeo(out, CYL, m, (lp) => [0.06, 0.045, 0.03, lp[1] * 0.2]);
    const cr = 1.2 + R() * 0.7, tint = RIM[(R() * RIM.length) | 0];
    for (let b = 0; b < 4; b++) {
      const a = R() * TAU, d = b ? cr * 0.55 : 0, br = b ? cr * 0.65 : cr;
      const mb = M4.create(); M4.translate(mb, x + Math.cos(a) * d, g + th + cr * 0.3 + (R() - 0.3) * cr * 0.5, z + Math.sin(a) * d); M4.scale(mb, br, br * 0.85, br);
      pushGeo(out, blobGeo(R() * 50, 0.2), mb, (lp) => { const ao = 0.5 + 0.5 * clamp(lp[1] * 0.5 + 0.5, 0, 1); return [tint[0] * ao, tint[1] * ao, tint[2] * ao, 0.5 + 0.3 * clamp(lp[1], 0, 1)]; });
    }
    spots.push([x, z, cr]); n++;
  }

  // ---------- 小径边几根旧木桩，土墩边几块石头 ----------
  const addRock = (x, z, s) => {
    const g = W.heightAt(x, z), geo = rockGeo(R() * 80);
    const m = M4.create(); M4.translate(m, x, g - s * 0.2, z); M4.rotY(m, R() * TAU); M4.scale(m, s * (1 + R() * 0.4), s * (0.4 + R() * 0.3), s);
    const base = 0.13 + R() * 0.05;
    pushGeo(out, geo, m, (lp, wp, n) => { const wet = wp[1] < 0.02 ? 0.6 : 1, v = 0.85 + 0.3 * vnoise(wp[0] * 6, wp[2] * 6 + wp[1] * 4, 5); return [base * 1.08 * wet * v, base * wet * v, base * 0.85 * wet * v, 0]; });
    if (s > 0.3) colliders.push({ x, z, r: s * 0.9 });
    spots.push([x, z, s]);
  };
  for (let i = 0, n = 0; i < 400 && n < 9; i++) {
    const a = R() * TAU, r = 4.3 + R() * 1.6, x = TR.x + Math.cos(a) * r, z = TR.z + Math.sin(a) * r;
    if (W.pathDist(x, z) < 1.4 || Math.hypot(x - MARSH.arena.x, z - MARSH.arena.z) < MARSH.arena.r + 0.6 || spots.some((s) => Math.hypot(s[0] - x, s[1] - z) < s[2] + 0.6)) continue;
    addRock(x, z, 0.2 + R() * 0.45); n++;
  }
  const path = W.path;
  for (let k = 0; k < 7; k++) {
    const p = path[Math.floor((0.22 + k * 0.09) * path.length)], q = path[Math.floor((0.22 + k * 0.09) * path.length) + 2];
    const tx = q[0] - p[0], tz = q[1] - p[1], tl = Math.hypot(tx, tz) || 1, side = k % 2 ? 1 : -1;
    const x = p[0] - (tz / tl) * side * (1.25 + R() * 0.3), z = p[1] + (tx / tl) * side * (1.25 + R() * 0.3), g = W.heightAt(x, z);
    const ht = 0.7 + R() * 0.5, m = M4.create(); M4.translate(m, x, g - 0.25, z); M4.rotX(m, (R() - 0.5) * 0.25); M4.rotZ(m, (R() - 0.5) * 0.25); M4.scale(m, 0.07, ht, 0.07);
    pushGeo(out, CYL, m, (lp) => { const v = 0.8 + 0.25 * lp[1]; return [0.12 * v, 0.095 * v, 0.07 * v, 0]; });
    colliders.push({ x, z, r: 0.12 });
    spots.push([x, z, 0.3]);
  }
  W.props = { pos: new Float32Array(out.pos), nor: new Float32Array(out.nor), col: new Float32Array(out.col), idx: new Uint32Array(out.idx) };
  W.colliders = colliders;
  W.blossoms = blossoms;
  const clear = (x, z, f) => spots.every((s) => Math.hypot(s[0] - x, s[1] - z) > s[2] * f);

  // 土墩上的小野花、蒲公英，坡上的狗尾巴草
  const flowers = [];
  for (let i = 0; i < 30000 && flowers.length < 260; i++) {
    const x = (R() - 0.5) * 88, z = (R() - 0.5) * 88;
    if (W.grassAt(x, z) < 0.5 || W.pathAt(x, z) > 0.05 || W.heightAt(x, z) < 0.05 || !clear(x, z, 0.8)) continue;
    if (fbm(x * 0.12 + 40, z * 0.12 + 13, 2, 131) < 0.5 && R() > 0.05) continue;
    flowers.push({ x, z, hue: R() < 0.5 ? 0 : R() < 0.6 ? 1 : 4, s: 0.7 + R() * 0.4, cutT: -99 });
  }
  W.flowers = flowers;
  const dand = [];
  for (let i = 0; i < 20000 && dand.length < 30; i++) {
    const x = TR.x + (R() - 0.5) * 13, z = TR.z + (R() - 0.5) * 13;
    if (W.grassAt(x, z) < 0.5 || W.pathAt(x, z) > 0.05 || !clear(x, z, 0.8)) continue;
    dand.push({ x, z, s: 1.1 + R() * 0.4, blown: 0, t: -99 });
  }
  W.dandelions = dand;
  const fox = [];
  for (let i = 0; i < 60000 && fox.length < 1400 * 4; i++) {
    const x = (R() - 0.5) * 88, z = (R() - 0.5) * 88;
    if (W.grassAt(x, z) < 0.5 || W.pathAt(x, z) > 0.05 || !clear(x, z, 0.7)) continue;
    const cl = fbm(x * 0.13 + 21, z * 0.13 + 5, 2, 132);
    if (cl < 0.5 && R() > 0.08) continue;
    fox.push(x, z, (1.0 + R() * 0.45) * (0.85 + 0.3 * smoothstep(0.5, 0.68, cl)), R());
  }
  W.foxtails = new Float32Array(fox);

  // 开阔水面里几片睡莲
  const lilies = [], PL = MARSH.pool;
  for (let i = 0; i < 3000 && lilies.length < 16; i++) {
    const x = PL.x + (R() - 0.5) * 14, z = PL.z + (R() - 0.5) * 14;
    if (WL - W.heightAt(x, z) < 0.3) continue;
    const s = 0.28 + R() * 0.18;
    if (lilies.some((l) => Math.hypot(l.x - x, l.z - z) < (l.s + s) * 1.1)) continue;
    lilies.push({ x, z, vx: 0, vz: 0, rot: R() * TAU, vr: 0, s, flower: R() < 0.25 ? 1 : 0, tint: R(), ph: R() * TAU });
  }
  W.lilies = lilies;

  // 抽穗的高芦苇：成丛冒出苇海，穗头被夕阳照透
  const reeds = [];
  for (let i = 0; i < 600000 && reeds.length < 13000 * 4; i++) {
    const x = (R() - 0.5) * 90, z = (R() - 0.5) * 90, a = W.reedAt(x, z);
    if (R() > a || W.pathAt(x, z) > 0.04 || Math.hypot(x - SP.x, z - SP.z) < 1.6) continue;
    const cl = fbm(x * 0.17 + 9, z * 0.17 + 4, 2, 133);
    if (cl < 0.47 && R() > 0.25) continue;
    if (!clear(x, z, 0.75)) continue;
    reeds.push(x, z, (1.55 + R() * 0.85) * (0.85 + 0.25 * a), R());
  }
  W.reeds = new Float32Array(reeds);
  W.koi = [];
  const flies = [], pal = [[1.0, 0.82, 0.3], [0.98, 0.98, 0.95], [1.0, 0.55, 0.3]];
  for (let i = 0; i < 5 && flowers.length; i++) {
    const f = flowers[(R() * flowers.length) | 0];
    flies.push({ x: f.x, z: f.z, y: W.heightAt(f.x, f.z) + 0.6, hx: f.x, hz: f.z, vx: 0, vz: 0, ph: R() * 10, col: pal[i % pal.length], flee: 0, wt: R() * 10 });
  }
  W.flies = flies;
  W.spawn = { x: SP.x, z: SP.z };
}
